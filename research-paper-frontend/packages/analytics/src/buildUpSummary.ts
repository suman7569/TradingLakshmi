import { z } from 'zod';
import { ANALYTICS_CONFIG } from './config';
import { classifyBuildUp } from './buildUp';
import { rowsForScope } from './window';
import {
  PcrScopeSchema,
  type AnalyticsConfig,
  type ChainSnapshot,
  type OptionSide,
} from './schema';

const Count = z.number().int().nonnegative();

export const BuildUpSideCountsSchema = z.strictObject({
  longBuildUp: Count,
  shortBuildUp: Count,
  shortCovering: Count,
  longUnwinding: Count,
  neutral: Count,
  unavailable: Count,
});
export type BuildUpSideCounts = z.infer<typeof BuildUpSideCountsSchema>;

export const BuildUpSummarySchema = z.strictObject({
  scope: PcrScopeSchema,
  ce: BuildUpSideCountsSchema,
  pe: BuildUpSideCountsSchema,
  missing: z.boolean(),
  partial: z.boolean(),
});
export type BuildUpSummary = z.infer<typeof BuildUpSummarySchema>;

function emptyCounts(): BuildUpSideCounts {
  return {
    longBuildUp: 0,
    shortBuildUp: 0,
    shortCovering: 0,
    longUnwinding: 0,
    neutral: 0,
    unavailable: 0,
  };
}

function increment(
  counts: BuildUpSideCounts,
  side: OptionSide | null,
  config: AnalyticsConfig,
): void {
  const { classification } = classifyBuildUp(side, config);
  switch (classification) {
    case 'LONG_BUILD_UP':
      counts.longBuildUp++;
      break;
    case 'SHORT_BUILD_UP':
      counts.shortBuildUp++;
      break;
    case 'SHORT_COVERING':
      counts.shortCovering++;
      break;
    case 'LONG_UNWINDING':
      counts.longUnwinding++;
      break;
    case 'NEUTRAL':
      counts.neutral++;
      break;
    case 'UNAVAILABLE':
      counts.unavailable++;
      break;
  }
}

function availableCount(counts: BuildUpSideCounts): number {
  return (
    counts.longBuildUp +
    counts.shortBuildUp +
    counts.shortCovering +
    counts.longUnwinding +
    counts.neutral
  );
}

export function summarizeBuildUp(
  snapshot: ChainSnapshot,
  config: AnalyticsConfig = ANALYTICS_CONFIG,
  scope: BuildUpSummary['scope'] = config.pcr.defaultScope,
): BuildUpSummary {
  const ce = emptyCounts();
  const pe = emptyCounts();
  const rows = rowsForScope(snapshot, scope, config.window.windowStrikes);

  for (const row of rows) {
    increment(ce, row.ce, config);
    increment(pe, row.pe, config);
  }

  const hasAvailableContracts = availableCount(ce) + availableCount(pe) > 0;
  const hasUnavailableContracts = ce.unavailable + pe.unavailable > 0;
  return {
    scope,
    ce,
    pe,
    missing: !hasAvailableContracts,
    partial: hasUnavailableContracts,
  };
}
