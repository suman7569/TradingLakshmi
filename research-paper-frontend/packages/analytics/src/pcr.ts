import { z } from 'zod';
import { ANALYTICS_CONFIG } from './config';
import {
  PcrMetricSchema,
  PcrScopeSchema,
  type AnalyticsConfig,
  type ChainRow,
  type ChainSnapshot,
  type PcrMetric,
  type PcrScope,
} from './schema';
import { rowsForScope } from './window';

export const PcrResultSchema = z.strictObject({
  metric: PcrMetricSchema,
  scope: PcrScopeSchema,
  value: z.number().nonnegative().nullable(),
  displayValue: z.string().nullable(),
  reason: z.enum(['NO_DATA', 'ZERO_CALL_SIDE']).nullable(),
  missing: z.boolean(),
  partial: z.boolean(),
  excludedRows: z.number().int().nonnegative(),
});
export type PcrResult = z.infer<typeof PcrResultSchema>;

function displayRatio(numerator: bigint, denominator: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const scaledNumerator = numerator * scale;
  const quotient = scaledNumerator / denominator;
  const remainder = scaledNumerator % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  const whole = (rounded / scale).toString();
  if (decimals === 0) return whole;
  return `${whole}.${(rounded % scale).toString().padStart(decimals, '0')}`;
}

export function calculatePcr(
  snapshot: ChainSnapshot,
  metric: PcrMetric,
  config: AnalyticsConfig = ANALYTICS_CONFIG,
  scope: PcrScope = config.pcr.defaultScope,
): PcrResult {
  const rows = rowsForScope(snapshot, scope, config.window.windowStrikes);
  const sums = sumPcrRows(rows, metric);
  const { callSum, putSum, excludedRows, includedRows } = sums;

  const partial = excludedRows > 0;
  const resultBase = { metric, scope, partial, excludedRows };
  if (includedRows === 0)
    return {
      ...resultBase,
      value: null,
      displayValue: null,
      reason: 'NO_DATA',
      missing: true,
    };
  if (callSum === 0n)
    return {
      ...resultBase,
      value: null,
      displayValue: null,
      reason: 'ZERO_CALL_SIDE',
      missing: true,
    };

  return {
    ...resultBase,
    value: Number(putSum) / Number(callSum),
    displayValue: displayRatio(putSum, callSum, config.pcr.displayDecimals),
    reason: null,
    missing: false,
  };
}

export interface PcrSums {
  callSum: bigint;
  putSum: bigint;
  includedRows: number;
  excludedRows: number;
}

export function sumPcrInputs(
  snapshot: ChainSnapshot,
  metric: PcrMetric,
  config: AnalyticsConfig,
  scope: PcrScope,
): PcrSums {
  const rows = rowsForScope(snapshot, scope, config.window.windowStrikes);
  return sumPcrRows(rows, metric);
}

function sumPcrRows(rows: readonly ChainRow[], metric: PcrMetric): PcrSums {
  let putSum = 0n;
  let callSum = 0n;
  let excludedRows = 0;
  let includedRows = 0;

  for (const row of rows) {
    const callValue = metric === 'OI' ? row.ce?.oi : row.ce?.volume;
    const putValue = metric === 'OI' ? row.pe?.oi : row.pe?.volume;
    if (
      callValue === null ||
      callValue === undefined ||
      putValue === null ||
      putValue === undefined
    ) {
      excludedRows++;
      continue;
    }
    callSum += BigInt(callValue);
    putSum += BigInt(putValue);
    includedRows++;
  }

  return {
    callSum,
    putSum,
    includedRows,
    excludedRows,
  };
}
