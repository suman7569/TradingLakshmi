import { describe, expect, it } from 'vitest';
import { ANALYTICS_CONFIG } from '../src/config';
import { calculateSupportResistance } from '../src/supportResistance';
import { AnalyticsConfigSchema, ChainSnapshotSchema, type ChainSnapshot } from '../src/schema';
import d1Fixture from './fixtures/d1.json';

function withRows(snapshot: ChainSnapshot, rows: ChainSnapshot['rows']): ChainSnapshot {
  return ChainSnapshotSchema.parse({ ...snapshot, rows });
}

function withSpot(snapshot: ChainSnapshot, spot: number | null): ChainSnapshot {
  return ChainSnapshotSchema.parse({ ...snapshot, spot });
}

describe('OI-based support and resistance', () => {
  const d1 = ChainSnapshotSchema.parse(d1Fixture);

  it('returns D1 top-three put and call OI levels in the required order', () => {
    expect(calculateSupportResistance(d1)).toMatchObject({
      scope: 'FULL_EXPIRY',
      support: [
        { strike: 11000, oi: 90, oiChangeSinceBaseline: null },
        { strike: 12000, oi: 70, oiChangeSinceBaseline: null },
        { strike: 10000, oi: 60, oiChangeSinceBaseline: null },
      ],
      resistance: [
        { strike: 13000, oi: 80, oiChangeSinceBaseline: null },
        { strike: 12000, oi: 50, oiChangeSinceBaseline: null },
        { strike: 14000, oi: 40, oiChangeSinceBaseline: null },
      ],
      missing: false,
      partial: false,
    });
  });

  it('breaks equal OI ties by distance to spot, then lower strike', () => {
    const tieRows = d1.rows
      .filter((row) => row.strike === 10000 || row.strike === 12000 || row.strike === 13000)
      .map((row, index) => {
        const oi = [50, 50, 20][index];
        if (row.pe === null || oi === undefined) throw new Error('D1 tie rows require put sides.');
        return { ...row, pe: { ...row.pe, oi } };
      });
    const tieSnapshot = withRows(d1, tieRows);

    expect(calculateSupportResistance(withSpot(tieSnapshot, 11300)).support).toEqual([
      { strike: 12000, oi: 50, oiChangeSinceBaseline: null },
      { strike: 10000, oi: 50, oiChangeSinceBaseline: null },
      { strike: 13000, oi: 20, oiChangeSinceBaseline: null },
    ]);
    expect(calculateSupportResistance(withSpot(tieSnapshot, 11000)).support.slice(0, 2)).toEqual([
      { strike: 10000, oi: 50, oiChangeSinceBaseline: null },
      { strike: 12000, oi: 50, oiChangeSinceBaseline: null },
    ]);
    expect(calculateSupportResistance(withSpot(tieSnapshot, null)).support.slice(0, 2)).toEqual([
      { strike: 10000, oi: 50, oiChangeSinceBaseline: null },
      { strike: 12000, oi: 50, oiChangeSinceBaseline: null },
    ]);
  });

  it('excludes zero OI and returns shorter lists when the expiry is one-sided', () => {
    const oneSided = withRows(
      d1,
      d1.rows.map((row) => ({
        ...row,
        ce: null,
        pe: row.pe === null ? null : { ...row.pe, oi: row.strike >= 13000 ? 0 : row.pe.oi },
      })),
    );

    expect(calculateSupportResistance(oneSided)).toMatchObject({
      support: [
        { strike: 11000, oi: 90 },
        { strike: 12000, oi: 70 },
        { strike: 10000, oi: 60 },
      ],
      resistance: [],
      missing: false,
      partial: true,
    });
  });

  it('returns missing lists for an empty chain', () => {
    expect(calculateSupportResistance(withRows(d1, []))).toEqual({
      scope: 'FULL_EXPIRY',
      support: [],
      resistance: [],
      missing: true,
      partial: false,
    });
  });

  it('honors configured visible-window scope and side-of-spot filtering', () => {
    const config = AnalyticsConfigSchema.parse({
      ...ANALYTICS_CONFIG,
      window: { windowStrikes: 1 },
      supportResistance: {
        ...ANALYTICS_CONFIG.supportResistance,
        scope: 'VISIBLE_WINDOW',
        sideOfSpotFilter: true,
      },
    });

    expect(calculateSupportResistance(d1, config)).toMatchObject({
      scope: 'VISIBLE_WINDOW',
      support: [
        { strike: 11000, oi: 90 },
        { strike: 12000, oi: 70 },
      ],
      resistance: [{ strike: 13000, oi: 80 }],
    });
  });

  it('includes baseline OI change on each level when available', () => {
    const withBaseline = withRows(
      d1,
      d1.rows.map((row) =>
        row.strike === 11000 && row.pe !== null
          ? {
              ...row,
              pe: { ...row.pe, prevOi: 80, prevOiSource: 'OWN_CLOSE_SNAPSHOT' as const },
            }
          : row,
      ),
    );

    expect(calculateSupportResistance(withBaseline).support[0]).toEqual({
      strike: 11000,
      oi: 90,
      oiChangeSinceBaseline: 10,
    });
  });
});
