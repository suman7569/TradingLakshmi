import { AppError, createLogger, type UniverseUnderlying } from '@ocl/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { InstrumentRecord } from '../../core/idb/appDb';
import { openAppDb } from '../../core/idb/appDb';
import { ACTIVE_DATE_KEY } from '../../core/market/instrumentsLoader';
import {
  buildOptionChain,
  chainSubscriptions,
  diffSubscriptions,
  findSpotInstrument,
  mergeRestQuote,
  mergeWebSocketQuoteBatch,
  mergeWebSocketTick,
  nearestStrikeIndex,
  quoteFreshness,
  recenteredStrike,
  type InstrumentQuote,
  type OptionContract,
  type OptionChainRow,
  type ChainSubscription,
} from '../../core/market/optionChain';
import { Notice } from '../account/forms';
import { useMarket } from './marketApi';
import { UnderlyingExpirySelectors } from './Selector';
import { useKiteSetup } from '../kite/kiteSetupApi';
import { LiveOptionChainTable } from './LiveOptionChainTable';
import { AnalyticsPanel } from './AnalyticsPanel';
import { readStoredAppSettings } from '../../shared/appSettingsStorage';
import { liveIndicatorText } from '../../shared/appState';
import { marketSessionStatus } from '../../core/market/marketStatus';
import type { AIContext, AIContextFreshness, AIContextMarketStatus } from '../../core/ai/aiContext';
import type { AiExplainRequest } from '../ai/AiPanel';

const logger = createLogger({ scope: 'sidepanel:option-chain' });
const MAX_WINDOW_SIZE = 50;

export interface OptionChainSectionProps {
  excludeRawPrices?: boolean;
  onAiContext?: ((context: AIContext) => void) | undefined;
  onAiExplain?: ((request: AiExplainRequest) => void) | undefined;
}

interface ChainInstruments {
  underlying: UniverseUnderlying;
  expiry: string;
  spot: InstrumentRecord;
  contracts: OptionContract[];
}

function quoteKey(record: InstrumentRecord): string {
  return `${record.exchange}:${record.tradingsymbol}`;
}

function price(value: number | undefined): string {
  return value === undefined ? '—' : value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function OptionChainSection({
  excludeRawPrices = true,
  onAiContext,
  onAiExplain,
}: OptionChainSectionProps = {}): React.JSX.Element {
  const { request, subscribeTicks, subscribeWebSocketStatus } = useMarket();
  const kiteSetup = useKiteSetup();
  const [universe, setUniverse] = useState<UniverseUnderlying[]>([]);
  const [selectedUnderlying, setSelectedUnderlying] = useState('');
  const [selectedExpiry, setSelectedExpiry] = useState('');
  const storedSettings = useMemo(() => readStoredAppSettings(), []);
  const [windowSize, setWindowSize] = useState<number>(storedSettings.chain.windowSize);
  const [instruments, setInstruments] = useState<ChainInstruments | null>(null);
  const [spotQuote, setSpotQuote] = useState<InstrumentQuote | null>(null);
  const [quotes, setQuotes] = useState<Record<number, InstrumentQuote>>({});
  const [centerStrike, setCenterStrike] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const [websocketConnected, setWebsocketConnected] = useState(false);
  const [lastWebSocketTickAt, setLastWebSocketTickAt] = useState<number | null>(null);
  const quoteSequence = useRef(0);
  const desiredSubscriptions = useRef<ChainSubscription[] | null>(null);
  const subscriptionQueue = useRef<Promise<void>>(Promise.resolve());

  const syncSubscriptions = useCallback(
    (next: ChainSubscription[]): Promise<void> => {
      subscriptionQueue.current = subscriptionQueue.current
        .then(async () => {
          const previous = desiredSubscriptions.current;
          if (previous !== null) {
            const diff = diffSubscriptions(previous, next);
            if (
              diff.added.length === 0 &&
              diff.removed.length === 0 &&
              diff.modeChanged.length === 0
            )
              return;
          }
          const status = await request('market.ws.subscriptions', { subscriptions: next });
          setWebsocketConnected(status.state === 'CONNECTED');
          desiredSubscriptions.current = next;
        })
        .catch((raw: unknown) => {
          setWebsocketConnected(false);
          setNotice(AppError.from(raw).userMessage);
        });
      return subscriptionQueue.current;
    },
    [request],
  );

  useEffect(() => {
    let active = true;
    void request('market.underlyings', {}).then(
      (result) => {
        if (!active) return;
        setUniverse(result.underlyings);
        const first = result.underlyings[0];
        if (first !== undefined) {
          setSelectedUnderlying(`${first.exchange}:${first.symbol}`);
          setSelectedExpiry(first.expiries[0]?.date ?? '');
        }
      },
      (raw: unknown) => {
        if (active) setNotice(AppError.from(raw).userMessage);
      },
    );
    return () => {
      active = false;
    };
  }, [request]);

  const selected = universe.find(
    (item) => `${item.exchange}:${item.symbol}` === selectedUnderlying,
  );

  useEffect(() => {
    if (selected === undefined || selectedExpiry === '') return;
    let active = true;
    const isActive = (): boolean => active;
    setInstruments(null);
    setSpotQuote(null);
    setQuotes({});
    setCenterStrike(null);
    setNotice(null);
    quoteSequence.current++;
    void syncSubscriptions([]);

    void (async () => {
      const db = await openAppDb(logger);
      try {
        const activeDate = await db.get('meta', ACTIVE_DATE_KEY);
        const tradingDate = typeof activeDate?.value === 'string' ? activeDate.value : null;
        if (tradingDate === null) {
          setNotice('Download the current instrument list before building an option chain.');
          return;
        }
        const optionSegment = selected.exchange === 'BFO' ? 'BFO-OPT' : 'NFO-OPT';
        const spotSegment = selected.kind === 'INDEX' ? 'INDICES' : selected.underlyingExchange;
        const [optionRows, spotRows] = await Promise.all([
          db.getAllFromIndex(
            'instruments',
            'by_segment',
            IDBKeyRange.only([tradingDate, optionSegment]),
          ),
          db.getAllFromIndex(
            'instruments',
            'by_segment',
            IDBKeyRange.only([tradingDate, spotSegment]),
          ),
        ]);
        if (!isActive()) return;
        const spot = findSpotInstrument(spotRows, selected);
        if (spot === null) {
          setNotice(
            `No spot instrument was found for ${selected.symbol} in the current instrument list.`,
          );
          return;
        }
        const contracts = optionRows
          .filter(
            (row) =>
              row.name === selected.symbol &&
              row.expiry === selectedExpiry &&
              (row.instrumentType === 'CE' || row.instrumentType === 'PE'),
          )
          .map((row): OptionContract => ({
            instrumentToken: row.instrumentToken,
            tradingsymbol: row.tradingsymbol,
            strike: row.strike,
            side: row.instrumentType === 'CE' ? 'CE' : 'PE',
            exchange: row.exchange === 'BFO' ? 'BFO' : 'NFO',
            lotSize: row.lotSize,
          }));
        if (contracts.length === 0) {
          setNotice(`No ${selected.symbol} option contracts were found for ${selectedExpiry}.`);
          return;
        }
        setInstruments({ underlying: selected, expiry: selectedExpiry, spot, contracts });
      } finally {
        db.close();
      }
    })().catch((raw: unknown) => {
      if (active) setNotice(AppError.from(raw).userMessage);
    });

    return () => {
      active = false;
    };
  }, [selected, selectedExpiry, syncSubscriptions]);

  useEffect(() => {
    if (instruments === null) return;
    let active = true;
    const key = quoteKey(instruments.spot);
    const requestId = ++quoteSequence.current;
    void request('market.quote', { keys: [key] }).then(
      (result) => {
        if (!active || requestId !== quoteSequence.current) return;
        const quote = result[key];
        if (quote === undefined) {
          setNotice(`Kite returned no spot quote for ${key}.`);
          return;
        }
        setSpotQuote((previous) => mergeRestQuote(previous ?? undefined, quote));
      },
      (raw: unknown) => {
        if (active && requestId === quoteSequence.current)
          setNotice(AppError.from(raw).userMessage);
      },
    );
    return () => {
      active = false;
    };
  }, [instruments, request]);

  useEffect(() => {
    if (instruments === null || spotQuote?.ltp === null || spotQuote?.ltp === undefined) return;
    const strikes = [...new Set(instruments.contracts.map((contract) => contract.strike))].sort(
      (a, b) => a - b,
    );
    setCenterStrike((current) =>
      recenteredStrike(
        strikes,
        spotQuote.ltp ?? Number.NaN,
        current,
        storedSettings.chain.recenterThreshold,
      ),
    );
  }, [instruments, spotQuote?.ltp, storedSettings.chain.recenterThreshold]);

  const windowRows = useMemo<OptionChainRow[]>(() => {
    if (instruments === null || centerStrike === null) return [];
    return buildOptionChain(instruments.contracts, centerStrike, centerStrike, windowSize);
  }, [centerStrike, instruments, windowSize]);
  const allStrikes = useMemo(
    () =>
      [...new Set(instruments?.contracts.map((contract) => contract.strike) ?? [])].sort(
        (a, b) => a - b,
      ),
    [instruments],
  );
  const atmIndex = nearestStrikeIndex(allStrikes, spotQuote?.ltp ?? Number.NaN);
  const atmStrike = allStrikes[atmIndex];
  const rows = useMemo(
    () => windowRows.map((row) => ({ ...row, isAtm: row.strike === atmStrike })),
    [atmStrike, windowRows],
  );

  useEffect(() => {
    if (instruments === null || centerStrike === null || windowRows.length === 0) return;
    const subscriptions = chainSubscriptions(windowRows, instruments.spot.instrumentToken);
    void syncSubscriptions(subscriptions);
    const visibleTokens = new Set(
      windowRows.flatMap((row) =>
        [row.call?.instrumentToken, row.put?.instrumentToken].filter(
          (token): token is number => token !== undefined,
        ),
      ),
    );
    setQuotes((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([token]) => visibleTokens.has(Number(token))),
      ),
    );
    const requestId = ++quoteSequence.current;
    let active = true;
    const records = [instruments.spot, ...windowRows.flatMap((row) => [row.call, row.put])].filter(
      (record): record is OptionContract | InstrumentRecord => record !== null,
    );
    const keys = [
      ...new Set(
        records.map(
          (record) =>
            `${'exchange' in record ? record.exchange : instruments.spot.exchange}:${record.tradingsymbol}`,
        ),
      ),
    ];
    void request('market.quote', { keys }).then(
      (result) => {
        if (!active || requestId !== quoteSequence.current) return;
        const tokenByKey = new Map(
          records.map((record) => [
            `${'exchange' in record ? record.exchange : instruments.spot.exchange}:${record.tradingsymbol}`,
            record.instrumentToken,
          ]),
        );
        setSpotQuote((previous) => {
          const quote = result[quoteKey(instruments.spot)];
          return quote === undefined ? previous : mergeRestQuote(previous ?? undefined, quote);
        });
        setQuotes((previous) => {
          const next = { ...previous };
          for (const [instrumentKey, quote] of Object.entries(result)) {
            const token = tokenByKey.get(instrumentKey);
            if (token !== undefined) next[token] = mergeRestQuote(next[token], quote);
          }
          return next;
        });
      },
      (raw: unknown) => {
        if (active && requestId === quoteSequence.current)
          setNotice(AppError.from(raw).userMessage);
      },
    );
    return () => {
      active = false;
    };
  }, [centerStrike, instruments, request, syncSubscriptions, windowRows]);

  useEffect(() => {
    if (subscribeWebSocketStatus === undefined) return;
    return subscribeWebSocketStatus((status) => {
      setWebsocketConnected(status.state === 'CONNECTED');
    });
  }, [subscribeWebSocketStatus]);

  useEffect(() => {
    if (instruments === null || subscribeTicks === undefined) return;
    setLastWebSocketTickAt(null);
    const spotToken = instruments.spot.instrumentToken;
    const optionTokens = new Set(
      windowRows.flatMap((row) =>
        [row.call?.instrumentToken, row.put?.instrumentToken].filter(
          (token): token is number => token !== undefined,
        ),
      ),
    );
    return subscribeTicks((ticks) => {
      const receivedAt = Date.now();
      if (ticks.length > 0) setLastWebSocketTickAt(receivedAt);
      const spotTick = [...ticks].reverse().find((tick) => tick.instrumentToken === spotToken);
      if (spotTick !== undefined)
        setSpotQuote((previous) => mergeWebSocketTick(previous ?? undefined, spotTick, receivedAt));
      setQuotes((previous) => mergeWebSocketQuoteBatch(previous, ticks, receivedAt, optionTokens));
    });
  }, [instruments, subscribeTicks, windowRows]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  const changeUnderlying = (key: string): void => {
    const next = universe.find((item) => `${item.exchange}:${item.symbol}` === key);
    setSelectedUnderlying(key);
    setSelectedExpiry(next?.expiries.map((item) => item.date).sort()[0] ?? '');
  };
  const spot = spotQuote?.ltp;
  const sessionState = marketSessionStatus('NFO', now).state;
  const freshnessStatus: AIContextFreshness['status'] =
    quoteFreshness(lastWebSocketTickAt, now) === 'stale'
      ? sessionState === 'closed' || sessionState === 'holiday'
        ? 'AS_OF_CLOSE'
        : 'STALE'
      : websocketConnected
        ? 'LIVE'
        : 'DELAYED';
  const marketStatus: AIContextMarketStatus =
    sessionState === 'open' || sessionState === 'special'
      ? 'OPEN'
      : sessionState === 'preOpen'
        ? 'PRE_OPEN'
        : sessionState === 'closed'
          ? 'CLOSED'
          : sessionState === 'holiday'
            ? 'HOLIDAY'
            : 'UNKNOWN';
  const quoteTimes = [
    spotQuote?.ltpAt ?? 0,
    ...Object.values(quotes).flatMap((quote) =>
      [quote.ltpAt, quote.oiAt, quote.volumeAt].filter(
        (value): value is number => typeof value === 'number',
      ),
    ),
  ];
  const validQuoteTimes = quoteTimes.filter((value) => value > 0);
  const latestQuoteTime = validQuoteTimes.length === 0 ? now : Math.max(...validQuoteTimes);
  const liveEligibility = {
    websocketConnected,
    marketOpen: sessionState === 'open' || sessionState === 'special',
    dataFresh: quoteFreshness(lastWebSocketTickAt, now) === 'fresh',
  };
  return (
    <section aria-labelledby="option-chain-title" className="card">
      <h2 id="option-chain-title">Option chain</h2>
      <p data-testid="chain-live-indicator" aria-live="polite">
        <strong>{liveIndicatorText(liveEligibility)}</strong>
      </p>
      {universe.length === 0 ? (
        <p className="muted">No option underlyings are available yet.</p>
      ) : (
        <div>
          <UnderlyingExpirySelectors
            underlyings={universe}
            underlying={selectedUnderlying}
            expiry={selectedExpiry}
            onUnderlyingChange={changeUnderlying}
            onExpiryChange={setSelectedExpiry}
          />
          <label>
            Strikes each side{' '}
            <input
              aria-label="Strikes each side"
              type="number"
              min={1}
              max={MAX_WINDOW_SIZE}
              value={windowSize}
              onChange={(event) => {
                const next = Number(event.currentTarget.value);
                if (Number.isInteger(next) && next >= 1 && next <= MAX_WINDOW_SIZE)
                  setWindowSize(next);
              }}
            />
          </label>
        </div>
      )}
      {instruments !== null ? (
        <p data-testid="option-chain-spot">
          Spot {instruments.underlying.underlyingExchange}:{instruments.spot.tradingsymbol}{' '}
          {price(spot ?? undefined)} · ATM {rows.find((row) => row.isAtm)?.strike ?? '—'} ·{' '}
          {rows.length} strikes · spot {quoteFreshness(spotQuote?.ltpAt ?? null, now)}
        </p>
      ) : null}
      {notice === null ? null : <Notice kind="error">{notice}</Notice>}
      {rows.length > 0 ? (
        <LiveOptionChainTable
          rows={rows}
          quotes={quotes}
          spot={spot ?? null}
          now={now}
          getBasketApiKey={async () => {
            const result = await kiteSetup.request('kite.basket.credentials', {});
            return result.apiKey;
          }}
        />
      ) : null}
      {instruments !== null ? (
        <AnalyticsPanel
          underlying={instruments.underlying.symbol}
          underlyingExchange={instruments.underlying.underlyingExchange}
          expiry={selectedExpiry}
          oiUnit="UNITS"
          contracts={instruments.contracts}
          quotes={quotes}
          spot={spot ?? null}
          asOf={latestQuoteTime}
          freshness={{
            status: freshnessStatus,
            ageSeconds:
              lastWebSocketTickAt === null
                ? 0
                : Math.max(0, Math.floor((now - lastWebSocketTickAt) / 1000)),
          }}
          marketStatus={marketStatus}
          excludeRawPrices={excludeRawPrices}
          onAiContext={onAiContext}
          onExplain={onAiExplain}
        />
      ) : null}
    </section>
  );
}
