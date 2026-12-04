// Advisory passphrase strength (KITE_INTEGRATION_DESIGN 2.2: min length from config, no composition
// rules, advisory meter). A simple local estimate - it never blocks a passphrase that meets the
// minimum length, and nothing is sent anywhere.

export interface Strength {
  /** 0 (very weak) .. 4 (very strong). */
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Very weak' | 'Weak' | 'Fair' | 'Strong' | 'Very strong';
  hint: string;
}

const LABELS: Strength['label'][] = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'];
const COMMON =
  /password|passphrase|qwerty|letmein|welcome|admin|iloveyou|123456|abcdef|zerodha|kite/i;

/** Rough entropy estimate in bits (character pool x length), with penalties for patterns. */
export function estimateBits(passphrase: string): number {
  const chars = Array.from(passphrase);
  if (chars.length === 0) return 0;
  let pool = 0;
  if (/[a-z]/.test(passphrase)) pool += 26;
  if (/[A-Z]/.test(passphrase)) pool += 26;
  if (/[0-9]/.test(passphrase)) pool += 10;
  if (/[^A-Za-z0-9]/.test(passphrase)) pool += 33;
  const unique = new Set(chars).size;
  // Repeated characters ("aaaaaaaaaaaa") add little: count unique characters more than repeats.
  const effectiveLength = Math.min(chars.length, unique * 2);
  let bits = effectiveLength * Math.log2(Math.max(pool, 2));
  if (COMMON.test(passphrase)) bits -= 20;
  if (/(.)\1{3,}/.test(passphrase)) bits -= 10;
  if (/0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef/i.test(passphrase)) bits -= 10;
  return Math.max(0, bits);
}

export function passphraseStrength(passphrase: string, minLength: number): Strength {
  const length = Array.from(passphrase).length;
  const bits = estimateBits(passphrase);
  let score: Strength['score'] = bits < 28 ? 0 : bits < 45 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  if (length < minLength) score = Math.min(score, 1) as Strength['score'];
  const hint =
    length < minLength
      ? `Use at least ${String(minLength)} characters.`
      : score < 3
        ? 'Longer is better: a few unrelated words make a strong passphrase.'
        : 'Good. Store it somewhere safe - it cannot be recovered.';
  return { score, label: LABELS[score] ?? 'Very weak', hint };
}
