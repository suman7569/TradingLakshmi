import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { classifyBuildUp } from '../src/buildUp';
import { ANALYTICS_CONFIG } from '../src/config';
import fixture from './fixtures/buildUp.json';
import { OptionSideSchema, PrevOiSourceSchema, type OptionSide } from '../src/schema';

const fixtures = z
  .array(
    z.strictObject({
      case: z.string(),
      prevClose: z.number().int().nullable(),
      ltp: z.number().int().nullable(),
      prevOi: z.number().int().nullable(),
      oi: z.number().int().nullable(),
      prevOiSource: PrevOiSourceSchema.optional(),
      classification: z.enum([
        'LONG_BUILD_UP',
        'SHORT_BUILD_UP',
        'SHORT_COVERING',
        'LONG_UNWINDING',
        'NEUTRAL',
        'UNAVAILABLE',
      ]),
    }),
  )
  .parse(fixture);

function sideFor(row: (typeof fixtures)[number]): OptionSide {
  return OptionSideSchema.parse({
    oi: row.oi,
    volume: 0,
    ltp: row.ltp,
    prevClose: row.prevClose,
    prevOi: row.prevOi,
    prevOiSource: row.prevOiSource ?? (row.prevOi === null ? 'UNAVAILABLE' : 'OWN_CLOSE_SNAPSHOT'),
    lotSize: 1,
  });
}

describe('OI build-up fixtures from ANALYTICS_DESIGN', () => {
  it('matches all four quadrants, threshold cases, zero baseline, and unavailable inputs', () => {
    expect(
      fixtures.map((row) => ({
        case: row.case,
        ...classifyBuildUp(sideFor(row)),
      })),
    ).toEqual(
      fixtures.map((row) => ({
        case: row.case,
        classification: row.classification,
        missing: row.classification === 'UNAVAILABLE',
      })),
    );
  });

  it('passes at exact price and OI thresholds, and becomes neutral above either threshold', () => {
    const boundaryFixture = fixtures.find((row) => row.case === 'g');
    if (boundaryFixture === undefined) throw new Error('Build-up fixture g is missing.');
    const boundary = sideFor(boundaryFixture);

    expect(classifyBuildUp(boundary).classification).toBe('LONG_BUILD_UP');
    expect(
      classifyBuildUp(boundary, {
        ...ANALYTICS_CONFIG,
        buildUp: { ...ANALYTICS_CONFIG.buildUp, minPriceMoveBps: 101 },
      }).classification,
    ).toBe('NEUTRAL');
    expect(
      classifyBuildUp(boundary, {
        ...ANALYTICS_CONFIG,
        buildUp: { ...ANALYTICS_CONFIG.buildUp, minOiMoveBps: 201 },
      }).classification,
    ).toBe('NEUTRAL');
  });

  it('returns UNAVAILABLE rather than NEUTRAL for absent contract data', () => {
    expect(classifyBuildUp(null)).toEqual({ classification: 'UNAVAILABLE', missing: true });
    expect(
      classifyBuildUp(
        OptionSideSchema.parse({
          oi: 1100,
          volume: 0,
          ltp: null,
          prevClose: 10000,
          prevOi: 1000,
          prevOiSource: 'OWN_CLOSE_SNAPSHOT',
          lotSize: 1,
        }),
      ),
    ).toEqual({ classification: 'UNAVAILABLE', missing: true });
    expect(
      classifyBuildUp(
        OptionSideSchema.parse({
          oi: 1100,
          volume: 0,
          ltp: 10500,
          prevClose: 0,
          prevOi: 1000,
          prevOiSource: 'OWN_CLOSE_SNAPSHOT',
          lotSize: 1,
        }),
      ),
    ).toEqual({ classification: 'UNAVAILABLE', missing: true });
  });
});
