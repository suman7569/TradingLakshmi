import { describe, expect, it } from 'vitest';
import { ANALYTICS_CONFIG } from '../src/config';
import { calculatePcr } from '../src/pcr';
import { AnalyticsConfigSchema, ChainSnapshotSchema, type ChainSnapshot } from '../src/schema';
import d1Fixture from './fixtures/d1.json';

function withRows(snapshot: ChainSnapshot, rows: ChainSnapshot['rows']): ChainSnapshot {
  return ChainSnapshotSchema.parse({ ...snapshot, rows });
}

describe('PCR fixtures from ANALYTICS_DESIGN', () => {
  const d1 = ChainSnapshotSchema.parse(d1Fixture);

  it('matches every hand-computed D1 full-expiry and visible-window value', () => {
    const oiFull = calculatePcr(d1, 'OI');
    const volumeFull = calculatePcr(d1, 'VOLUME');
    const config = AnalyticsConfigSchema.parse({
      ...ANALYTICS_CONFIG,
      window: { windowStrikes: 1 },
    });
    const oiWindow = calculatePcr(d1, 'OI', config, 'VISIBLE_WINDOW');
    const volumeWindow = calculatePcr(d1, 'VOLUME', config, 'VISIBLE_WINDOW');

    expect(oiFull.value).toBe(1.3);
    expect(oiFull.displayValue).toBe('1.30');
    expect(volumeFull.value).toBe(1);
    expect(volumeFull.displayValue).toBe('1.00');
    expect(oiWindow.value).toBe(19 / 15);
    expect(oiWindow.displayValue).toBe('1.27');
    expect(volumeWindow.value).toBe(14 / 17);
    expect(volumeWindow.displayValue).toBe('0.82');
  });

  it('matches E1: zero call OI returns ZERO_CALL_SIDE', () => {
    const snapshot = withRows(
      d1,
      d1.rows.map((row, index) => ({
        ...row,
        ce: row.ce === null ? null : { ...row.ce, oi: 0 },
        pe: row.pe === null ? null : { ...row.pe, oi: index === 0 ? 50 : 0 },
      })),
    );

    expect(snapshot.rows.reduce((total, row) => total + (row.pe?.oi ?? 0), 0)).toBe(50);
    expect(calculatePcr(snapshot, 'OI')).toMatchObject({
      value: null,
      displayValue: null,
      reason: 'ZERO_CALL_SIDE',
      missing: true,
      partial: false,
    });
  });

  it('returns a valid zero PCR when put OI is zero', () => {
    const snapshot = withRows(
      d1,
      d1.rows.map((row) => ({
        ...row,
        pe: row.pe === null ? null : { ...row.pe, oi: 0 },
      })),
    );

    expect(calculatePcr(snapshot, 'OI')).toMatchObject({
      value: 0,
      displayValue: '0.00',
      reason: null,
      missing: false,
    });
  });

  it('returns ZERO_CALL_SIDE when both OI sides are zero', () => {
    const snapshot = withRows(
      d1,
      d1.rows.map((row) => ({
        ...row,
        ce: row.ce === null ? null : { ...row.ce, oi: 0 },
        pe: row.pe === null ? null : { ...row.pe, oi: 0 },
      })),
    );

    expect(calculatePcr(snapshot, 'OI')).toMatchObject({
      value: null,
      reason: 'ZERO_CALL_SIDE',
      missing: true,
    });
  });

  it('matches E2: a missing side excludes that row from both sums', () => {
    const snapshot = withRows(
      d1,
      d1.rows.map((row) => (row.strike === 12_000 ? { ...row, ce: null } : row)),
    );

    expect(calculatePcr(snapshot, 'OI')).toMatchObject({
      value: 19 / 15,
      displayValue: '1.27',
      partial: true,
      excludedRows: 1,
    });
  });

  it('returns NO_DATA when all OI rows are unavailable or the chain is empty', () => {
    const unavailable = withRows(
      d1,
      d1.rows.map((row) => ({
        ...row,
        ce: row.ce === null ? null : { ...row.ce, oi: null },
        pe: row.pe === null ? null : { ...row.pe, oi: null },
      })),
    );
    const empty = withRows(d1, []);

    expect(calculatePcr(unavailable, 'OI')).toMatchObject({
      value: null,
      reason: 'NO_DATA',
      missing: true,
      partial: true,
      excludedRows: 5,
    });
    expect(calculatePcr(empty, 'OI')).toMatchObject({
      value: null,
      reason: 'NO_DATA',
      missing: true,
      partial: false,
    });
  });

  it('rounds display ratios half away from zero without floating-point edge drift', () => {
    const first = d1.rows[0];
    if (first === undefined || first.ce === null || first.pe === null)
      throw new Error('D1 fixture requires a complete first row.');
    const snapshot = withRows(d1, [
      {
        strike: 10_000,
        ce: { ...first.ce, oi: 200, volume: 200 },
        pe: { ...first.pe, oi: 201, volume: 201 },
      },
    ]);

    expect(calculatePcr(snapshot, 'OI')).toMatchObject({
      value: 201 / 200,
      displayValue: '1.01',
    });
  });
});
