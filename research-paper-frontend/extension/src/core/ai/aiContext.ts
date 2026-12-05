import { AppError } from '@ocl/shared';
import { AI_CONFIG } from '../../config/aiConfig';
import {
  AnalyticsSummarySchema,
  AnalyticsConfigSchema,
  ChainSnapshotSchema,
  calculatePcr,
  rowsForScope,
  type AnalyticsConfig,
  type AnalyticsSummary,
  type ChainSnapshot,
  type MarketStanceVote,
} from '@ocl/analytics';
import { z } from 'zod';
import { PcrScopeSchema } from '@ocl/analytics';

const MarketStatusSchema = z.enum([
  'PRE_OPEN',
  'OPEN',
  'POST_CLOSE',
  'CLOSED',
  'HOLIDAY',
  'UNKNOWN',
]);
const FreshnessSchema = z.strictObject({
  status: z.enum(['LIVE', 'DELAYED', 'STALE', 'AS_OF_CLOSE']),
  ageSeconds: z.number().int().nonnegative(),
});
const BuildUpCountsSchema = z.strictObject({
  longBuildUp: z.number().int().nonnegative(),
  shortBuildUp: z.number().int().nonnegative(),
  shortCovering: z.number().int().nonnegative(),
  longUnwinding: z.number().int().nonnegative(),
  neutral: z.number().int().nonnegative(),
});
const LevelSchema = z.strictObject({
  strike: z.number(),
  oi: z.number().int().nonnegative(),
  oiChangeSinceBaseline: z.number().int().nullable().optional(),
});
const StanceInputSchema = z.strictObject({
  rule: z.enum(['PCR_OI', 'MAX_PAIN_VS_SPOT', 'BUILDUP_BALANCE']),
  value: z.number().nullable(),
  direction: z.enum(['BULLISH', 'BEARISH', 'NEUTRAL']),
});
const RecentChangesSchema = z.strictObject({
  windowMinutes: z.number().int().positive(),
  fromAsOf: z.iso.datetime(),
  toAsOf: z.iso.datetime(),
  deltas: z.strictObject({
    spot: z.number().nullable().optional(),
    pcrOi: z.number().nullable().optional(),
    pcrVolume: z.number().nullable().optional(),
    maxPainStrike: z.number().nullable().optional(),
    topSupportStrike: z.number().nullable().optional(),
    topResistanceStrike: z.number().nullable().optional(),
    stanceFrom: z
      .enum(['BEARISH', 'WEAK', 'NEUTRAL', 'STRONG', 'BULLISH', 'INSUFFICIENT_DATA'])
      .nullable()
      .optional(),
    stanceTo: z
      .enum(['BEARISH', 'WEAK', 'NEUTRAL', 'STRONG', 'BULLISH', 'INSUFFICIENT_DATA'])
      .nullable()
      .optional(),
    largestOiChanges: z
      .array(
        z.strictObject({
          strike: z.number(),
          side: z.enum(['CE', 'PE']),
          oiChange: z.number().int(),
        }),
      )
      .max(5)
      .optional(),
  }),
});
const MissingFieldSchema = z.enum([
  'spot',
  'spot (excluded by setting)',
  'daysToExpiry',
  'pcr.oi',
  'pcr.volume',
  'maxPain.strike',
  'supportResistance.support',
  'supportResistance.resistance',
  'buildUp',
  'stance',
  'largestOiChanges (truncated)',
  'stance.inputs (truncated)',
  'supportResistance.oiChange (truncated)',
  'supportResistance.levels (truncated)',
  'recentChanges (truncated)',
]);

export const AIContextSchema = z.strictObject({
  schemaVersion: z.literal(1),
  underlying: z.strictObject({
    symbol: z.string().regex(/^[A-Z0-9&\- .]{1,40}$/),
    exchange: z.enum(['NSE', 'BSE']),
  }),
  spot: z.number().nullable().optional(),
  expiry: z.iso.date(),
  daysToExpiry: z.number().int().nonnegative().nullable().optional(),
  dataAsOf: z.iso.datetime(),
  marketStatus: MarketStatusSchema.optional(),
  freshness: FreshnessSchema,
  pcr: z.strictObject({
    oi: z.number().nullable(),
    volume: z.number().nullable(),
    scope: PcrScopeSchema,
  }),
  maxPain: z.strictObject({
    strike: z.number().nullable(),
    scope: PcrScopeSchema,
  }),
  supportResistance: z.strictObject({
    support: z.array(LevelSchema).max(3),
    resistance: z.array(LevelSchema).max(3),
  }),
  buildUp: z.strictObject({
    strikesConsidered: z.number().int().nonnegative(),
    CE: BuildUpCountsSchema,
    PE: BuildUpCountsSchema,
  }),
  stance: z.strictObject({
    label: z.enum(['BEARISH', 'WEAK', 'NEUTRAL', 'STRONG', 'BULLISH', 'INSUFFICIENT_DATA']),
    rulesetVersion: z.string().regex(/^[a-z0-9.-]{1,20}$/),
    inputs: z.array(StanceInputSchema).max(8),
  }),
  recentChanges: RecentChangesSchema.nullable().optional(),
  missing: z.array(MissingFieldSchema).max(20),
});

export type AIContext = z.infer<typeof AIContextSchema>;
export type AIContextFreshness = z.infer<typeof FreshnessSchema>;
export type AIContextRecentChanges = z.infer<typeof RecentChangesSchema>;
export type AIContextMarketStatus = z.infer<typeof MarketStatusSchema>;

export interface BuildAIContextInput {
  snapshot: ChainSnapshot;
  summary: AnalyticsSummary;
  analyticsConfig: AnalyticsConfig;
  exchange: 'NSE' | 'BSE';
  freshness: AIContextFreshness;
  excludeRawPrices: boolean;
  marketStatus?: AIContextMarketStatus;
  daysToExpiry?: number | null;
  recentChanges?: AIContextRecentChanges | null;
}

export interface BuildAIContextOptions {
  maxContextChars?: number;
  requireRecentChanges?: boolean;
}

const UNDERLYING_SYMBOL = /^[A-Z0-9& .-]{1,40}$/;
const TRUNCATED_LARGEST_OI = 'largestOiChanges (truncated)';
const TRUNCATED_STANCE_INPUTS = 'stance.inputs (truncated)';
const TRUNCATED_LEVEL_CHANGES = 'supportResistance.oiChange (truncated)';
const TRUNCATED_SUPPORT_RESISTANCE = 'supportResistance.levels (truncated)';
const TRUNCATED_RECENT_CHANGES = 'recentChanges (truncated)';

function contextError(): AppError {
  return new AppError('AI_CONTEXT_INVALID');
}

function getUnderlying(value: string, exchange: BuildAIContextInput['exchange']): string {
  const separator = value.indexOf(':');
  const symbol = separator === -1 ? value : value.slice(separator + 1);
  if (
    (separator !== -1 && value.slice(0, separator) !== exchange) ||
    !UNDERLYING_SYMBOL.test(symbol)
  )
    throw contextError();
  return symbol;
}

function valueForStanceVote(vote: MarketStanceVote): number | null {
  switch (vote.metric) {
    case 'PCR':
      return roundTwoDecimals(vote.input.ratio);
    case 'MAX_PAIN':
      if (vote.input.spot === null || vote.input.maxPain === null) return null;
      return roundTwoDecimals((vote.input.spot - vote.input.maxPain) / vote.input.spot);
    case 'BUILD_UP': {
      const total = vote.input.bull + vote.input.bear;
      return total === 0 ? null : roundTwoDecimals((vote.input.bull - vote.input.bear) / total);
    }
  }
}

function roundTwoDecimals(value: number | null): number | null {
  return value === null ? null : Number(value.toFixed(2));
}

function contextRule(vote: MarketStanceVote): AIContext['stance']['inputs'][number]['rule'] {
  switch (vote.metric) {
    case 'PCR':
      return 'PCR_OI';
    case 'MAX_PAIN':
      return 'MAX_PAIN_VS_SPOT';
    case 'BUILD_UP':
      return 'BUILDUP_BALANCE';
  }
}

function contextDirection(
  vote: MarketStanceVote,
): AIContext['stance']['inputs'][number]['direction'] {
  if (vote.vote === null || vote.vote === 0) return 'NEUTRAL';
  return vote.vote > 0 ? 'BULLISH' : 'BEARISH';
}

function toCounts(counts: AnalyticsSummary['buildUp']['ce']): AIContext['buildUp']['CE'] {
  return {
    longBuildUp: counts.longBuildUp,
    shortBuildUp: counts.shortBuildUp,
    shortCovering: counts.shortCovering,
    longUnwinding: counts.longUnwinding,
    neutral: counts.neutral,
  };
}

function normalizeRecentChanges(
  recentChanges: AIContextRecentChanges | null | undefined,
  excludeRawPrices: boolean,
): AIContextRecentChanges | null | undefined {
  if (recentChanges === null || recentChanges === undefined) return recentChanges;
  const deltas = { ...recentChanges.deltas };
  if (excludeRawPrices) deltas.spot = null;
  else if (typeof deltas.spot === 'number') deltas.spot = roundTwoDecimals(deltas.spot);
  if (typeof deltas.pcrOi === 'number') deltas.pcrOi = roundTwoDecimals(deltas.pcrOi);
  if (typeof deltas.pcrVolume === 'number') deltas.pcrVolume = roundTwoDecimals(deltas.pcrVolume);
  if (typeof deltas.maxPainStrike === 'number')
    deltas.maxPainStrike = roundTwoDecimals(deltas.maxPainStrike);
  if (typeof deltas.topSupportStrike === 'number')
    deltas.topSupportStrike = roundTwoDecimals(deltas.topSupportStrike);
  if (typeof deltas.topResistanceStrike === 'number')
    deltas.topResistanceStrike = roundTwoDecimals(deltas.topResistanceStrike);
  if (deltas.largestOiChanges !== undefined) {
    deltas.largestOiChanges = deltas.largestOiChanges.map((change) => ({
      ...change,
      strike: roundTwoDecimals(change.strike) ?? change.strike,
    }));
  }
  return { ...recentChanges, deltas };
}

function serialize(context: AIContext): string {
  return JSON.stringify(context);
}

function addMissing(context: AIContext, field: AIContext['missing'][number]): void {
  if (context.missing.includes(field)) return;
  if (context.missing.length >= 20) throw new AppError('AI_CONTEXT_TOO_LARGE');
  context.missing.push(field);
}

function dataLength(context: AIContext): number {
  return serialize(context).length;
}

function reduceToBudget(
  original: AIContext,
  maxContextChars: number,
  requireRecentChanges: boolean,
): AIContext {
  const context = structuredClone(original);
  if (dataLength(context) <= maxContextChars) return context;

  const largestOiChanges = context.recentChanges?.deltas.largestOiChanges;
  if (largestOiChanges !== undefined) {
    const ranked = [...largestOiChanges].sort(
      (left, right) => Math.abs(right.oiChange) - Math.abs(left.oiChange),
    );
    if (
      ranked.length > 3 &&
      context.recentChanges !== undefined &&
      context.recentChanges !== null
    ) {
      context.recentChanges.deltas.largestOiChanges = ranked.slice(0, 3);
      addMissing(context, TRUNCATED_LARGEST_OI);
    }
    if (
      dataLength(context) > maxContextChars &&
      context.recentChanges !== undefined &&
      context.recentChanges !== null
    ) {
      delete context.recentChanges.deltas.largestOiChanges;
      addMissing(context, TRUNCATED_LARGEST_OI);
    }
    if (dataLength(context) <= maxContextChars) return context;
  }

  if (context.stance.inputs.length > 4) {
    context.stance.inputs = context.stance.inputs.slice(0, 4);
    addMissing(context, TRUNCATED_STANCE_INPUTS);
  }
  if (dataLength(context) <= maxContextChars) return context;

  let removedOiChanges = false;
  for (const levels of [context.supportResistance.support, context.supportResistance.resistance]) {
    for (const level of levels) {
      if (level.oiChangeSinceBaseline !== undefined) {
        delete level.oiChangeSinceBaseline;
        removedOiChanges = true;
      }
    }
  }
  if (removedOiChanges) addMissing(context, TRUNCATED_LEVEL_CHANGES);
  if (dataLength(context) <= maxContextChars) return context;

  for (const keep of [2, 1]) {
    if (
      context.supportResistance.support.length > keep ||
      context.supportResistance.resistance.length > keep
    ) {
      context.supportResistance.support = context.supportResistance.support.slice(0, keep);
      context.supportResistance.resistance = context.supportResistance.resistance.slice(0, keep);
      addMissing(context, TRUNCATED_SUPPORT_RESISTANCE);
    }
    if (dataLength(context) <= maxContextChars) return context;
  }

  if (context.recentChanges !== undefined && context.recentChanges !== null) {
    if (requireRecentChanges) throw new AppError('AI_CONTEXT_TOO_LARGE');
    context.recentChanges = null;
    addMissing(context, TRUNCATED_RECENT_CHANGES);
  }
  if (dataLength(context) > maxContextChars) throw new AppError('AI_CONTEXT_TOO_LARGE');
  return context;
}

export function buildAIContext(
  input: BuildAIContextInput,
  options: BuildAIContextOptions = {},
): AIContext {
  const maxContextChars = options.maxContextChars ?? AI_CONFIG.limits.maxContextChars;
  if (
    !Number.isSafeInteger(maxContextChars) ||
    maxContextChars <= 0 ||
    maxContextChars > AI_CONFIG.limits.maxContextChars
  )
    throw new AppError('AI_CONTEXT_TOO_LARGE');

  let snapshot: ChainSnapshot;
  let summary: AnalyticsSummary;
  let analyticsConfig: AnalyticsConfig;
  let recentChanges: AIContextRecentChanges | null | undefined;
  try {
    snapshot = ChainSnapshotSchema.parse(input.snapshot);
    summary = AnalyticsSummarySchema.parse(input.summary);
    analyticsConfig = AnalyticsConfigSchema.parse(input.analyticsConfig);
    recentChanges =
      input.recentChanges === undefined
        ? undefined
        : input.recentChanges === null
          ? null
          : RecentChangesSchema.parse(input.recentChanges);
    FreshnessSchema.parse(input.freshness);
  } catch {
    throw contextError();
  }

  if (
    summary.underlying !== snapshot.underlying ||
    summary.expiry !== snapshot.expiry ||
    summary.asOf !== snapshot.asOf ||
    summary.pcr.scope !== summary.scope ||
    summary.buildUp.scope !== summary.scope
  )
    throw contextError();
  if (snapshot.rows.length === 0) throw new AppError('AI_NO_DATA');

  const symbol = getUnderlying(summary.underlying, input.exchange);
  const pcrVolume = calculatePcr(snapshot, 'VOLUME', analyticsConfig, summary.scope);
  const scopedRows = rowsForScope(
    snapshot,
    summary.buildUp.scope,
    analyticsConfig.window.windowStrikes,
  );
  const votes = summary.stance.votes
    .map((vote, index) => ({ vote, index }))
    .sort(
      (left, right) =>
        Math.abs((right.vote.vote ?? 0) * right.vote.weight) -
          Math.abs((left.vote.vote ?? 0) * left.vote.weight) || left.index - right.index,
    )
    .map(({ vote }) => ({
      rule: contextRule(vote),
      value: valueForStanceVote(vote),
      direction: contextDirection(vote),
    }));

  const missing: string[] = [];
  if (input.excludeRawPrices || summary.spot === null) {
    missing.push(input.excludeRawPrices ? 'spot (excluded by setting)' : 'spot');
  }
  if (input.daysToExpiry === null || input.daysToExpiry === undefined) missing.push('daysToExpiry');
  if (summary.pcr.value === null) missing.push('pcr.oi');
  if (pcrVolume.value === null) missing.push('pcr.volume');
  if (summary.maxPain.value === null) missing.push('maxPain.strike');
  if (summary.supportResistance.support.length === 0) missing.push('supportResistance.support');
  if (summary.supportResistance.resistance.length === 0)
    missing.push('supportResistance.resistance');
  if (summary.buildUp.missing) missing.push('buildUp');
  if (summary.stance.missing) missing.push('stance');

  const normalizedRecentChanges = normalizeRecentChanges(recentChanges, input.excludeRawPrices);
  let context: AIContext;
  try {
    context = AIContextSchema.parse({
      schemaVersion: 1,
      underlying: { symbol, exchange: input.exchange },
      spot: input.excludeRawPrices ? null : roundTwoDecimals(summary.spot),
      expiry: summary.expiry,
      daysToExpiry: input.daysToExpiry ?? null,
      dataAsOf: summary.asOf,
      ...(input.marketStatus === undefined ? {} : { marketStatus: input.marketStatus }),
      freshness: input.freshness,
      pcr: {
        oi: roundTwoDecimals(summary.pcr.value),
        volume: roundTwoDecimals(pcrVolume.value),
        scope: summary.scope,
      },
      maxPain: {
        strike: roundTwoDecimals(summary.maxPain.value),
        scope: summary.maxPain.scope,
      },
      supportResistance: {
        support: summary.supportResistance.support.map((level) => ({
          ...level,
          strike: roundTwoDecimals(level.strike) ?? level.strike,
        })),
        resistance: summary.supportResistance.resistance.map((level) => ({
          ...level,
          strike: roundTwoDecimals(level.strike) ?? level.strike,
        })),
      },
      buildUp: {
        strikesConsidered: scopedRows.length,
        CE: toCounts(summary.buildUp.ce),
        PE: toCounts(summary.buildUp.pe),
      },
      stance: {
        label: summary.stance.label,
        rulesetVersion: analyticsConfig.stance.rulesetVersion,
        inputs: votes,
      },
      ...(normalizedRecentChanges === undefined ? {} : { recentChanges: normalizedRecentChanges }),
      missing,
    });
  } catch {
    throw contextError();
  }

  return reduceToBudget(context, maxContextChars, options.requireRecentChanges ?? false);
}

export function serializeAIContext(context: AIContext): string {
  const serialized = serialize(AIContextSchema.parse(context));
  if (serialized.length > AI_CONFIG.limits.maxContextChars)
    throw new AppError('AI_CONTEXT_TOO_LARGE');
  return serialized;
}
