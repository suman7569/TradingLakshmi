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
  OPTION_CHAIN_CONFIG,
  quoteFreshness,
  recenteredStrike,
  type InstrumentQuote,
  type OptionContract,
  type OptionChainRow,
  type ChainSubscription,
} from '../../core/market/optionChain';
import { Notice } from '../account/forms';
import { useMarket } from './marketApi';

const logger = createLogger({ scope: 'sidepanel:option-chain' });
const MAX_WINDOW_SIZE = 50;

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

function QuoteCell({
  value,
  updatedAt,
  label,
  now,
}: {
  value: number | null;
  updatedAt: number | null;
  label: string;
  now: number;
}): React.JSX.Element {
  return (
    <td data-testid={label} data-freshness={quoteFreshness(updatedAt, now)}>
      {price(value ?? undefined)}
      <small className="muted"> {quoteFreshness(updatedAt, now)}</small>
    </td>
  );
}

function ContractCells({
  contract,
  quotes,
  now,
  side,
}: {
  contract: OptionContract | null;
  quotes: Readonly<Record<number, InstrumentQuote>>;
  now: number;
  side: 'CE' | 'PE';
}): React.JSX.Element {
  const quote = contract === null ? undefined : quotes[contract.instrumentToken];
  return (
    <>
      <QuoteCell
        value={quote?.ltp ?? null}
        updatedAt={quote?.ltpAt ?? null}
        label={`${side}-ltp`}
        now={now}
      />
      <QuoteCell
        value={quote?.oi ?? null}
        updatedAt={quote?.oiAt ?? null}
        label={`${side}-oi`}
        now={now}
      />
      <QuoteCell
        value={quote?.volume ?? null}
        updatedAt={quote?.volumeAt ?? null}
        label={`${side}-volume`}
        now={now}
      />
    </>
  );
}

export function OptionChainSection(): React.JSX.Element {
  const { request, subscribeTicks } = useMarket();
  const [universe, setUniverse] = useState<UniverseUnderlying[]>([]);
  const [selectedUnderlying, setSelectedUnderlying] = useState('');
  const [selectedExpiry, setSelectedExpiry] = useState('');
  const [windowSize, setWindowSize] = useState<number>(OPTION_CHAIN_CONFIG.defaultWindow);
  const [instruments, setInstruments] = useState<ChainInstruments | null>(null);
  const [spotQuote, setSpotQuote] = useState<InstrumentQuote | null>(null);
  const [quotes, setQuotes] = useState<Record<number, InstrumentQuote>>({});
  const [centerStrike, setCenterStrike] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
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
          await request('market.ws.subscriptions', { subscriptions: next });
          desiredSubscriptions.current = next;
        })
        .catch((raw: unknown) => {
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
    setCenterStrike((current) => recenteredStrike(strikes, spotQuote.ltp ?? Number.NaN, current));
  }, [instruments, spotQuote?.ltp]);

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
    if (instruments === null || subscribeTicks === undefined) return;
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
    setSelectedExpiry(next?.expiries[0]?.date ?? '');
  };
  const spot = spotQuote?.ltp;

  return (
    <section aria-labelledby="option-chain-title" className="card">
      <h2 id="option-chain-title">Option chain</h2>
      {universe.length === 0 ? (
        <p className="muted">No option underlyings are available yet.</p>
      ) : (
        <div>
          <label>
            Underlying{' '}
            <select
              aria-label="Underlying"
              value={selectedUnderlying}
              onChange={(event) => {
                changeUnderlying(event.currentTarget.value);
              }}
            >
              {universe.map((item) => (
                <option
                  key={`${item.exchange}:${item.symbol}`}
                  value={`${item.exchange}:${item.symbol}`}
                >
                  {item.exchange}:{item.symbol}
                </option>
              ))}
            </select>
          </label>{' '}
          <label>
            Expiry{' '}
            <select
              aria-label="Expiry"
              value={selectedExpiry}
              onChange={(event) => {
                setSelectedExpiry(event.currentTarget.value);
              }}
            >
              {selected?.expiries.map((expiry) => (
                <option key={expiry.date} value={expiry.date}>
                  {expiry.date} ({expiry.kind})
                </option>
              ))}
            </select>
          </label>{' '}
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
        <div style={{ overflowX: 'auto' }}>
          <table aria-label="Option chain" data-testid="option-chain-table">
            <thead>
              <tr>
                <th scope="col" colSpan={3}>
                  Call (CE)
                </th>
                <th scope="col">Strike</th>
                <th scope="col" colSpan={3}>
                  Put (PE)
                </th>
              </tr>
              <tr>
                <th scope="col">LTP</th>
                <th scope="col">OI</th>
                <th scope="col">Volume</th>
                <th scope="col">Price</th>
                <th scope="col">LTP</th>
                <th scope="col">OI</th>
                <th scope="col">Volume</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.strike} data-atm={row.isAtm ? 'true' : 'false'}>
                  <ContractCells contract={row.call} quotes={quotes} now={now} side="CE" />
                  <th scope="row">
                    {price(row.strike)}
                    {row.isAtm ? ' ATM' : ''}
                  </th>
                  <ContractCells contract={row.put} quotes={quotes} now={now} side="PE" />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
