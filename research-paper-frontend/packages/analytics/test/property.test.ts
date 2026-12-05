// Regression suite: full/nightly. This fast-check property suite is excluded from fast CI.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { calculateMarketStance, type MarketStanceInput } from '../src/marketStance';
import { calculateMaxPain } from '../src/maxPain';
import { calculatePcr } from '../src/pcr';
import type { ChainSnapshot, OptionSide } from '../src/schema';

function side(oi: number): OptionSide {
  return {
    oi,
    volume: oi,
    ltp: null,
    prevClose: null,
    prevOi: null,
    prevOiSource: 'UNAVAILABLE',
    lotSize: 1,
  };
}

describe('analytics fast properties', () => {
  it('PCR is null or finite and non-negative', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ ce: fc.nat(), pe: fc.nat() }), { minLength: 1, maxLength: 30 }),
        (values) => {
          const snapshot: ChainSnapshot = {
            underlying: 'TEST',
            expiry: '2026-12-31',
            asOf: '2026-12-04T12:00:00.000Z',
            spot: 100,
            oiUnit: 'UNITS',
            rows: values.map(({ ce, pe }, index) => ({
              strike: 100 + index,
              ce: side(ce),
              pe: side(pe),
            })),
          };
          const result = calculatePcr(snapshot, 'OI');
          expect(
            result.value === null || (Number.isFinite(result.value) && result.value >= 0),
          ).toBe(true);
        },
      ),
    );
  });

  it('max pain value is in the listed strike set and payouts are non-negative', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 100, max: 10_000 }), {
          minLength: 1,
          maxLength: 20,
          selector: (strike) => strike,
        }),
        fc.array(fc.nat({ max: 1_000_000 }), { minLength: 1, maxLength: 20 }),
        (strikes, oiValues) => {
          const sortedStrikes = [...strikes].sort((left, right) => left - right);
          const snapshot: ChainSnapshot = {
            underlying: 'TEST',
            expiry: '2026-12-31',
            asOf: '2026-12-04T12:00:00.000Z',
            spot: sortedStrikes[0] ?? null,
            oiUnit: 'UNITS',
            rows: sortedStrikes.map((strike, index) => ({
              strike,
              ce: side(oiValues[index] ?? 0),
              pe: side(oiValues[oiValues.length - 1 - index] ?? 0),
            })),
          };
          const result = calculateMaxPain(snapshot);
          expect(result.value === null || sortedStrikes.includes(result.value)).toBe(true);
          for (const payout of result.payouts) expect(BigInt(payout.payoutPaise) >= 0n).toBe(true);
        },
      ),
    );
  });

  it('stance is a pure function of its inputs', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 100, max: 20_000 }),
        fc.integer({ min: 100, max: 20_000 }),
        (putOi, callOi, spot, maxPain) => {
          const input: MarketStanceInput = {
            pcr: {
              scope: 'FULL_EXPIRY',
              putOi: putOi.toString(),
              callOi: callOi.toString(),
              ratio: putOi / callOi,
            },
            spot,
            maxPain,
            buildUp: {
              scope: 'FULL_EXPIRY',
              ce: {
                longBuildUp: 2,
                shortBuildUp: 1,
                shortCovering: 1,
                longUnwinding: 0,
                neutral: 1,
                unavailable: 0,
              },
              pe: {
                longBuildUp: 1,
                shortBuildUp: 2,
                shortCovering: 0,
                longUnwinding: 1,
                neutral: 1,
                unavailable: 0,
              },
              missing: false,
              partial: false,
            },
          };
          const first = calculateMarketStance(input);
          const second = calculateMarketStance(input);
          expect(second).toEqual(first);
        },
      ),
    );
  });
});
