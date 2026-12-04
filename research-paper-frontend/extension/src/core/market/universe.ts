import type { InstrumentRecord } from '../idb/appDb';
import { MARKET_UNIVERSE_CONFIG, type MarketUniverseConfig } from '../../config/marketUniverseConfig';

export type ExpiryKind = 'WEEKLY' | 'MONTHLY';
export interface UniverseExpiry {
  date: string;
  kind: ExpiryKind;
}
export interface UniverseUnderlying {
  symbol: string;
  exchange: 'NSE' | 'BSE' | 'NFO' | 'BFO';
  underlyingExchange: 'NSE' | 'BSE';
  kind: 'INDEX' | 'STOCK';
  expiries: UniverseExpiry[];
  strikes: number[];
  lotSize: number;
  lotSizes: Record<string, number[]>;
  tickSize: number;
  tickSizes: Record<string, number[]>;
  strikeGapMap: Record<string, number[]>;
}
export interface UniverseResult {
  lastUpdated: string;
  sourceUrl: string;
  underlyings: UniverseUnderlying[];
  mismatches: {
    dumpIndexNotInConfig: Array<{ symbol: string; exchange: 'NSE' | 'BSE' }>;
    configIndexNotInDump: Array<{ symbol: string; exchange: 'NSE' | 'BSE' }>;
    niftyConstituentWithoutOptions: string[];
  };
}

const byExchange = (exchange: string): 'NSE' | 'BSE' =>
  exchange === 'BFO' ? 'BSE' : 'NSE';

export function classifyExpiries(dates: readonly string[]): UniverseExpiry[] {
  const sorted = [...new Set(dates)].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const finalByMonth = new Map<string, string>();
  for (const date of sorted) finalByMonth.set(date.slice(0, 7), date);
  return sorted.map((date) => ({ date, kind: finalByMonth.get(date.slice(0, 7)) === date ? 'MONTHLY' : 'WEEKLY' }));
}

export function deriveUniverse(
  records: readonly InstrumentRecord[],
  config: MarketUniverseConfig = MARKET_UNIVERSE_CONFIG,
  tradingDate?: string,
): UniverseResult {
  const options = records.filter((r) =>
    (r.instrumentType === 'CE' || r.instrumentType === 'PE') &&
    r.expiry !== null &&
    (tradingDate === undefined || r.expiry >= tradingDate)
  );

  const indices = new Map(config.indices.map((x) => [`${x.exchange}:${x.symbol}`, x]));
  const nifty = new Set(config.nifty50);
  const candidates = new Map<string, InstrumentRecord[]>();
  for (const r of options) {
    const exchange = r.exchange === 'BFO' ? 'BSE' : 'NSE';
    const key = `${exchange}:${r.name}`;
    const isIndex = indices.has(key);
    const isNiftyStock = r.exchange === 'NFO' && nifty.has(r.name);
    if (isIndex || isNiftyStock) {
      const candidateKey = `${r.exchange}:${r.name}`;
      candidates.set(candidateKey, [...(candidates.get(candidateKey) ?? []), r]);
    }
  }

  // Data discovery also finds index-like option names. It is reported, never silently promoted.
  const discoveredIndices = new Map<string, { symbol: string; exchange: 'NSE' | 'BSE' }>();
  for (const r of options) {
    if (r.exchange !== 'NFO' && r.exchange !== 'BFO') continue;
    if (!nifty.has(r.name) && r.segment.includes('OPT')) {
      const exchange = byExchange(r.exchange);
      discoveredIndices.set(`${exchange}:${r.name}`, { symbol: r.name, exchange });
    }
  }

  const underlyings: UniverseUnderlying[] = [];
  for (const [key, rows] of candidates) {
    const first = rows[0];
    if (!first) continue;
    const expiryDates = [...new Set(rows.map((r) => r.expiry).filter((d): d is string => d !== null))];
    const expiries = classifyExpiries(expiryDates);
    const strikeSet = [...new Set(rows.map((r) => r.strike))].sort((a, b) => a - b);
    const strikeGapMap: Record<string, number[]> = {};
    const lotSizes: Record<string, number[]> = {};
    const tickSizes: Record<string, number[]> = {};
    for (const expiry of expiries) {
      const expiryRows = rows.filter((r) => r.expiry === expiry.date);
      const strikes = [...new Set(expiryRows.map((r) => r.strike))].sort((a, b) => a - b);
      strikeGapMap[expiry.date] = strikes.slice(1).map((s, i) => s - (strikes[i] ?? s));
      lotSizes[expiry.date] = [...new Set(expiryRows.map((r) => r.lotSize))].sort((a, b) => a - b);
      tickSizes[expiry.date] = [...new Set(expiryRows.map((r) => r.tickSize))].sort((a, b) => a - b);
    }
    underlyings.push({
      symbol: first.name,
      exchange: first.exchange === 'BFO' ? 'BFO' : 'NFO',
      underlyingExchange: byExchange(first.exchange),
      kind: indices.has(`${byExchange(first.exchange)}:${first.name}`) ? 'INDEX' : 'STOCK',
      expiries,
      strikes: strikeSet,
      lotSize: lotSizes[expiries[0]?.date ?? '']?.[0] ?? first.lotSize,
      lotSizes,
      tickSize: tickSizes[expiries[0]?.date ?? '']?.[0] ?? first.tickSize,
      tickSizes,
      strikeGapMap,
    });
  }
  underlyings.sort((a, b) => a.symbol.localeCompare(b.symbol));

  const dumpIndexNotInConfig = [...discoveredIndices.values()].filter((x) =>
    !indices.has(`${x.exchange}:${x.symbol}`)
  ).sort((a, b) => a.symbol.localeCompare(b.symbol));
  const dumpedSymbols = new Set(underlyings.filter((u) => u.kind === 'INDEX').map((u) => `${u.underlyingExchange}:${u.symbol}`));
  const configIndexNotInDump = config.indices
    .filter((x) => !dumpedSymbols.has(`${x.exchange}:${x.symbol}`))
    .map((x) => ({ symbol: x.symbol, exchange: x.exchange }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  const dumpedStocks = new Set(underlyings.filter((u) => u.kind === 'STOCK').map((u) => u.symbol));
  const niftyConstituentWithoutOptions = config.nifty50.filter((symbol) => !dumpedStocks.has(symbol)).sort();

  return {
    lastUpdated: config.lastUpdated,
    sourceUrl: config.sourceUrl,
    underlyings,
    mismatches: { dumpIndexNotInConfig, configIndexNotInDump, niftyConstituentWithoutOptions },
  };
}

export const buildUniverse = deriveUniverse;
export const getUniverse = deriveUniverse;
