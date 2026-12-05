import { z } from 'zod';

const Paise = z.number().int();
const NonnegativePaise = Paise.nonnegative();
const Quantity = z.number().int().nonnegative();

export const PrevOiSourceSchema = z.enum([
  'OWN_CLOSE_SNAPSHOT',
  'HISTORICAL_DAY_CANDLE',
  'UNAVAILABLE',
]);

export const OptionSideSchema = z.strictObject({
  oi: Quantity.nullable(),
  volume: Quantity.nullable(),
  ltp: NonnegativePaise.nullable(),
  prevClose: NonnegativePaise.nullable(),
  prevOi: Quantity.nullable(),
  prevOiSource: PrevOiSourceSchema,
  lotSize: z.number().int().positive(),
});

export const ChainRowSchema = z.strictObject({
  strike: Paise.positive(),
  ce: OptionSideSchema.nullable(),
  pe: OptionSideSchema.nullable(),
});

export const ChainSnapshotSchema = z
  .strictObject({
    underlying: z.string().min(1),
    expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    asOf: z.iso.datetime(),
    spot: Paise.positive().nullable(),
    oiUnit: z.enum(['UNITS', 'CONTRACTS']),
    rows: z.array(ChainRowSchema),
  })
  .refine(
    ({ rows }) =>
      rows.every((row, index) => index === 0 || (rows[index - 1]?.strike ?? 0) < row.strike),
    { message: 'Chain strikes must be strictly ascending and unique.', path: ['rows'] },
  );

export const PcrScopeSchema = z.enum(['FULL_EXPIRY', 'VISIBLE_WINDOW']);
export const PcrMetricSchema = z.enum(['OI', 'VOLUME']);

const PositiveInteger = z.number().int().positive();
const NonnegativeInteger = z.number().int().nonnegative();
const Scope = PcrScopeSchema;

export const AnalyticsConfigSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    classification: z.literal('Technical assumption'),
    window: z.strictObject({ windowStrikes: NonnegativeInteger }),
    pcr: z.strictObject({
      displayDecimals: NonnegativeInteger,
      defaultScope: Scope,
    }),
    maxPain: z.strictObject({
      maxNullShare: z.number().min(0).max(1),
      tieRule: z.literal('NEAREST_SPOT_THEN_LOWER'),
    }),
    oiChange: z.strictObject({
      baselineOrder: z.array(z.enum(['OWN_CLOSE_SNAPSHOT', 'HISTORICAL_DAY_CANDLE'])).min(1),
    }),
    buildUp: z.strictObject({
      minPriceMoveBps: NonnegativeInteger,
      minOiMoveBps: NonnegativeInteger,
    }),
    supportResistance: z.strictObject({
      levels: PositiveInteger,
      scope: Scope,
      sideOfSpotFilter: z.boolean(),
    }),
    stance: z.strictObject({
      rulesetVersion: z.string().regex(/^[a-z0-9.-]{1,20}$/),
      minInputs: PositiveInteger,
      weights: z.strictObject({
        pcr: PositiveInteger,
        maxPain: PositiveInteger,
        buildUp: PositiveInteger,
      }),
      pcrBandsMilli: z.strictObject({
        plus2AtOrAbove: NonnegativeInteger,
        plus1AtOrAbove: NonnegativeInteger,
        minus1AtOrBelow: NonnegativeInteger,
        minus2AtOrBelow: NonnegativeInteger,
      }),
      maxPainBandBps: NonnegativeInteger,
      buildUpBalanceMilli: NonnegativeInteger,
      labelEdgesMilli: z.strictObject({
        bullish: NonnegativeInteger,
        strong: NonnegativeInteger,
        weak: z.number().int(),
        bearish: z.number().int(),
      }),
    }),
    atm: z.strictObject({ tieRule: z.literal('LOWER') }),
  })
  .superRefine((config, context) => {
    const bands = config.stance.pcrBandsMilli;
    if (!(
      bands.plus2AtOrAbove > bands.plus1AtOrAbove &&
      bands.plus1AtOrAbove > bands.minus1AtOrBelow &&
      bands.minus1AtOrBelow > bands.minus2AtOrBelow
    )) {
      context.addIssue({
        code: 'custom',
        message: 'PCR stance bands must be strictly ordered.',
        path: ['stance', 'pcrBandsMilli'],
      });
    }
    const labels = config.stance.labelEdgesMilli;
    if (!(
      labels.bullish > labels.strong &&
      labels.strong > labels.weak &&
      labels.weak > labels.bearish
    )) {
      context.addIssue({
        code: 'custom',
        message: 'Stance label edges must be strictly ordered.',
        path: ['stance', 'labelEdgesMilli'],
      });
    }
  });

export type OptionSide = z.infer<typeof OptionSideSchema>;
export type ChainRow = z.infer<typeof ChainRowSchema>;
export type ChainSnapshot = z.infer<typeof ChainSnapshotSchema>;
export type PcrScope = z.infer<typeof PcrScopeSchema>;
export type PcrMetric = z.infer<typeof PcrMetricSchema>;
export type PrevOiSource = z.infer<typeof PrevOiSourceSchema>;
export type AnalyticsConfig = z.infer<typeof AnalyticsConfigSchema>;
