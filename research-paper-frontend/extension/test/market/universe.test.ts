import { describe, expect, it } from 'vitest';
import type { InstrumentRecord } from '../../src/core/idb/appDb';
import { classifyExpiries, deriveUniverse } from '../../src/core/market/universe';

const row = (p: Partial<InstrumentRecord> & Pick<InstrumentRecord, 'name' | 'exchange'>): InstrumentRecord => ({
  tradingDate: '2026-11-30',
  instrumentToken: 1,
  exchangeToken: 1,
  expiry: '2026-12-29',
  strike: 100,
  tickSize: 0.05,
  lotSize: 75,
  instrumentType: 'CE',
  segment: p.exchange === 'BFO' ? 'BFO-OPT' : 'NFO-OPT',
  ...p,
  tradingsymbol: `${p.name}-TEST`,
  exchange: p.exchange,
  name: p.name,
});

describe('MKT-02 universe', () => {
  it('supports uneven gaps, expiry labels, BSE underlyings and lot revisions', () => {
    const records = [
      row({ name: 'NIFTY', exchange: 'NFO', expiry: '2026-12-01', strike: 24000, lotSize: 75 }),
      row({ name: 'NIFTY', exchange: 'NFO', expiry: '2026-12-01', strike: 24100, lotSize: 75 }),
      row({ name: 'NIFTY', exchange: 'NFO', expiry: '2026-12-29', strike: 24400, lotSize: 50 }),
      row({ name: 'NIFTY', exchange: 'NFO', expiry: '2026-12-29', strike: 24000, lotSize: 50 }),
      row({ name: 'SENSEX', exchange: 'BFO', expiry: '2026-12-01', strike: 82000, lotSize: 20 }),
      row({ name: 'RELIANCE', exchange: 'NFO', expiry: '2026-12-29', strike: 1300, lotSize: 250 }),
    ];
    const u = deriveUniverse(records, undefined, '2026-11-30');
    const nifty = u.underlyings.find((x) => x.symbol === 'NIFTY');
    expect(nifty?.underlyingExchange).toBe('NSE');
    expect(nifty?.strikeGapMap['2026-12-01']).toEqual([100]);
    expect(nifty?.strikeGapMap['2026-12-29']).toEqual([400]);
    expect(nifty?.lotSizes['2026-12-29']).toEqual([50]);
    expect(u.underlyings.find((x) => x.symbol === 'SENSEX')?.underlyingExchange).toBe('BSE');
  });

  it('excludes constituents without options and expired contracts, and reports config mismatch', () => {
    const records = [row({ name: 'RELIANCE', exchange: 'NFO', expiry: '2026-11-29' })];
    const u = deriveUniverse(records, undefined, '2026-11-30');
    expect(u.underlyings).toEqual([]);
    expect(u.mismatches.niftyConstituentWithoutOptions).toContain('RELIANCE');
  });

  it('labels the month-end expiry as monthly and intervening expiries as weekly', () => {
    expect(classifyExpiries(['2026-12-01', '2026-12-08', '2026-12-29'])).toEqual([
      { date: '2026-12-01', kind: 'WEEKLY' },
      { date: '2026-12-08', kind: 'WEEKLY' },
      { date: '2026-12-29', kind: 'MONTHLY' },
    ]);
  });
});
