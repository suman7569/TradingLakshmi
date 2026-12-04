import { describe, expect, it } from 'vitest';
import { ANALYTICS_CONFIG } from '../src/config';
import { calculateMaxPain } from '../src/maxPain';
import { AnalyticsConfigSchema, ChainSnapshotSchema, type ChainSnapshot } from '../src/schema';
import d1Fixture from './fixtures/d1.json';
import d2Fixture from './fixtures/d2.json';

function withRows(snapshot: ChainSnapshot, rows: ChainSnapshot['rows']): ChainSnapshot {
  return ChainSnapshotSchema.parse({ ...snapshot, rows });
}

function withSpot(snapshot: ChainSnapshot, spot: number | null): ChainSnapshot {
  return ChainSnapshotSchema.parse({ ...snapshot, spot });
}

function side(oi: number | null, lotSize = 1): NonNullable<ChainSnapshot['rows'][number]['ce']> {
  return {
    oi,
    volume: 0,
    ltp: null,
    prevClose: null,
    prevOi: null,
    prevOiSource: 'UNAVAILABLE',
    lotSize,
  };
}

describe('max pain fixtures from ANALYTICS_DESIGN', () => {
  const d1 = ChainSnapshotSchema.parse(d1Fixture);
  const d2 = ChainSnapshotSchema.parse(d2Fixture);

  it('matches D1: max pain 120 and every hand-computed payout', () => {
    const result = calculateMaxPain(d1);

    expect(result.value).toBe(12_000);
    expect(result.payouts.map(({ payoutPaise }) => payoutPaise)).toEqual([
      '360000',
      '170000',
      '90000',
      '130000',
      '280000',
    ]);
    expect(
      result.payouts.map(({ payoutPaise }) => (BigInt(payoutPaise) / 100n).toString()),
    ).toEqual(['3600', '1700', '900', '1300', '2800']);
  });

  it('scales D1 payouts by lot size for CONTRACTS without changing the strike', () => {
    const snapshot = ChainSnapshotSchema.parse({ ...d1, oiUnit: 'CONTRACTS' });
    const result = calculateMaxPain(snapshot);

    expect(result.value).toBe(12_000);
    expect(result.payouts.map(({ payoutPaise }) => payoutPaise)).toEqual([
      '27000000',
      '12750000',
      '6750000',
      '9750000',
      '21000000',
    ]);
  });

  it('matches all four D2 tie outcomes verbatim', () => {
    const spots = [11_400, 11_900, 11_500, null];
    const values = spots.map((spot) => calculateMaxPain(withSpot(d2, spot)).value);

    expect(values).toEqual([11_000, 12_000, 11_000, 10_000]);
    expect(calculateMaxPain(d2).payouts.map(({ payoutPaise }) => payoutPaise)).toEqual([
      '20000',
      '20000',
      '20000',
    ]);
  });

  it('returns NO_OPEN_INTEREST for E3 and preserves its zero payout curve', () => {
    const snapshot = withRows(
      d1,
      d1.rows.map((row) => ({
        ...row,
        ce: row.ce === null ? null : { ...row.ce, oi: 0 },
        pe: row.pe === null ? null : { ...row.pe, oi: 0 },
      })),
    );

    expect(calculateMaxPain(snapshot)).toMatchObject({
      value: null,
      reason: 'NO_OPEN_INTEREST',
      missing: true,
      partial: false,
    });
    expect(calculateMaxPain(snapshot).payouts.map(({ payoutPaise }) => payoutPaise)).toEqual([
      '0',
      '0',
      '0',
      '0',
      '0',
    ]);
  });

  it('returns the only listed strike when it has open interest', () => {
    const onlyRow = d1.rows[2];
    if (onlyRow === undefined) throw new Error('D1 fixture is missing strike 120.');

    const result = calculateMaxPain(withRows(d1, [onlyRow]));

    expect(result.value).toBe(12_000);
    expect(result.payouts).toEqual([{ strike: 12_000, payoutPaise: '0' }]);
  });

  it('skips a missing side, marks the curve partial, and applies the null-share threshold', () => {
    const missingSide = withRows(
      d1,
      d1.rows.map((row) => (row.strike === 12_000 ? { ...row, ce: null } : row)),
    );
    const acceptedAtTwentyPercent = withRows(
      d1,
      d1.rows.map((row, index) => {
        if (index === 0) return { ...row, ce: null };
        if (index === 1) return { ...row, pe: null };
        return row;
      }),
    );
    const excessiveMissing = withRows(
      d1,
      d1.rows.map((row, index) => {
        if (index < 3) return { ...row, ce: null };
        return row;
      }),
    );

    expect(calculateMaxPain(missingSide)).toMatchObject({
      value: 13_000,
      partial: true,
      reason: null,
    });
    expect(calculateMaxPain(acceptedAtTwentyPercent)).toMatchObject({
      partial: true,
      missing: false,
    });
    expect(calculateMaxPain(excessiveMissing)).toMatchObject({
      value: null,
      reason: 'TOO_MUCH_MISSING',
      missing: true,
      partial: true,
      payouts: [],
    });
  });

  it('returns NO_DATA for an empty expiry', () => {
    expect(calculateMaxPain(withRows(d1, []))).toMatchObject({
      value: null,
      reason: 'NO_DATA',
      missing: true,
      partial: false,
      payouts: [],
    });
  });

  it('keeps huge payout values exact beyond Number.MAX_SAFE_INTEGER', () => {
    const hugeSnapshot = ChainSnapshotSchema.parse({
      ...d1,
      spot: 100,
      rows: [
        { strike: 100, ce: side(10_000_000), pe: side(0) },
        {
          strike: 100_000_000_000_100,
          ce: side(0),
          pe: side(10_000_000),
        },
      ],
    });
    const result = calculateMaxPain(hugeSnapshot);

    expect(result.value).toBe(100);
    expect(result.payouts.map(({ payoutPaise }) => payoutPaise)).toEqual([
      '1000000000000000000000',
      '1000000000000000000000',
    ]);
    expect(BigInt(result.payouts[0]?.payoutPaise ?? '0')).toBeGreaterThan(
      BigInt(Number.MAX_SAFE_INTEGER),
    );
  });

  it('uses the configured max-null share', () => {
    const oneMissing = withRows(
      d1,
      d1.rows.map((row) => (row.strike === 12_000 ? { ...row, ce: null } : row)),
    );
    const config = AnalyticsConfigSchema.parse({
      ...ANALYTICS_CONFIG,
      maxPain: { ...ANALYTICS_CONFIG.maxPain, maxNullShare: 0.1 },
    });
    const restrictiveConfig = AnalyticsConfigSchema.parse({
      ...ANALYTICS_CONFIG,
      maxPain: { ...ANALYTICS_CONFIG.maxPain, maxNullShare: 0.05 },
    });

    expect(calculateMaxPain(oneMissing, config)).toMatchObject({
      value: 13_000,
      partial: true,
    });
    expect(calculateMaxPain(oneMissing, restrictiveConfig)).toMatchObject({
      value: null,
      reason: 'TOO_MUCH_MISSING',
    });
  });
});
