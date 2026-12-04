import { z } from 'zod';
import { PrevOiSourceSchema, type OptionSide, type PrevOiSource } from './schema';

export const OiChangeResultSchema = z.strictObject({
  change: z.number().int().nullable(),
  changePct: z.number().nullable(),
  prevOiSource: PrevOiSourceSchema,
  missing: z.boolean(),
});
export type OiChangeResult = z.infer<typeof OiChangeResultSchema>;

export function calculateOiChange(
  side: Pick<OptionSide, 'oi' | 'prevOi' | 'prevOiSource'> | null,
): OiChangeResult {
  if (side === null)
    return {
      change: null,
      changePct: null,
      prevOiSource: 'UNAVAILABLE',
      missing: true,
    };

  const prevOiSource: PrevOiSource =
    side.prevOi !== null && side.prevOiSource !== 'UNAVAILABLE' ? side.prevOiSource : 'UNAVAILABLE';
  if (side.oi === null || side.prevOi === null || prevOiSource === 'UNAVAILABLE')
    return {
      change: null,
      changePct: null,
      prevOiSource,
      missing: true,
    };

  const change = side.oi - side.prevOi;
  return {
    change,
    changePct: side.prevOi === 0 ? null : (change / side.prevOi) * 100,
    prevOiSource,
    missing: false,
  };
}
