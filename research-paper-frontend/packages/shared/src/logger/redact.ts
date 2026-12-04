// Secret redaction for logs (CLAUDE.md F7, OPS-01). Pure function, no DOM, no chrome.*.
//
// Two layers:
// 1. Keys: any object key whose name contains a sensitive word is replaced, at any depth.
//    Matching is case-insensitive and ignores '-', '_' and other separators, so
//    `apiKey`, `api_key`, `API-KEY` and `x-api-key` all match "apikey".
// 2. Values: strings are scanned for credential shapes that can hide in free text
//    (Bearer / Kite "token key:secret" headers, JWTs, ?key= query parameters,
//    Google API keys).

export const REDACTED = '[REDACTED]';

/** Sensitive key fragments, compared after lower-casing and removing non-alphanumerics. */
export const SENSITIVE_KEY_PARTS: readonly string[] = [
  'password',
  'passphrase',
  'token', // access_token, refreshToken, request_token, ...
  'secret', // api_secret, clientSecret, ...
  'apikey',
  'authorization',
  'cookie',
  'credential',
  'checksum', // Kite checksum is derived from api_secret
  'keyb64', // raw vault key bytes (DATA_DESIGN 4.1)
  'privatekey',
];

const MAX_DEPTH = 8;
const MAX_STRING = 2000;

export function isSensitiveKey(key: string): boolean {
  const normalised = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SENSITIVE_KEY_PARTS.some((part) => normalised.includes(part));
}

const VALUE_PATTERNS: readonly [RegExp, string][] = [
  // Our backend's opaque refresh tokens (Step 3.9): rt_ + 43 base64url characters
  [/\brt_[A-Za-z0-9_-]{43}\b/g, REDACTED],
  // Authorization: Bearer <jwt or opaque token>
  [/\bBearer\s+[^\s"',;]+/gi, `Bearer ${REDACTED}`],
  // Authorization: Basic <base64 user:password>
  [/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, `Basic ${REDACTED}`],
  // Kite header format: "token api_key:access_token"
  [/\btoken\s+[^\s:"',;]+:[^\s"',;]+/gi, `token ${REDACTED}`],
  // JSON Web Tokens
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, REDACTED],
  // key=value, key: value, "key":"value", 'key': 'value' - the key may carry any prefix
  // (newPassword, client_secret, request_token, x-api-key, enctoken, ...). Covers query strings
  // and JSON text. Step 2.7 review: JSON quotes and prefixed names were missed before.
  [
    /\b([A-Za-z0-9_-]*(?:password|passphrase|secret|api[_-]?key|token|checksum|totp|recovery[_-]?code)[A-Za-z0-9_-]*["']?\s*[:=]\s*["']?)[^\s,;"'&}]+/gi,
    `$1${REDACTED}`,
  ],
  // Query parameters whose name has no key word (Gemini ?key=, OAuth ?code=)
  [/([?&](?:key|code)=)[^&\s#"']+/gi, `$1${REDACTED}`],
  // Google API keys (Gemini)
  [/\bAIza[0-9A-Za-z_-]{30,}/g, REDACTED],
];

export function redactString(value: string): string {
  let out = value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}...[truncated]` : value;
  for (const [pattern, replacement] of VALUE_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

/**
 * Returns a redacted, JSON-safe copy of `value`. Never mutates the input. Handles nested
 * objects/arrays, Errors (incl. `cause` chains), Maps/Sets, typed arrays, cycles and depth.
 */
export function redact(value: unknown): unknown {
  return walk(value, 0, new WeakSet());
}

function walk(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  switch (typeof value) {
    case 'string':
      return redactString(value);
    case 'number':
    case 'boolean':
    case 'undefined':
      return value;
    case 'bigint':
      return value.toString();
    case 'symbol':
      return value.toString();
    case 'function':
      return '[Function]';
    default:
      break;
  }
  if (value === null) return null;
  const obj = value as object;
  if (seen.has(obj)) return '[Circular]';
  if (depth >= MAX_DEPTH) return '[MaxDepth]';
  seen.add(obj);
  try {
    if (obj instanceof Date)
      return Number.isNaN(obj.getTime()) ? 'Invalid Date' : obj.toISOString();
    if (ArrayBuffer.isView(obj) || obj instanceof ArrayBuffer) {
      return `[${obj.constructor.name}(${String(obj.byteLength)} bytes)]`;
    }
    if (obj instanceof Error) return walkError(obj, depth, seen);
    if (Array.isArray(obj)) return obj.map((item) => walk(item, depth + 1, seen));
    if (obj instanceof Map) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of obj) {
        const key = String(k);
        out[key] = isSensitiveKey(key) ? REDACTED : walk(v, depth + 1, seen);
      }
      return out;
    }
    if (obj instanceof Set) return [...obj].map((item) => walk(item, depth + 1, seen));
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(obj)) {
      out[key] = isSensitiveKey(key) ? REDACTED : walk(v, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(obj);
  }
}

function walkError(error: Error, depth: number, seen: WeakSet<object>): Record<string, unknown> {
  const out: Record<string, unknown> = { name: error.name, message: redactString(error.message) };
  // Own enumerable fields (e.g. AppError.code, safeDetails) with key redaction.
  for (const [key, v] of Object.entries(error)) {
    if (key === 'name' || key === 'message' || key === 'stack') continue;
    out[key] = isSensitiveKey(key) ? REDACTED : walk(v, depth + 1, seen);
  }
  if (error.cause !== undefined) out['cause'] = walk(error.cause, depth + 1, seen);
  return out;
}
