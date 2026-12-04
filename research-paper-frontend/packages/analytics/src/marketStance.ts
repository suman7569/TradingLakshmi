import { z } from 'zod';
import { ANALYTICS_CONFIG } from './config';
import { BuildUpSideCountsSchema, BuildUpSummarySchema } from './buildUpSummary';
import { PcrScopeSchema, type AnalyticsConfig } from './schema';

const NonnegativeInteger = z.number().int().nonnegative();
const PositiveInteger = z.number().int().positive();
const VoteValue = z.number().int().nullable();
const OiTotal = z.string().regex(/^(0|[1-9]\d*)$/);

export const MarketStanceInputSchema = z.strictObject({
  pcr: z.strictObject({
    scope: PcrScopeSchema,
    putOi: OiTotal,
    callOi: OiTotal,
    ratio: z.number().nonnegative().nullable(),
  }),
  spot: z.number().int().positive().nullable(),
  maxPain: z.number().int().positive().nullable(),
  buildUp: BuildUpSummarySchema,
});
export type MarketStanceInput = z.infer<typeof MarketStanceInputSchema>;

const StanceVoteBase = {
  vote: VoteValue,
  weight: PositiveInteger,
  missing: z.boolean(),
};

export const MarketStanceVoteSchema = z.discriminatedUnion('metric', [
  z.strictObject({
    metric: z.literal('PCR'),
    input: z.strictObject({
      scope: PcrScopeSchema,
      putOi: OiTotal,
      callOi: OiTotal,
      ratio: z.number().nonnegative().nullable(),
    }),
    ...StanceVoteBase,
    maxAbs: z.literal(2),
  }),
  z.strictObject({
    metric: z.literal('MAX_PAIN'),
    input: z.strictObject({
      spot: z.number().int().positive().nullable(),
      maxPain: z.number().int().positive().nullable(),
    }),
    ...StanceVoteBase,
    maxAbs: z.literal(1),
  }),
  z.strictObject({
    metric: z.literal('BUILD_UP'),
    input: z.strictObject({
      ce: BuildUpSideCountsSchema,
      pe: BuildUpSideCountsSchema,
      bull: NonnegativeInteger,
      bear: NonnegativeInteger,
    }),
    ...StanceVoteBase,
    maxAbs: z.literal(1),
  }),
]);
export type MarketStanceVote = z.infer<typeof MarketStanceVoteSchema>;

export const MarketStanceResultSchema = z.strictObject({
  label: z.enum(['BEARISH', 'WEAK', 'NEUTRAL', 'STRONG', 'BULLISH', 'INSUFFICIENT_DATA']),
  score: z.number().nullable(),
  scoreDisplay: z.string().nullable(),
  numerator: z.number().int().nullable(),
  denominator: z.number().int().nullable(),
  availableInputs: NonnegativeInteger,
  requiredInputs: PositiveInteger,
  votes: z.array(MarketStanceVoteSchema),
  missing: z.boolean(),
});
export type MarketStanceResult = z.infer<typeof MarketStanceResultSchema>;

function pcrVote(input: MarketStanceInput['pcr'], config: AnalyticsConfig): number | null {
  if (input.ratio === null) return null;
  const putOi = BigInt(input.putOi);
  const callOi = BigInt(input.callOi);
  if (callOi === 0n) return null;

  const scaledPut = putOi * 1000n;
  if (scaledPut >= BigInt(config.stance.pcrBandsMilli.plus2AtOrAbove) * callOi) return 2;
  if (scaledPut >= BigInt(config.stance.pcrBandsMilli.plus1AtOrAbove) * callOi) return 1;
  if (scaledPut <= BigInt(config.stance.pcrBandsMilli.minus2AtOrBelow) * callOi) return -2;
  if (scaledPut <= BigInt(config.stance.pcrBandsMilli.minus1AtOrBelow) * callOi) return -1;
  return 0;
}

function maxPainVote(spot: number | null, maxPain: number | null, config: AnalyticsConfig) {
  if (spot === null || maxPain === null) return null;
  const difference = BigInt(spot) - BigInt(maxPain);
  const scaledDifference = difference * 10_000n;
  const threshold = BigInt(config.stance.maxPainBandBps) * BigInt(spot);
  if (scaledDifference >= threshold) return -1;
  if (scaledDifference <= -threshold) return 1;
  return 0;
}

function buildUpBalance(input: MarketStanceInput['buildUp']) {
  const { ce, pe } = input;
  const bull = ce.longBuildUp + ce.shortCovering + pe.shortBuildUp + pe.longUnwinding;
  const bear = ce.shortBuildUp + ce.longUnwinding + pe.longBuildUp + pe.shortCovering;
  return { bull, bear };
}

function buildUpVote(bull: number, bear: number, config: AnalyticsConfig): number | null {
  const total = BigInt(bull) + BigInt(bear);
  if (total === 0n) return null;
  const difference = BigInt(bull) - BigInt(bear);
  const scaledDifference = difference * 1000n;
  const threshold = BigInt(config.stance.buildUpBalanceMilli) * total;
  if (scaledDifference >= threshold) return 1;
  if (scaledDifference <= -threshold) return -1;
  return 0;
}

function formatScore(numerator: bigint, denominator: bigint): string {
  const negative = numerator < 0n;
  const scaled = (negative ? -numerator : numerator) * 100n;
  const quotient = scaled / denominator;
  const remainder = scaled % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  const whole = (rounded / 100n).toString();
  const fraction = (rounded % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

function labelForScore(numerator: bigint, denominator: bigint, config: AnalyticsConfig) {
  const scaledNumerator = numerator * 1000n;
  const { labelEdgesMilli } = config.stance;
  if (scaledNumerator >= BigInt(labelEdgesMilli.bullish) * denominator) return 'BULLISH';
  if (scaledNumerator >= BigInt(labelEdgesMilli.strong) * denominator) return 'STRONG';
  if (scaledNumerator > BigInt(labelEdgesMilli.weak) * denominator) return 'NEUTRAL';
  if (scaledNumerator > BigInt(labelEdgesMilli.bearish) * denominator) return 'WEAK';
  return 'BEARISH';
}

export function calculateMarketStance(
  input: MarketStanceInput,
  config: AnalyticsConfig = ANALYTICS_CONFIG,
): MarketStanceResult {
  if (input.pcr.scope !== input.buildUp.scope)
    throw new RangeError('PCR and build-up stance inputs must use the same scope.');

  const { bull, bear } = buildUpBalance(input.buildUp);
  const pcrSignal = pcrVote(input.pcr, config);
  const painSignal = maxPainVote(input.spot, input.maxPain, config);
  const buildUpSignal = buildUpVote(bull, bear, config);
  const votes: MarketStanceVote[] = [
    {
      metric: 'PCR',
      input: input.pcr,
      vote: pcrSignal,
      weight: config.stance.weights.pcr,
      maxAbs: 2,
      missing: pcrSignal === null,
    },
    {
      metric: 'MAX_PAIN',
      input: { spot: input.spot, maxPain: input.maxPain },
      vote: painSignal,
      weight: config.stance.weights.maxPain,
      maxAbs: 1,
      missing: painSignal === null,
    },
    {
      metric: 'BUILD_UP',
      input: { ce: input.buildUp.ce, pe: input.buildUp.pe, bull, bear },
      vote: buildUpSignal,
      weight: config.stance.weights.buildUp,
      maxAbs: 1,
      missing: buildUpSignal === null,
    },
  ];
  const availableVotes = votes.filter((vote) => vote.vote !== null);
  if (availableVotes.length < config.stance.minInputs)
    return {
      label: 'INSUFFICIENT_DATA',
      score: null,
      scoreDisplay: null,
      numerator: null,
      denominator: null,
      availableInputs: availableVotes.length,
      requiredInputs: config.stance.minInputs,
      votes,
      missing: true,
    };

  let numerator = 0n;
  let denominator = 0n;
  for (const vote of availableVotes) {
    if (vote.vote === null) continue;
    numerator += BigInt(vote.weight) * BigInt(vote.vote);
    denominator += BigInt(vote.weight) * BigInt(vote.maxAbs);
  }

  return {
    label: labelForScore(numerator, denominator, config),
    score: Number(numerator) / Number(denominator),
    scoreDisplay: formatScore(numerator, denominator),
    numerator: Number(numerator),
    denominator: Number(denominator),
    availableInputs: availableVotes.length,
    requiredInputs: config.stance.minInputs,
    votes,
    missing: false,
  };
}
