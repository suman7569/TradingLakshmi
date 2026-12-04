import { z } from 'zod';
import { ANALYTICS_CONFIG } from './config';
import { calculateOiChange } from './oiChange';
import type { AnalyticsConfig, OptionSide } from './schema';

export const BuildUpClassificationSchema = z.enum([
  'LONG_BUILD_UP',
  'SHORT_BUILD_UP',
  'SHORT_COVERING',
  'LONG_UNWINDING',
  'NEUTRAL',
  'UNAVAILABLE',
]);

export const BuildUpResultSchema = z.strictObject({
  classification: BuildUpClassificationSchema,
  missing: z.boolean(),
});
export type BuildUpResult = z.infer<typeof BuildUpResultSchema>;

function absolute(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function unavailable(): BuildUpResult {
  return { classification: 'UNAVAILABLE', missing: true };
}

export function classifyBuildUp(
  side: OptionSide | null,
  config: AnalyticsConfig = ANALYTICS_CONFIG,
): BuildUpResult {
  if (side === null) return unavailable();

  if (
    side.ltp === null ||
    side.prevClose === null ||
    side.prevClose === 0 ||
    side.oi === null ||
    side.prevOi === null ||
    side.prevOiSource === 'UNAVAILABLE'
  )
    return unavailable();

  const oiChange = calculateOiChange(side);
  if (oiChange.change === null) return unavailable();

  const priceChange = BigInt(side.ltp) - BigInt(side.prevClose);
  const openInterestChange = BigInt(side.oi) - BigInt(side.prevOi);
  const pricePasses =
    absolute(priceChange) * 10_000n >=
    BigInt(config.buildUp.minPriceMoveBps) * BigInt(side.prevClose);
  const oiPasses =
    side.prevOi === 0
      ? side.oi > 0
      : absolute(openInterestChange) * 10_000n >=
        BigInt(config.buildUp.minOiMoveBps) * BigInt(side.prevOi);

  if (!pricePasses || !oiPasses || priceChange === 0n || openInterestChange === 0n)
    return { classification: 'NEUTRAL', missing: false };

  if (priceChange > 0n && openInterestChange > 0n)
    return { classification: 'LONG_BUILD_UP', missing: false };
  if (priceChange < 0n && openInterestChange > 0n)
    return { classification: 'SHORT_BUILD_UP', missing: false };
  if (priceChange > 0n && openInterestChange < 0n)
    return { classification: 'SHORT_COVERING', missing: false };
  return { classification: 'LONG_UNWINDING', missing: false };
}
