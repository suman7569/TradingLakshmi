import { z } from 'zod';
import { ANALYTICS_CONFIG } from './config';
import type { AnalyticsConfig, ChainSnapshot, OptionSide } from './schema';

const PayoutSchema = z.strictObject({
  strike: z.number().int().positive(),
  payoutPaise: z.string().regex(/^(0|[1-9]\d*)$/),
});

export const MaxPainResultSchema = z.strictObject({
  scope: z.literal('FULL_EXPIRY'),
  value: z.number().int().positive().nullable(),
  reason: z.enum(['NO_DATA', 'TOO_MUCH_MISSING', 'NO_OPEN_INTEREST']).nullable(),
  missing: z.boolean(),
  partial: z.boolean(),
  payouts: z.array(PayoutSchema),
});
export type MaxPainResult = z.infer<typeof MaxPainResultSchema>;

interface Payout {
  strike: number;
  amount: bigint;
}

function decimalFraction(value: number): { numerator: bigint; denominator: bigint } {
  const [coefficient, exponentText] = value.toString().toLowerCase().split('e');
  const [whole, fraction = ''] = coefficient?.split('.') ?? ['0'];
  let numerator = BigInt(`${whole}${fraction}`);
  let denominator = 10n ** BigInt(fraction.length);
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  if (exponent >= 0)
    numerator *= 10n ** BigInt(exponent);
  else
    denominator *= 10n ** BigInt(-exponent);
  return { numerator, denominator };
}

function intrinsicPayout(
  candidateStrike: number,
  rowStrike: number,
  side: OptionSide | null,
  option: 'CE' | 'PE',
  oiUnit: ChainSnapshot['oiUnit'],
): bigint {
  if (side === null) return 0n;
  if (side.oi === null) return 0n;
  const difference = option === 'CE' ? candidateStrike - rowStrike : rowStrike - candidateStrike;
  if (difference <= 0) return 0n;
  const multiplier = oiUnit === 'CONTRACTS' ? BigInt(side.lotSize) : 1n;
  return BigInt(side.oi) * multiplier * BigInt(difference);
}

function payoutCurve(snapshot: ChainSnapshot): Payout[] {
  return snapshot.rows.map((candidate) => ({
    strike: candidate.strike,
    amount: snapshot.rows.reduce(
      (total, row) =>
        total +
        intrinsicPayout(candidate.strike, row.strike, row.ce, 'CE', snapshot.oiUnit) +
        intrinsicPayout(candidate.strike, row.strike, row.pe, 'PE', snapshot.oiUnit),
      0n,
    ),
  }));
}

function chooseMaxPain(payouts: readonly Payout[], spot: number | null): number {
  let winner = payouts[0];
  if (winner === undefined)
    throw new RangeError('Cannot choose max pain from an empty payout curve.');
  for (const candidate of payouts.slice(1)) {
    if (candidate.amount < winner.amount) {
      winner = candidate;
      continue;
    }
    if (candidate.amount !== winner.amount) continue;
    if (spot === null) {
      if (candidate.strike < winner.strike) winner = candidate;
      continue;
    }
    const candidateDifference = BigInt(candidate.strike) - BigInt(spot);
    const winnerDifference = BigInt(winner.strike) - BigInt(spot);
    const candidateDistance = candidateDifference < 0n ? -candidateDifference : candidateDifference;
    const winnerDistance = winnerDifference < 0n ? -winnerDifference : winnerDifference;
    if (
      candidateDistance < winnerDistance ||
      (candidateDistance === winnerDistance && candidate.strike < winner.strike)
    )
      winner = candidate;
  }
  return winner.strike;
}

function toResultPayouts(payouts: readonly Payout[]): MaxPainResult['payouts'] {
  return payouts.map(({ strike, amount }) => ({
    strike,
    payoutPaise: amount.toString(),
  }));
}

export function calculateMaxPain(
  snapshot: ChainSnapshot,
  config: AnalyticsConfig = ANALYTICS_CONFIG,
): MaxPainResult {
  const rows = snapshot.rows;
  if (rows.length === 0)
    return {
      scope: 'FULL_EXPIRY',
      value: null,
      reason: 'NO_DATA',
      missing: true,
      partial: false,
      payouts: [],
    };

  let missingCells = 0;
  let openInterest = 0n;
  for (const row of rows) {
    for (const side of [row.ce, row.pe]) {
      if (side === null) {
        missingCells++;
      } else if (side.oi === null) {
        missingCells++;
      } else {
        openInterest += BigInt(side.oi);
      }
    }
  }

  const partial = missingCells > 0;
  const threshold = decimalFraction(config.maxPain.maxNullShare);
  if (
    BigInt(missingCells) * threshold.denominator >
    threshold.numerator * BigInt(rows.length * 2)
  )
    return {
      scope: 'FULL_EXPIRY',
      value: null,
      reason: 'TOO_MUCH_MISSING',
      missing: true,
      partial: true,
      payouts: [],
    };

  const payouts = payoutCurve(snapshot);
  if (openInterest === 0n)
    return {
      scope: 'FULL_EXPIRY',
      value: null,
      reason: 'NO_OPEN_INTEREST',
      missing: true,
      partial,
      payouts: toResultPayouts(payouts),
    };

  return {
    scope: 'FULL_EXPIRY',
    value: chooseMaxPain(payouts, snapshot.spot),
    reason: null,
    missing: false,
    partial,
    payouts: toResultPayouts(payouts),
  };
}
