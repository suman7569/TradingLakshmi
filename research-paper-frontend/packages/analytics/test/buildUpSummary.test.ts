import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { summarizeBuildUp } from '../src/buildUpSummary';
import { ANALYTICS_CONFIG } from '../src/config';
import {
  ChainSnapshotSchema,
  OptionSideSchema,
  PrevOiSourceSchema,
  type OptionSide,
} from '../src/schema';
import d1Fixture from './fixtures/d1.json';
import buildUpFixture from './fixtures/buildUp.json';

const inputs = z
  .array(
    z.strictObject({
      case: z.string(),
      classification: z.enum([
        'LONG_BUILD_UP',
        'SHORT_BUILD_UP',
        'SHORT_COVERING',
        'LONG_UNWINDING',
        'NEUTRAL',
        'UNAVAILABLE',
      ]),
      prevClose: z.number().int().nullable(),
      ltp: z.number().int().nullable(),
      prevOi: z.number().int().nullable(),
      oi: z.number().int().nullable(),
      prevOiSource: PrevOiSourceSchema.optional(),
    }),
  )
  .parse(buildUpFixture);

function optionSide(input: (typeof inputs)[number]): OptionSide {
  return OptionSideSchema.parse({
    oi: input.oi,
    volume: 0,
    ltp: input.ltp,
    prevClose: input.prevClose,
    prevOi: input.prevOi,
    prevOiSource:
      input.prevOiSource ?? (input.prevOi === null ? 'UNAVAILABLE' : 'OWN_CLOSE_SNAPSHOT'),
    lotSize: 1,
  });
}

describe('summarizeBuildUp', () => {
  it('counts all classifications and marks partially unavailable chains', () => {
    const sides = inputs.map(optionSide);
    const snapshot = ChainSnapshotSchema.parse({
      ...d1Fixture,
      rows: sides.map((side, index) => ({
        strike: 10_000 + index * 100,
        ce: side,
        pe: side,
      })),
    });

    expect(summarizeBuildUp(snapshot, ANALYTICS_CONFIG)).toEqual({
      scope: 'FULL_EXPIRY',
      ce: {
        longBuildUp: 3,
        shortBuildUp: 1,
        shortCovering: 1,
        longUnwinding: 1,
        neutral: 2,
        unavailable: 2,
      },
      pe: {
        longBuildUp: 3,
        shortBuildUp: 1,
        shortCovering: 1,
        longUnwinding: 1,
        neutral: 2,
        unavailable: 2,
      },
      missing: false,
      partial: true,
    });
  });

  it('marks an empty chain missing but not partial', () => {
    const snapshot = ChainSnapshotSchema.parse({ ...d1Fixture, rows: [] });

    expect(summarizeBuildUp(snapshot, ANALYTICS_CONFIG)).toMatchObject({
      missing: true,
      partial: false,
    });
  });
});
