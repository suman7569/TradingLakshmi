// Secret scanner for storage dumps (Step 4.5 security test). Test-only. Used by the unit-level
// whole-flow scan and by the real-Chrome e2e scan. A finding = a secret, in any common encoding,
// or ANY 8-character window of it, appears in the dump.
export const __TEST_ONLY__ = 'OCL_TEST_ONLY_7f3c';

const WINDOW = 8;

function encodings(value: string): string[] {
  const bytes = new TextEncoder().encode(value);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const b64 = btoa(String.fromCharCode(...bytes)).replace(/=+$/, '');
  const b64url = b64.replace(/\+/g, '-').replace(/\//g, '_');
  return [
    value,
    value.toLowerCase(),
    value.toUpperCase(),
    hex,
    hex.toUpperCase(),
    b64,
    b64url,
    encodeURIComponent(value),
    JSON.stringify(value).slice(1, -1),
  ];
}

function windows(value: string): string[] {
  if (value.length <= WINDOW) return [value];
  const out: string[] = [];
  for (let i = 0; i + WINDOW <= value.length; i++) out.push(value.slice(i, i + WINDOW));
  return out;
}

export interface SecretFinding {
  secret: string;
  form: string;
  where: string;
}

/** Scans each named dump for every secret. Secret names (not values) appear in findings. */
export function scanForSecrets(
  dumps: Record<string, string>,
  secrets: Record<string, string>,
): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const [name, value] of Object.entries(secrets)) {
    const needles = new Set([...encodings(value), ...windows(value)]);
    for (const [where, text] of Object.entries(dumps)) {
      for (const n of needles) {
        if (n.length > 0 && text.includes(n)) {
          findings.push({
            secret: name,
            form: n === value ? 'plain' : n.length === WINDOW ? '8-char window' : 'encoded',
            where,
          });
          break;
        }
      }
    }
  }
  return findings;
}
