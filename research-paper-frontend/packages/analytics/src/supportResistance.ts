import { z } from 'zod';
import { calculateOiChange } from './oiChange';
import { rowsForScope } from './window';
import {
  PcrScopeSchema,
  type AnalyticsConfig,
  type ChainSnapshot,
  type OptionSide,
} from './schema';
import { ANALYTICS_CONFIG } from './config';

const LevelSchema = z.strictObject({
  strike: z.number().int().positive(),
  oi: z.number().int().positive(),
  oiChangeSinceBaseline: z.number().int().nullable(),
});

export const SupportResistanceResultSchema = z.strictObject({
  scope: PcrScopeSchema,
  support: z.array(LevelSchema),
  resistance: z.array(LevelSchema),
  missing: z.boolean(),
  partial: z.boolean(),
});
export type SupportResistanceResult = z.infer<typeof SupportResistanceResultSchema>;

interface Candidate {
  strike: number;
  oi: number;
  prevOi: OptionSide['prevOi'];
  prevOiSource: OptionSide['prevOiSource'];
}

function compareCandidates(left: Candidate, right: Candidate, spot: number | null): number {
  if (left.oi !== right.oi) return left.oi > right.oi ? -1 : 1;
  if (spot !== null) {
    const leftDifference = BigInt(left.strike) - BigInt(spot);
    const rightDifference = BigInt(right.strike) - BigInt(spot);
    const leftDistance = leftDifference < 0n ? -leftDifference : leftDifference;
    const rightDistance = rightDifference < 0n ? -rightDifference : rightDifference;
    if (leftDistance !== rightDistance) return leftDistance < rightDistance ? -1 : 1;
  }
  return left.strike < right.strike ? -1 : left.strike > right.strike ? 1 : 0;
}

function selectLevels(
  candidates: Candidate[],
  spot: number | null,
  limit: number,
): SupportResistanceResult['support'] {
  return candidates
    .sort((left, right) => compareCandidates(left, right, spot))
    .slice(0, limit)
    .map(({ strike, oi, prevOi, prevOiSource }) => ({
      strike,
      oi,
      oiChangeSinceBaseline: calculateOiChange({ oi, prevOi, prevOiSource }).change,
    }));
}

export function calculateSupportResistance(
  snapshot: ChainSnapshot,
  config: AnalyticsConfig = ANALYTICS_CONFIG,
): SupportResistanceResult {
  const rows = rowsForScope(snapshot, config.supportResistance.scope, config.window.windowStrikes);
  const supportCandidates: Candidate[] = [];
  const resistanceCandidates: Candidate[] = [];
  let hasUnavailableOi = false;

  for (const row of rows) {
    for (const side of [row.ce, row.pe]) {
      if (side === null) {
        hasUnavailableOi = true;
        continue;
      }
      if (side.oi === null) hasUnavailableOi = true;
    }

    if (
      row.pe !== null &&
      row.pe.oi !== null &&
      row.pe.oi > 0 &&
      (!config.supportResistance.sideOfSpotFilter ||
        snapshot.spot === null ||
        row.strike <= snapshot.spot)
    )
      supportCandidates.push({
        strike: row.strike,
        oi: row.pe.oi,
        prevOi: row.pe.prevOi,
        prevOiSource: row.pe.prevOiSource,
      });

    if (
      row.ce !== null &&
      row.ce.oi !== null &&
      row.ce.oi > 0 &&
      (!config.supportResistance.sideOfSpotFilter ||
        snapshot.spot === null ||
        row.strike >= snapshot.spot)
    )
      resistanceCandidates.push({
        strike: row.strike,
        oi: row.ce.oi,
        prevOi: row.ce.prevOi,
        prevOiSource: row.ce.prevOiSource,
      });
  }

  const support = selectLevels(supportCandidates, snapshot.spot, config.supportResistance.levels);
  const resistance = selectLevels(
    resistanceCandidates,
    snapshot.spot,
    config.supportResistance.levels,
  );
  const missing = support.length === 0 && resistance.length === 0;
  const oneSideEmpty = (support.length === 0) !== (resistance.length === 0);

  return {
    scope: config.supportResistance.scope,
    support,
    resistance,
    missing,
    partial: hasUnavailableOi || oneSideEmpty,
  };
}
