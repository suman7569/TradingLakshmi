// Kite error -> AppError mapping (Step 4.4; KITE_INTEGRATION_DESIGN 5.4 table, implemented in the
// row order below - first match wins). Inputs are only HTTP status, Kite's `error_type` and the
// request kind; Kite's message text is never shown to the user.
import type { AppErrorCode } from '@ocl/shared';

export interface KiteFailure {
  method: 'GET' | 'POST' | 'DELETE';
  /** Path without query (e.g. '/quote'). */
  route: string;
  /** HTTP status; 0 for transport failures. */
  status: number;
  /** Kite `error_type` when the body was a Kite error envelope. */
  errorType: string | undefined;
}

const ORDER_EXCEPTIONS = new Set(['OrderException', 'MarginException', 'HoldingException']);

/** One row per design 5.4 entry, in priority order (documented for the test and the ADR). */
export const ERROR_MAP_ROWS: readonly { when: string; code: AppErrorCode }[] = [
  { when: 'login exchange + TokenException/InputException', code: 'KITE_TOKEN_REJECTED' },
  { when: 'TokenException (any status; EF-A documents 403)', code: 'KITE_SESSION_EXPIRED' },
  {
    when: 'Order/Margin/HoldingException (must never happen, A3)',
    code: 'KITE_UNEXPECTED_ORDER_ERROR',
  },
  { when: '429', code: 'KITE_RATE_LIMITED' },
  { when: '404 / 405 / 410', code: 'KITE_ENDPOINT_CHANGED' },
  { when: 'UserException', code: 'KITE_ACCOUNT_PROBLEM' },
  { when: 'other 403 (plan / permission)', code: 'KITE_PERMISSION_DENIED' },
  { when: 'InputException', code: 'KITE_BAD_REQUEST' },
  { when: 'NetworkException / 502 / 503', code: 'KITE_UPSTREAM_UNAVAILABLE' },
  { when: 'DataException / 504', code: 'KITE_DATA_ERROR' },
  { when: '500', code: 'KITE_SERVER_ERROR' },
  { when: 'GeneralException / anything else', code: 'KITE_UNKNOWN_ERROR' },
];

export function mapKiteError(f: KiteFailure): AppErrorCode {
  const t = f.errorType;
  const s = f.status;
  if (f.method === 'POST' && f.route === '/session/token') {
    if (t === 'TokenException' || t === 'InputException') return 'KITE_TOKEN_REJECTED';
  }
  // Review K-7: EF-A documents 403; any other status with TokenException still means the token is
  // not accepted - stop using it (EXPIRED -> one-click reconnect) instead of ERROR + retries.
  if (t === 'TokenException') return 'KITE_SESSION_EXPIRED';
  if (t !== undefined && ORDER_EXCEPTIONS.has(t)) return 'KITE_UNEXPECTED_ORDER_ERROR';
  if (s === 429) return 'KITE_RATE_LIMITED';
  if (s === 404 || s === 405 || s === 410) return 'KITE_ENDPOINT_CHANGED';
  if (t === 'UserException') return 'KITE_ACCOUNT_PROBLEM';
  if (s === 403) return 'KITE_PERMISSION_DENIED';
  if (t === 'InputException') return 'KITE_BAD_REQUEST';
  if (t === 'NetworkException' || s === 502 || s === 503) return 'KITE_UPSTREAM_UNAVAILABLE';
  if (t === 'DataException' || s === 504) return 'KITE_DATA_ERROR';
  if (s === 500) return 'KITE_SERVER_ERROR';
  return 'KITE_UNKNOWN_ERROR';
}

/**
 * Errors that mean "Kite answered, and something is wrong" (connection state -> ERROR, Step 4.3).
 * Transient ones (network, timeout, rate limit, busy, upstream down, cancelled) keep the state.
 */
const SERVICE_FAULTS: ReadonlySet<AppErrorCode> = new Set<AppErrorCode>([
  'KITE_UNEXPECTED',
  'KITE_RESPONSE_INVALID',
  'KITE_UNKNOWN_ERROR',
  'KITE_SERVER_ERROR',
  'KITE_ENDPOINT_CHANGED',
  'KITE_PERMISSION_DENIED',
  'KITE_ACCOUNT_PROBLEM',
  'KITE_BAD_REQUEST',
  'KITE_UNEXPECTED_ORDER_ERROR',
]);

export function isKiteServiceFault(code: AppErrorCode): boolean {
  return SERVICE_FAULTS.has(code);
}
