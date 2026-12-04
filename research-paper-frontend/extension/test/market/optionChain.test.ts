import { describe, expect, it } from 'vitest';
import type { InstrumentRecord } from '../../src/core/idb/appDb';
import {
  buildOptionChain,
  diffSubscriptions,
  findSpotInstrument,
  mergeRestQuote,
  mergeWebSocketQuoteBatch,
  mergeWebSocketTick,
  nearestStrikeIndex,
  quoteFreshness,
  recenteredStrike,
  type ChainSubscription,
  type OptionContract,
} from '../../src/core/market/optionChain';

const contract = (strike: number, side: 'CE' | 'PE', instrumentToken: number): OptionContract => ({
  strike,
  side,
  instrumentToken,
  tradingsymbol: `NIFTY-TEST-${String(strike)}-${side}`,
});

const instrument = (values: Partial<InstrumentRecord>): InstrumentRecord => ({
  tradingDate: '2026-12-04',
  exchange: 'NSE',
  tradingsymbol: 'NIFTY 50',
  instrumentToken: 256265,
  exchangeToken: 1001,
  name: 'NIFTY 50',
  expiry: null,
  strike: 0,
  tickSize: 0,
  lotSize: 0,
  instrumentType: 'EQ',
  segment: 'INDICES',
  ...values,
});

describe('option chain model', () => {
  it('uses the nearest real strike with uneven gaps and keeps the configured window symmetric', () => {
    const contracts = [
      contract(100, 'CE', 1),
      contract(100, 'PE', 2),
      contract(110, 'CE', 3),
      contract(110, 'PE', 4),
      contract(135, 'CE', 5),
      contract(135, 'PE', 6),
      contract(180, 'CE', 7),
      contract(180, 'PE', 8),
    ];
    expect(nearestStrikeIndex([100, 110, 135, 180], 124)).toBe(2);
    expect(buildOptionChain(contracts, 124, 135, 1).map((row) => row.strike)).toEqual([
      110, 135, 180,
    ]);
  });

  it('recenters after crossing the configured real-strike threshold', () => {
    const strikes = [100, 110, 135, 180];
    expect(recenteredStrike(strikes, 104, null)).toBe(100);
    expect(recenteredStrike(strikes, 109, 100)).toBe(110);
    expect(recenteredStrike(strikes, 105, 100)).toBe(100);
    expect(nearestStrikeIndex([100, 120], 110)).toBe(0);
  });

  it('diffs a shifted window to only the added and removed option tokens', () => {
    const previous: ChainSubscription[] = [
      { instrumentToken: 900, mode: 'ltp' },
      { instrumentToken: 1, mode: 'full' },
      { instrumentToken: 2, mode: 'full' },
      { instrumentToken: 11, mode: 'full' },
      { instrumentToken: 12, mode: 'full' },
    ];
    const next: ChainSubscription[] = [
      { instrumentToken: 900, mode: 'ltp' },
      { instrumentToken: 2, mode: 'full' },
      { instrumentToken: 3, mode: 'full' },
      { instrumentToken: 12, mode: 'full' },
      { instrumentToken: 13, mode: 'full' },
    ];
    const diff = diffSubscriptions(previous, next);
    expect(diff.added.map((item) => item.instrumentToken)).toEqual([3, 13]);
    expect(diff.removed.map((item) => item.instrumentToken)).toEqual([1, 11]);
    expect(diff.modeChanged).toEqual([]);
  });

  it('retains a strike with a missing side and treats zero OI as a real value', () => {
    const rows = buildOptionChain(
      [contract(100, 'CE', 1), contract(110, 'CE', 2), contract(110, 'PE', 3)],
      100,
      100,
      1,
    );
    expect(rows[0]).toMatchObject({ strike: 100, call: { instrumentToken: 1 }, put: null });
    expect(rows[1]).toMatchObject({
      strike: 110,
      call: { instrumentToken: 2 },
      put: { instrumentToken: 3 },
    });

    const quote = mergeRestQuote(undefined, {
      last_price: 1.25,
      oi: 0,
      volume: 0,
      timestamp: '1970-01-01 05:30:01',
    });
    expect(quote.oi).toBe(0);
    expect(quote.volume).toBe(0);
    expect(quoteFreshness(quote.oiAt, 1000)).toBe('fresh');
  });

  it('merges REST baselines and partial WebSocket ticks with per-field freshness', () => {
    const baseline = mergeRestQuote(undefined, {
      last_price: 10,
      oi: 0,
      volume: 25,
      timestamp: '1970-01-01 05:30:01',
    });
    const tick = mergeWebSocketTick(baseline, { lastPrice: 11, volumeTraded: 30 }, 2000);
    expect(tick).toMatchObject({
      ltp: 11,
      ltpSource: 'ws',
      ltpAt: 2000,
      oi: 0,
      oiSource: 'rest',
      oiAt: 1000,
      volume: 30,
      volumeSource: 'ws',
      volumeAt: 2000,
    });
    expect(quoteFreshness(tick.oiAt, 20_000)).toBe('stale');
    expect(quoteFreshness(null, 20_000)).toBe('missing');
    expect(mergeRestQuote(tick, { last_price: 9 }).ltp).toBe(tick.ltp);
  });

  it('uses Kite quote timestamps so old REST baselines remain stale', () => {
    const quote = mergeRestQuote(undefined, {
      last_price: 10,
      oi: 25,
      timestamp: '1970-01-01 00:00:00',
    });

    expect(quote.ltpAt).toBe(Date.parse('1970-01-01T00:00:00+05:30'));
    expect(quoteFreshness(quote.ltpAt, 20_000)).toBe('stale');
  });

  it('does not mark a REST quote fresh when Kite omits source timestamps', () => {
    const quote = mergeRestQuote(undefined, { last_price: 10 });

    expect(quote.ltp).toBe(10);
    expect(quote.ltpSource).toBe('rest');
    expect(quoteFreshness(quote.ltpAt, Date.now())).toBe('missing');
  });

  it('merges a whole WebSocket batch with one quote-map copy and ignores unsubscribed tokens', () => {
    let copies = 0;
    const previous = new Proxy(
      {
        10: mergeRestQuote(undefined, {
          last_price: 10,
          oi: 0,
          timestamp: '1970-01-01 05:30:01',
        }),
      },
      {
        ownKeys(target) {
          copies++;
          return Reflect.ownKeys(target);
        },
      },
    );
    const merged = mergeWebSocketQuoteBatch(
      previous,
      [
        { instrumentToken: 10, lastPrice: 11 },
        { instrumentToken: 99, lastPrice: 999 },
      ],
      2000,
      new Set([10]),
    );
    expect(copies).toBe(1);
    expect(merged).not.toBe(previous);
    expect(merged).toMatchObject({
      10: { ltp: 11, ltpSource: 'ws', oi: 0, oiSource: 'rest' },
    });
    expect(merged).not.toHaveProperty('99');
    expect(
      mergeWebSocketQuoteBatch(
        previous,
        [{ instrumentToken: 99, lastPrice: 999 }],
        2000,
        new Set([10]),
      ),
    ).toBe(previous);
  });

  it('maps supported index symbols to their cash-market spot instruments', () => {
    expect(
      findSpotInstrument(
        [instrument({ tradingsymbol: 'NIFTY 50' }), instrument({ tradingsymbol: 'NIFTY BANK' })],
        { symbol: 'NIFTY', underlyingExchange: 'NSE' },
      )?.tradingsymbol,
    ).toBe('NIFTY 50');
    expect(
      findSpotInstrument([instrument({ tradingsymbol: 'NIFTY 50' })], {
        symbol: 'MISSING',
        underlyingExchange: 'NSE',
      }),
    ).toBeNull();
  });
});
