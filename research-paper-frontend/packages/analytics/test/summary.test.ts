import { describe, expect, it } from 'vitest';
import { createAnalyticsSummary, AnalyticsSummarySchema } from '../src/summary';
import { ChainSnapshotSchema } from '../src/schema';
import d1Fixture from './fixtures/d1.json';

describe('analytics summary for UI and AI context', () => {
  it('combines scoped metrics, OI levels, build-up counts, and explainable stance votes', () => {
    const snapshot = ChainSnapshotSchema.parse(d1Fixture);
    const summary = createAnalyticsSummary(snapshot);

    expect(AnalyticsSummarySchema.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({
      underlying: 'NIFTY',
      expiry: '2026-12-31',
      asOf: '2026-12-04T12:00:00.000Z',
      spot: 12300,
      scope: 'FULL_EXPIRY',
      pcr: { value: 1.3, displayValue: '1.30' },
      maxPain: { value: 12000 },
      supportResistance: {
        support: [
          { strike: 11000, oi: 90 },
          { strike: 12000, oi: 70 },
          { strike: 10000, oi: 60 },
        ],
        resistance: [
          { strike: 13000, oi: 80 },
          { strike: 12000, oi: 50 },
          { strike: 14000, oi: 40 },
        ],
      },
      buildUp: {
        scope: 'FULL_EXPIRY',
        ce: { unavailable: 5 },
        pe: { unavailable: 5 },
        missing: true,
        partial: true,
      },
      stance: {
        label: 'BULLISH',
        scoreDisplay: '0.60',
        availableInputs: 2,
        requiredInputs: 2,
      },
      missing: false,
      partial: true,
    });
    expect(summary.stance.votes.map(({ metric, vote }) => [metric, vote])).toEqual([
      ['PCR', 2],
      ['MAX_PAIN', -1],
      ['BUILD_UP', null],
    ]);
  });

  it('marks an empty chain missing and stance insufficient', () => {
    const snapshot = ChainSnapshotSchema.parse({ ...d1Fixture, rows: [] });
    const summary = createAnalyticsSummary(snapshot);

    expect(summary).toMatchObject({
      pcr: { value: null, reason: 'NO_DATA', missing: true },
      maxPain: { value: null, reason: 'NO_DATA', missing: true },
      supportResistance: { missing: true },
      buildUp: { missing: true },
      stance: { label: 'INSUFFICIENT_DATA', missing: true },
      missing: true,
    });
  });
});
