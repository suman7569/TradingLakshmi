import { z } from 'zod';
import { ANALYTICS_CONFIG } from './config';
import { summarizeBuildUp, BuildUpSummarySchema } from './buildUpSummary';
import { calculateMarketStance, MarketStanceResultSchema } from './marketStance';
import { calculateMaxPain, MaxPainResultSchema } from './maxPain';
import { calculatePcr, PcrResultSchema, sumPcrInputs } from './pcr';
import { calculateSupportResistance, SupportResistanceResultSchema } from './supportResistance';
import { type AnalyticsConfig, type ChainSnapshot, PcrScopeSchema } from './schema';

export const AnalyticsSummarySchema = z.strictObject({
  underlying: z.string().min(1),
  expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  asOf: z.iso.datetime(),
  spot: z.number().int().positive().nullable(),
  scope: PcrScopeSchema,
  pcr: PcrResultSchema,
  maxPain: MaxPainResultSchema,
  supportResistance: SupportResistanceResultSchema,
  buildUp: BuildUpSummarySchema,
  stance: MarketStanceResultSchema,
  missing: z.boolean(),
  partial: z.boolean(),
});
export type AnalyticsSummary = z.infer<typeof AnalyticsSummarySchema>;

export function createAnalyticsSummary(
  snapshot: ChainSnapshot,
  config: AnalyticsConfig = ANALYTICS_CONFIG,
): AnalyticsSummary {
  const scope = config.pcr.defaultScope;
  const pcr = calculatePcr(snapshot, 'OI', config, scope);
  const maxPain = calculateMaxPain(snapshot, config);
  const supportResistance = calculateSupportResistance(snapshot, config);
  const buildUp = summarizeBuildUp(snapshot, config, scope);
  const pcrSums = sumPcrInputs(snapshot, 'OI', config, scope);
  const stance = calculateMarketStance(
    {
      pcr: {
        scope,
        putOi: pcrSums.putSum.toString(),
        callOi: pcrSums.callSum.toString(),
        ratio: pcr.value,
      },
      spot: snapshot.spot,
      maxPain: maxPain.value,
      buildUp,
    },
    config,
  );
  const missing = pcr.missing && maxPain.missing && supportResistance.missing && buildUp.missing;
  const partial = pcr.partial || maxPain.partial || supportResistance.partial || buildUp.partial;

  return {
    underlying: snapshot.underlying,
    expiry: snapshot.expiry,
    asOf: snapshot.asOf,
    spot: snapshot.spot,
    scope,
    pcr,
    maxPain,
    supportResistance,
    buildUp,
    stance,
    missing,
    partial,
  };
}
