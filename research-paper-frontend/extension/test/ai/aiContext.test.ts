import { ANALYTICS_CONFIG, createAnalyticsSummary, ChainSnapshotSchema } from '@ocl/analytics';
import { AppError } from '@ocl/shared';
import { describe, expect, it } from 'vitest';
import d1Fixture from '../../../packages/analytics/test/fixtures/d1.json';
import {
  AIContextSchema,
  buildAIContext,
  serializeAIContext,
  type AIContext,
  type BuildAIContextInput,
} from '../../src/core/ai/aiContext';

const snapshot = ChainSnapshotSchema.parse(d1Fixture);
const summary = createAnalyticsSummary(snapshot);

function expectCode(action: () => unknown, code: string): void {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code });
    return;
  }
  throw new Error(`Expected ${code} to be thrown.`);
}

function addTruncation(context: AIContext, field: AIContext['missing'][number]): void {
  if (!context.missing.includes(field)) context.missing.push(field);
}

function expectedContextWithoutRecentChanges(context: AIContext): AIContext {
  const expected = structuredClone(context);
  const changes = expected.recentChanges;
  const largest = changes?.deltas.largestOiChanges;
  if (changes !== null && changes !== undefined && largest !== undefined) {
    changes.deltas.largestOiChanges = [...largest]
      .sort((left, right) => Math.abs(right.oiChange) - Math.abs(left.oiChange))
      .slice(0, 3);
    addTruncation(expected, 'largestOiChanges (truncated)');
    delete changes.deltas.largestOiChanges;
  }
  addTruncation(expected, 'largestOiChanges (truncated)');
  for (const levels of [
    expected.supportResistance.support,
    expected.supportResistance.resistance,
  ]) {
    for (const level of levels) delete level.oiChangeSinceBaseline;
  }
  addTruncation(expected, 'supportResistance.oiChange (truncated)');
  expected.supportResistance.support = expected.supportResistance.support.slice(0, 1);
  expected.supportResistance.resistance = expected.supportResistance.resistance.slice(0, 1);
  addTruncation(expected, 'supportResistance.levels (truncated)');
  expected.recentChanges = null;
  addTruncation(expected, 'recentChanges (truncated)');
  return expected;
}

function createInput(overrides: Partial<BuildAIContextInput> = {}): BuildAIContextInput {
  return {
    snapshot,
    summary,
    analyticsConfig: ANALYTICS_CONFIG,
    exchange: 'NSE',
    freshness: { status: 'LIVE', ageSeconds: 3 },
    excludeRawPrices: true,
    marketStatus: 'OPEN',
    daysToExpiry: 27,
    recentChanges: {
      windowMinutes: 15,
      fromAsOf: '2026-12-04T11:45:00.000Z',
      toAsOf: '2026-12-04T12:00:00.000Z',
      deltas: {
        spot: 100,
        pcrOi: 0.02,
        largestOiChanges: [
          { strike: 10000, side: 'PE', oiChange: 100 },
          { strike: 11000, side: 'CE', oiChange: -500 },
          { strike: 12000, side: 'CE', oiChange: 200 },
          { strike: 13000, side: 'PE', oiChange: -400 },
          { strike: 14000, side: 'CE', oiChange: 300 },
        ],
      },
    },
    ...overrides,
  };
}

describe('AI context builder', () => {
  it('creates the fixed schema snapshot and keeps required freshness metadata', () => {
    const context = buildAIContext(createInput());

    expect(AIContextSchema.parse(context)).toEqual(context);
    expect(serializeAIContext(context)).toMatchInlineSnapshot(
      `"{"schemaVersion":1,"underlying":{"symbol":"NIFTY","exchange":"NSE"},"spot":null,"expiry":"2026-12-31","daysToExpiry":27,"dataAsOf":"2026-12-04T12:00:00.000Z","marketStatus":"OPEN","freshness":{"status":"LIVE","ageSeconds":3},"pcr":{"oi":1.3,"volume":1,"scope":"FULL_EXPIRY"},"maxPain":{"strike":12000,"scope":"FULL_EXPIRY"},"supportResistance":{"support":[{"strike":11000,"oi":90,"oiChangeSinceBaseline":null},{"strike":12000,"oi":70,"oiChangeSinceBaseline":null},{"strike":10000,"oi":60,"oiChangeSinceBaseline":null}],"resistance":[{"strike":13000,"oi":80,"oiChangeSinceBaseline":null},{"strike":12000,"oi":50,"oiChangeSinceBaseline":null},{"strike":14000,"oi":40,"oiChangeSinceBaseline":null}]},"buildUp":{"strikesConsidered":5,"CE":{"longBuildUp":0,"shortBuildUp":0,"shortCovering":0,"longUnwinding":0,"neutral":0},"PE":{"longBuildUp":0,"shortBuildUp":0,"shortCovering":0,"longUnwinding":0,"neutral":0}},"stance":{"label":"BULLISH","rulesetVersion":"stance-1.0","inputs":[{"rule":"PCR_OI","value":1.3,"direction":"BULLISH"},{"rule":"MAX_PAIN_VS_SPOT","value":0.02,"direction":"BEARISH"},{"rule":"BUILDUP_BALANCE","value":null,"direction":"NEUTRAL"}]},"recentChanges":{"windowMinutes":15,"fromAsOf":"2026-12-04T11:45:00.000Z","toAsOf":"2026-12-04T12:00:00.000Z","deltas":{"spot":null,"pcrOi":0.02,"largestOiChanges":[{"strike":10000,"side":"PE","oiChange":100},{"strike":11000,"side":"CE","oiChange":-500},{"strike":12000,"side":"CE","oiChange":200},{"strike":13000,"side":"PE","oiChange":-400},{"strike":14000,"side":"CE","oiChange":300}]}},"missing":["spot (excluded by setting)","buildUp"]}"`,
    );
    expect(context.dataAsOf).toBe('2026-12-04T12:00:00.000Z');
    expect(context.freshness).toEqual({ status: 'LIVE', ageSeconds: 3 });
  });

  it('never includes personal identifiers or unknown fields in the context JSON', () => {
    const context = buildAIContext(createInput());
    const serialized = serializeAIContext(context);

    expect(serialized).not.toContain('@');
    expect(serialized).not.toContain('AB1234');
    expect(serialized).not.toMatch(/"(?:email|userId|user_id|kiteUserId|apiKey|accessToken)"\s*:/i);
    expect(AIContextSchema.safeParse({ ...context, email: 'learner@example.com' }).success).toBe(
      false,
    );
    expect(
      AIContextSchema.safeParse({
        ...context,
        missing: [...context.missing, 'learner@example.com'],
      }).success,
    ).toBe(false);
    expect(
      AIContextSchema.safeParse({
        ...context,
        underlying: { ...context.underlying, userId: 'AB1234' },
      }).success,
    ).toBe(false);
    const contaminatedSummary = Object.assign({}, summary, {
      email: 'learner@example.com',
      userId: 'AB1234',
    });
    expectCode(
      () => buildAIContext(createInput({ summary: contaminatedSummary })),
      'AI_CONTEXT_INVALID',
    );
  });

  it('redacts spot from context and recent changes when raw prices are excluded', () => {
    const context = buildAIContext(createInput());

    expect(context.spot).toBeNull();
    expect(context.recentChanges?.deltas.spot).toBeNull();
    expect(context.missing).toContain('spot (excluded by setting)');
  });

  it('rounds prices and ratios to two decimals before serialization', () => {
    const roundedSnapshot = ChainSnapshotSchema.parse({
      ...snapshot,
      rows: snapshot.rows.map((row, index) =>
        index === 0 && row.ce !== null ? { ...row, ce: { ...row.ce, oi: 11, volume: 33 } } : row,
      ),
    });
    const roundedSummary = createAnalyticsSummary(roundedSnapshot);
    const context = buildAIContext(
      createInput({ snapshot: roundedSnapshot, summary: roundedSummary }),
    );

    expect(context.pcr.oi).toBe(1.29);
    expect(context.pcr.volume).toBe(0.78);
    expect(context.stance.inputs[0]?.value).toBe(1.29);
    expect(context.stance.inputs[1]?.value).toBe(0.02);
  });

  it('truncates the largest OI changes first and respects the measured character budget', () => {
    const full = buildAIContext(createInput());
    const fullLength = serializeAIContext(full).length;
    const truncated = buildAIContext(createInput(), { maxContextChars: fullLength - 1 });
    const serialized = serializeAIContext(truncated);

    expect(serialized.length).toBeLessThanOrEqual(fullLength - 1);
    expect(truncated.recentChanges?.deltas.largestOiChanges).toEqual([
      { strike: 11000, side: 'CE', oiChange: -500 },
      { strike: 13000, side: 'PE', oiChange: -400 },
      { strike: 14000, side: 'CE', oiChange: 300 },
    ]);
    expect(truncated.missing).toContain('largestOiChanges (truncated)');
  });

  it('drops level deltas before reducing support/resistance levels', () => {
    const full = buildAIContext(createInput());
    const withoutLevelDeltas = structuredClone(full);
    const recentChanges = withoutLevelDeltas.recentChanges;
    const oiChanges = withoutLevelDeltas.recentChanges?.deltas.largestOiChanges;
    if (oiChanges !== undefined && recentChanges !== undefined && recentChanges !== null) {
      recentChanges.deltas.largestOiChanges = [...oiChanges]
        .sort((left, right) => Math.abs(right.oiChange) - Math.abs(left.oiChange))
        .slice(0, 3);
      addTruncation(withoutLevelDeltas, 'largestOiChanges (truncated)');
      delete recentChanges.deltas.largestOiChanges;
    }
    addTruncation(withoutLevelDeltas, 'largestOiChanges (truncated)');
    for (const levels of [
      withoutLevelDeltas.supportResistance.support,
      withoutLevelDeltas.supportResistance.resistance,
    ]) {
      for (const level of levels) delete level.oiChangeSinceBaseline;
    }
    addTruncation(withoutLevelDeltas, 'supportResistance.oiChange (truncated)');

    const afterDeltaRemoval = buildAIContext(createInput(), {
      maxContextChars: serializeAIContext(withoutLevelDeltas).length,
    });
    expect(afterDeltaRemoval).toEqual(withoutLevelDeltas);

    const twoLevels = structuredClone(withoutLevelDeltas);
    twoLevels.supportResistance.support = twoLevels.supportResistance.support.slice(0, 2);
    twoLevels.supportResistance.resistance = twoLevels.supportResistance.resistance.slice(0, 2);
    addTruncation(twoLevels, 'supportResistance.levels (truncated)');
    const afterSecondLevelReduction = buildAIContext(createInput(), {
      maxContextChars: serializeAIContext(twoLevels).length,
    });
    expect(afterSecondLevelReduction).toEqual(twoLevels);

    const oneLevel = structuredClone(twoLevels);
    oneLevel.supportResistance.support = oneLevel.supportResistance.support.slice(0, 1);
    oneLevel.supportResistance.resistance = oneLevel.supportResistance.resistance.slice(0, 1);
    const afterFinalLevelReduction = buildAIContext(createInput(), {
      maxContextChars: serializeAIContext(oneLevel).length,
    });
    expect(afterFinalLevelReduction).toEqual(oneLevel);
  });

  it('refuses empty chains, inconsistent inputs, and contexts that cannot fit', () => {
    const emptySnapshot = ChainSnapshotSchema.parse({ ...snapshot, rows: [] });
    const emptySummary = createAnalyticsSummary(emptySnapshot);
    expectCode(
      () => buildAIContext(createInput({ snapshot: emptySnapshot, summary: emptySummary })),
      'AI_NO_DATA',
    );

    const otherSnapshot = ChainSnapshotSchema.parse({ ...snapshot, underlying: 'BANKNIFTY' });
    expectCode(
      () => buildAIContext(createInput({ summary: createAnalyticsSummary(otherSnapshot) })),
      'AI_CONTEXT_INVALID',
    );
    expectCode(() => buildAIContext(createInput(), { maxContextChars: 1 }), 'AI_CONTEXT_TOO_LARGE');
  });

  it('preserves recentChanges when the what-changed template requires it', () => {
    const full = buildAIContext(createInput());
    const expectedWithoutRecentChanges = expectedContextWithoutRecentChanges(full);
    const maxContextChars = serializeAIContext(expectedWithoutRecentChanges).length;

    expect(buildAIContext(createInput(), { maxContextChars })).toEqual(
      expectedWithoutRecentChanges,
    );
    expectCode(
      () =>
        buildAIContext(createInput(), {
          maxContextChars,
          requireRecentChanges: true,
        }),
      'AI_CONTEXT_TOO_LARGE',
    );
    expect(full.recentChanges).not.toBeNull();
  });
});
