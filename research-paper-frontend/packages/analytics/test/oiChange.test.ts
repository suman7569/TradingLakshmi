import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { calculateOiChange } from '../src/oiChange';
import { PrevOiSourceSchema } from '../src/schema';
import fixture from './fixtures/oiChange.json';

const fixtures = z
  .array(
    z.strictObject({
      oi: z.number().int().nullable(),
      prevOi: z.number().int().nullable(),
      prevOiSource: PrevOiSourceSchema,
      expectedChange: z.number().int().nullable(),
      expectedChangePct: z.number().nullable(),
    }),
  )
  .parse(fixture);

describe('OI change fixtures from ANALYTICS_DESIGN', () => {
  it('matches the previous-close examples, including zero and unavailable baselines', () => {
    const results = fixtures.map((row) =>
      calculateOiChange({
        oi: row.oi,
        prevOi: row.prevOi,
        prevOiSource: row.prevOiSource,
      }),
    );

    expect(results).toEqual(
      fixtures.map(({ expectedChange, expectedChangePct, prevOiSource }) => ({
        change: expectedChange,
        changePct: expectedChangePct,
        prevOiSource,
        missing: expectedChange === null,
      })),
    );
  });

  it('does not replace a missing or explicitly unavailable baseline with zero', () => {
    expect(calculateOiChange({ oi: 125, prevOi: null, prevOiSource: 'UNAVAILABLE' })).toMatchObject(
      { change: null, changePct: null, missing: true },
    );
    expect(calculateOiChange({ oi: 125, prevOi: 100, prevOiSource: 'UNAVAILABLE' })).toMatchObject({
      change: null,
      changePct: null,
      prevOiSource: 'UNAVAILABLE',
      missing: true,
    });
  });

  it('returns a missing change when current OI is unavailable', () => {
    expect(
      calculateOiChange({
        oi: null,
        prevOi: 100,
        prevOiSource: 'OWN_CLOSE_SNAPSHOT',
      }),
    ).toEqual({
      change: null,
      changePct: null,
      prevOiSource: 'OWN_CLOSE_SNAPSHOT',
      missing: true,
    });
  });
});
