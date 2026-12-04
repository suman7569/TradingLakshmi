import type { InstrumentRecord } from '../idb/appDb';

export const OPTION_CHAIN_CONFIG = {
  defaultWindow: 15,
  recenterThresholdStrikes: 1,
  staleAfterMs: 15_000,
} as const;

export type OptionSide = 'CE' | 'PE';
export interface OptionContract {
  instrumentToken: number;
  tradingsymbol: string;
  strike: number;
  side: OptionSide;
  exchange?: 'NFO' | 'BFO';
  lotSize?: number;
}
export interface OptionChainRow {
  strike: number;
  call: OptionContract | null;
  put: OptionContract | null;
  isAtm: boolean;
}
export type QuoteSource = 'rest' | 'ws';
export interface InstrumentQuote {
  ltp: number | null;
  ltpAt: number | null;
  ltpSource: QuoteSource | null;
  oi: number | null;
  oiAt: number | null;
  oiSource: QuoteSource | null;
  volume: number | null;
  volumeAt: number | null;
  volumeSource: QuoteSource | null;
}
export interface ChainSubscription {
  instrumentToken: number;
  mode: 'ltp' | 'quote' | 'full';
}
export interface SubscriptionDiff {
  added: ChainSubscription[];
  removed: ChainSubscription[];
  modeChanged: ChainSubscription[];
}

const INDEX_SPOT_SYMBOLS: Readonly<Record<string, string>> = {
  'NSE:NIFTY': 'NIFTY 50',
  'NSE:BANKNIFTY': 'NIFTY BANK',
  'NSE:FINNIFTY': 'NIFTY FIN SERVICE',
  'NSE:MIDCPNIFTY': 'NIFTY MID SELECT',
  'NSE:NIFTYNXT50': 'NIFTY NEXT 50',
};

export function findSpotInstrument(
  records: readonly InstrumentRecord[],
  underlying: { symbol: string; underlyingExchange: 'NSE' | 'BSE' },
): InstrumentRecord | null {
  const key = `${underlying.underlyingExchange}:${underlying.symbol}`;
  const tradingsymbol = INDEX_SPOT_SYMBOLS[key] ?? underlying.symbol;
  return (
    records.find(
      (record) =>
        record.exchange === underlying.underlyingExchange &&
        record.tradingsymbol === tradingsymbol &&
        record.instrumentType === 'EQ',
    ) ?? null
  );
}

export function nearestStrikeIndex(strikes: readonly number[], spot: number): number {
  if (strikes.length === 0 || !Number.isFinite(spot)) return -1;
  let nearest = 0;
  for (let index = 1; index < strikes.length; index++) {
    if (
      Math.abs((strikes[index] ?? Infinity) - spot) <
      Math.abs((strikes[nearest] ?? Infinity) - spot)
    )
      nearest = index;
  }
  return nearest;
}

export function recenteredStrike(
  strikes: readonly number[],
  spot: number,
  currentCenter: number | null,
  thresholdStrikes: number = OPTION_CHAIN_CONFIG.recenterThresholdStrikes,
): number | null {
  const atmIndex = nearestStrikeIndex(strikes, spot);
  if (atmIndex < 0) return null;
  const atmStrike = strikes[atmIndex];
  if (atmStrike === undefined) return null;
  const currentIndex = currentCenter === null ? -1 : strikes.indexOf(currentCenter);
  if (currentIndex < 0 || Math.abs(atmIndex - currentIndex) >= thresholdStrikes) return atmStrike;
  return currentCenter;
}

export function buildOptionChain(
  contracts: readonly OptionContract[],
  spot: number,
  centerStrike: number | null,
  windowSize: number = OPTION_CHAIN_CONFIG.defaultWindow,
): OptionChainRow[] {
  if (!Number.isInteger(windowSize) || windowSize < 0)
    throw new RangeError('Option-chain window must be a non-negative integer.');
  const strikes = [...new Set(contracts.map((contract) => contract.strike))].sort((a, b) => a - b);
  const atmIndex = nearestStrikeIndex(strikes, spot);
  if (atmIndex < 0) return [];
  const centerIndex = centerStrike === null ? atmIndex : strikes.indexOf(centerStrike);
  const resolvedCenter = centerIndex < 0 ? atmIndex : centerIndex;
  const byStrike = new Map<number, { call: OptionContract | null; put: OptionContract | null }>();
  for (const contract of contracts) {
    const pair = byStrike.get(contract.strike) ?? { call: null, put: null };
    if (contract.side === 'CE') pair.call = contract;
    else pair.put = contract;
    byStrike.set(contract.strike, pair);
  }
  return strikes
    .slice(Math.max(0, resolvedCenter - windowSize), resolvedCenter + windowSize + 1)
    .map((strike) => {
      const pair = byStrike.get(strike);
      return {
        strike,
        call: pair?.call ?? null,
        put: pair?.put ?? null,
        isAtm: strike === strikes[atmIndex],
      };
    });
}

export function chainSubscriptions(
  rows: readonly OptionChainRow[],
  spotToken: number,
): ChainSubscription[] {
  const byToken = new Map<number, ChainSubscription>([
    [spotToken, { instrumentToken: spotToken, mode: 'ltp' }],
  ]);
  for (const row of rows) {
    for (const contract of [row.call, row.put]) {
      if (contract !== null)
        byToken.set(contract.instrumentToken, {
          instrumentToken: contract.instrumentToken,
          mode: 'full',
        });
    }
  }
  return [...byToken.values()];
}

export function diffSubscriptions(
  previous: readonly ChainSubscription[],
  next: readonly ChainSubscription[],
): SubscriptionDiff {
  const before = new Map(
    previous.map((subscription) => [subscription.instrumentToken, subscription]),
  );
  const after = new Map(next.map((subscription) => [subscription.instrumentToken, subscription]));
  return {
    added: [...after.values()].filter((subscription) => !before.has(subscription.instrumentToken)),
    removed: [...before.values()].filter(
      (subscription) => !after.has(subscription.instrumentToken),
    ),
    modeChanged: [...after.values()].filter((subscription) => {
      const prior = before.get(subscription.instrumentToken);
      return prior !== undefined && prior.mode !== subscription.mode;
    }),
  };
}

type QuoteFieldName = 'ltp' | 'oi' | 'volume';
const KITE_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(Z|[+-]\d{2}:?\d{2})?$/;

function parseKiteTimestamp(value: string | null | undefined): number | null {
  if (value === undefined || value === null) return null;
  const match = KITE_TIMESTAMP.exec(value);
  if (match === null) return null;
  const date = match[1];
  const time = match[2];
  if (date === undefined || time === undefined) return null;
  const offset = match[3] ?? '+05:30';
  const normalizedOffset =
    offset === 'Z' || offset.includes(':') ? offset : `${offset.slice(0, 3)}:${offset.slice(3)}`;
  const parsed = Date.parse(`${date}T${time}${normalizedOffset}`);
  return Number.isFinite(parsed) ? parsed : null;
}

function updateField(
  quote: InstrumentQuote,
  name: QuoteFieldName,
  value: number | undefined,
  updatedAt: number | null,
  source: QuoteSource,
): void {
  const atName = name === 'ltp' ? 'ltpAt' : name === 'oi' ? 'oiAt' : 'volumeAt';
  const sourceName = name === 'ltp' ? 'ltpSource' : name === 'oi' ? 'oiSource' : 'volumeSource';
  const previousAt = quote[atName];
  if (value === undefined || !Number.isFinite(value)) return;
  if (quote[sourceName] === 'ws' && source === 'rest') return;
  if (updatedAt === null && previousAt !== null) return;
  if (updatedAt !== null && previousAt !== null && previousAt > updatedAt) return;
  quote[name] = value;
  quote[atName] = updatedAt;
  quote[sourceName] = source;
}

export function mergeRestQuote(
  previous: InstrumentQuote | undefined,
  quote: {
    last_price: number;
    oi?: number | undefined;
    volume?: number | undefined;
    timestamp?: string | null | undefined;
    last_trade_time?: string | null | undefined;
  },
): InstrumentQuote {
  const next = previous === undefined ? emptyQuote() : { ...previous };
  const quoteAt = parseKiteTimestamp(quote.timestamp) ?? parseKiteTimestamp(quote.last_trade_time);
  updateField(next, 'ltp', quote.last_price, quoteAt, 'rest');
  updateField(next, 'oi', quote.oi, quoteAt, 'rest');
  updateField(next, 'volume', quote.volume, quoteAt, 'rest');
  return next;
}

export function mergeWebSocketTick(
  previous: InstrumentQuote | undefined,
  tick: {
    lastPrice: number;
    openInterest?: number | undefined;
    volumeTraded?: number | undefined;
  },
  updatedAt: number,
): InstrumentQuote {
  const next = previous === undefined ? emptyQuote() : { ...previous };
  updateField(next, 'ltp', tick.lastPrice, updatedAt, 'ws');
  updateField(next, 'oi', tick.openInterest, updatedAt, 'ws');
  updateField(next, 'volume', tick.volumeTraded, updatedAt, 'ws');
  return next;
}

function emptyQuote(): InstrumentQuote {
  return {
    ltp: null,
    ltpAt: null,
    ltpSource: null,
    oi: null,
    oiAt: null,
    oiSource: null,
    volume: null,
    volumeAt: null,
    volumeSource: null,
  };
}

export function mergeWebSocketQuoteBatch(
  previous: Record<number, InstrumentQuote>,
  ticks: readonly {
    instrumentToken: number;
    lastPrice: number;
    openInterest?: number | undefined;
    volumeTraded?: number | undefined;
  }[],
  updatedAt: number,
  allowedTokens?: ReadonlySet<number>,
): Record<number, InstrumentQuote> {
  let next: Record<number, InstrumentQuote> | null = null;
  for (const tick of ticks) {
    if (allowedTokens !== undefined && !allowedTokens.has(tick.instrumentToken)) continue;
    next ??= { ...previous };
    const previousQuote = next[tick.instrumentToken];
    const quote = previousQuote === undefined ? emptyQuote() : { ...previousQuote };
    updateField(quote, 'ltp', tick.lastPrice, updatedAt, 'ws');
    updateField(quote, 'oi', tick.openInterest, updatedAt, 'ws');
    updateField(quote, 'volume', tick.volumeTraded, updatedAt, 'ws');
    next[tick.instrumentToken] = quote;
  }
  return next ?? previous;
}

export function quoteFreshness(
  updatedAt: number | null,
  now: number,
  staleAfterMs = OPTION_CHAIN_CONFIG.staleAfterMs,
): 'fresh' | 'stale' | 'missing' {
  if (updatedAt === null) return 'missing';
  return now - updatedAt <= staleAfterMs ? 'fresh' : 'stale';
}
