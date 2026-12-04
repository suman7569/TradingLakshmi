import { describe, expect, it } from 'vitest';
import { ANALYTICS_CONFIG } from '../src/config';
import { calculateMarketStance, MarketStanceInputSchema } from '../src/marketStance';
import { BuildUpSideCountsSchema, type BuildUpSummary } from '../src/buildUpSummary';
import { AnalyticsConfigSchema } from '../src/schema';

function sideCounts(counts: Partial<ReturnType<typeof BuildUpSideCountsSchema.parse>> = {}) {
  return BuildUpSideCountsSchema.parse({
    longBuildUp: 0,
    shortBuildUp: 0,
    shortCovering: 0,
    longUnwinding: 0,
    neutral: 0,
    unavailable: 0,
    ...counts,
  });
}

function buildUp(
  ce: Partial<ReturnType<typeof BuildUpSideCountsSchema.parse>> = {},
  pe: Partial<ReturnType<typeof BuildUpSideCountsSchema.parse>> = {},
): BuildUpSummary {
  const ceCounts = sideCounts(ce);
  const peCounts = sideCounts(pe);
  const available =
    ceCounts.longBuildUp +
    ceCounts.shortBuildUp +
    ceCounts.shortCovering +
    ceCounts.longUnwinding +
    ceCounts.neutral +
    peCounts.longBuildUp +
    peCounts.shortBuildUp +
    peCounts.shortCovering +
    peCounts.longUnwinding +
    peCounts.neutral;
  const unavailable = ceCounts.unavailable + peCounts.unavailable;
  return {
    scope: 'FULL_EXPIRY',
    ce: ceCounts,
    pe: peCounts,
    missing: available === 0,
    partial: unavailable > 0,
  };
}

function stanceInput({
  putOi = 260,
  callOi = 200,
  spot = 12300,
  maxPain = 12000,
  summary = buildUp(
    { longBuildUp: 4, shortBuildUp: 2, shortCovering: 3, longUnwinding: 1 },
    {
      longBuildUp: 1,
      shortBuildUp: 4,
      shortCovering: 1,
      longUnwinding: 1,
    },
  ),
}: {
  putOi?: number;
  callOi?: number;
  spot?: number | null;
  maxPain?: number | null;
  summary?: BuildUpSummary;
} = {}) {
  return MarketStanceInputSchema.parse({
    pcr: {
      scope: 'FULL_EXPIRY',
      putOi: String(putOi),
      callOi: String(callOi),
      ratio: callOi === 0 ? null : putOi / callOi,
    },
    spot,
    maxPain,
    buildUp: summary,
  });
}

describe('deterministic market stance', () => {
  it('matches hand-computed design example S1 with all vote inputs exposed', () => {
    const result = calculateMarketStance(stanceInput());

    expect(result).toMatchObject({
      label: 'BULLISH',
      scoreDisplay: '0.71',
      numerator: 10,
      denominator: 14,
      availableInputs: 3,
      requiredInputs: 2,
      missing: false,
    });
    expect(result.votes.map(({ metric, vote }) => [metric, vote])).toEqual([
      ['PCR', 2],
      ['MAX_PAIN', -1],
      ['BUILD_UP', 1],
    ]);
    expect(result.votes[0]?.input).toMatchObject({
      scope: 'FULL_EXPIRY',
      putOi: '260',
      callOi: '200',
      ratio: 1.3,
    });
  });

  it('matches design examples S2 through S5', () => {
    const s2 = calculateMarketStance(
      stanceInput({
        putOi: 80,
        callOi: 100,
        spot: 9900,
        maxPain: 10000,
        summary: buildUp({ longBuildUp: 2, longUnwinding: 6 }),
      }),
    );
    const s3 = calculateMarketStance(
      stanceInput({
        maxPain: null,
        summary: buildUp(
          { longBuildUp: 4, shortBuildUp: 2, shortCovering: 3, longUnwinding: 1 },
          { longBuildUp: 1, shortBuildUp: 4, shortCovering: 1, longUnwinding: 1 },
        ),
      }),
    );
    const s4 = calculateMarketStance(
      stanceInput({
        maxPain: null,
        summary: buildUp({ neutral: 3 }, { neutral: 3 }),
      }),
    );
    const s5 = calculateMarketStance(
      stanceInput({
        putOi: 100,
        callOi: 100,
        spot: 10020,
        maxPain: 10000,
        summary: buildUp({ longBuildUp: 5, shortBuildUp: 5 }),
      }),
    );

    expect(s2).toMatchObject({
      label: 'WEAK',
      scoreDisplay: '-0.43',
      numerator: -6,
      denominator: 14,
    });
    expect(s2.votes.map(({ vote }) => vote)).toEqual([-1, 1, -1]);
    expect(s3).toMatchObject({
      label: 'BULLISH',
      scoreDisplay: '1.00',
      numerator: 12,
      denominator: 12,
    });
    expect(s3.votes[1]).toMatchObject({ metric: 'MAX_PAIN', vote: null, missing: true });
    expect(s4).toMatchObject({
      label: 'INSUFFICIENT_DATA',
      score: null,
      scoreDisplay: null,
      availableInputs: 1,
      requiredInputs: 2,
      missing: true,
    });
    expect(s5).toMatchObject({
      label: 'NEUTRAL',
      scoreDisplay: '0.00',
      numerator: 0,
      denominator: 14,
    });
    expect(s5.votes.map(({ vote }) => vote)).toEqual([0, 0, 0]);
  });

  it('applies exact stance label edges at +0.60, +0.20, -0.20, and -0.60', () => {
    const config = AnalyticsConfigSchema.parse({
      ...ANALYTICS_CONFIG,
      stance: {
        ...ANALYTICS_CONFIG.stance,
        weights: { pcr: 3, maxPain: 4, buildUp: 1 },
      },
    });
    const buildUpMissing = buildUp({ neutral: 1 });
    const cases = [
      {
        input: stanceInput({
          putOi: 1300,
          callOi: 1000,
          spot: 10000,
          maxPain: 10000,
          summary: buildUpMissing,
        }),
        label: 'BULLISH',
        score: '0.60',
      },
      {
        input: stanceInput({
          putOi: 1300,
          callOi: 1000,
          spot: 10000,
          maxPain: 9900,
          summary: buildUpMissing,
        }),
        label: 'STRONG',
        score: '0.20',
      },
      {
        input: stanceInput({
          putOi: 0,
          callOi: 1000,
          spot: 9900,
          maxPain: 10000,
          summary: buildUpMissing,
        }),
        label: 'WEAK',
        score: '-0.20',
      },
      {
        input: stanceInput({
          putOi: 0,
          callOi: 1000,
          spot: 10000,
          maxPain: 10000,
          summary: buildUpMissing,
        }),
        label: 'BEARISH',
        score: '-0.60',
      },
    ];

    expect(
      cases.map(({ input }) => {
        const result = calculateMarketStance(input, config);
        return [result.label, result.scoreDisplay];
      }),
    ).toEqual(cases.map(({ label, score }) => [label, score]));
  });

  it('uses inclusive PCR and build-up balance threshold edges', () => {
    const zeroCounts = buildUp({ neutral: 1 });
    const pcrEdges = [
      { putOi: 1300, vote: 2 },
      { putOi: 1100, vote: 1 },
      { putOi: 900, vote: -1 },
      { putOi: 700, vote: -2 },
    ].map(({ putOi, vote }) => {
      const result = calculateMarketStance(
        stanceInput({ putOi, callOi: 1000, maxPain: null, summary: zeroCounts }),
        { ...ANALYTICS_CONFIG, stance: { ...ANALYTICS_CONFIG.stance, minInputs: 1 } },
      );
      return result.votes[0]?.vote === vote;
    });
    const atBuildUpEdge = calculateMarketStance(
      stanceInput({
        summary: buildUp({ longBuildUp: 60, shortBuildUp: 40 }),
      }),
    );
    const belowBuildUpEdge = calculateMarketStance(
      stanceInput({
        summary: buildUp({ longBuildUp: 59, shortBuildUp: 41 }),
      }),
    );

    expect(pcrEdges).toEqual([true, true, true, true]);
    expect(atBuildUpEdge.votes[2]).toMatchObject({ metric: 'BUILD_UP', vote: 1 });
    expect(belowBuildUpEdge.votes[2]).toMatchObject({ metric: 'BUILD_UP', vote: 0 });
  });

  it('rejects PCR and build-up summaries computed over different scopes', () => {
    expect(() =>
      calculateMarketStance({
        ...stanceInput(),
        buildUp: { ...stanceInput().buildUp, scope: 'VISIBLE_WINDOW' },
      }),
    ).toThrow('PCR and build-up stance inputs must use the same scope.');
  });
});
