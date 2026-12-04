// problem+json (RFC 9457) from the backend -> AppError with a plain user message (API_CONTRACTS 3).
import { AppError, type AppErrorCode, type SafeDetails } from '../errors/appError';
import { Problem } from './schemas';

/** Backend problem slug -> extension error code. Unknown slugs -> API_UNEXPECTED. */
const SLUG_TO_CODE: Readonly<Record<string, AppErrorCode>> = Object.freeze({
  'validation-failed': 'VALIDATION_FAILED',
  'token-invalid': 'LINK_INVALID',
  unauthorized: 'NOT_SIGNED_IN',
  'invalid-credentials': 'INVALID_CREDENTIALS',
  'refresh-token-invalid': 'SESSION_EXPIRED',
  'refresh-token-reused': 'SESSION_EXPIRED',
  'email-not-verified': 'EMAIL_NOT_VERIFIED',
  'account-deletion-pending': 'ACCOUNT_DELETION_PENDING',
  'recent-auth-required': 'RECENT_AUTH_REQUIRED',
  'not-found': 'NOT_FOUND',
  'consent-version-outdated': 'CONSENT_OUTDATED',
  'email-unavailable': 'EMAIL_UNAVAILABLE',
  'deletion-not-pending': 'DELETION_NOT_PENDING',
  'rate-limited': 'RATE_LIMITED',
});

/** Last path segment of the problem `type` URI (`https://host/problems/<slug>`). */
export function problemSlug(type: string): string {
  const i = type.lastIndexOf('/problems/');
  return i >= 0 ? type.slice(i + '/problems/'.length) : '';
}

/**
 * Builds the AppError for a non-2xx answer. `body` is the parsed JSON (or undefined). Field errors
 * become details `field.<n>` = `<name>|<code>`; Retry-After becomes `retryAfterSeconds`. The server's
 * `detail` is not shown: our catalogue owns user wording (and never leaks server internals).
 */
export function appErrorFromProblem(
  status: number,
  body: unknown,
  retryAfterHeader: string | null,
): AppError {
  const parsed = Problem.safeParse(body);
  const details: SafeDetails = { status };
  let code: AppErrorCode = status === 429 ? 'RATE_LIMITED' : 'API_UNEXPECTED';
  if (parsed.success) {
    const slug = problemSlug(parsed.data.type);
    code = SLUG_TO_CODE[slug] ?? code;
    details['problem'] = slug.slice(0, 64);
    // Key `field.<n>`, value `<field>|<code>`: field names such as "password" must not appear in
    // a detail KEY or before ":"/"=" (the redactor would - correctly - blank them).
    (parsed.data.errors ?? []).slice(0, 20).forEach((e, i) => {
      details[`field.${String(i)}`] = `${e.field}|${e.code}`.slice(0, 200);
    });
    if (parsed.data.currentVersions !== undefined) {
      details['termsVersion'] = parsed.data.currentVersions.terms.slice(0, 32);
      details['privacyVersion'] = parsed.data.currentVersions.privacy.slice(0, 32);
    }
  }
  const seconds = retryAfterHeader === null ? NaN : Number.parseInt(retryAfterHeader, 10);
  if (Number.isFinite(seconds) && seconds >= 0) details['retryAfterSeconds'] = seconds;
  return new AppError(code, { safeDetails: details });
}

/** Field errors carried in AppError details, e.g. { password: 'PASSWORD_COMMON' }. */
export function fieldErrors(error: AppError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(error.safeDetails)) {
    if (!key.startsWith('field.') || typeof value !== 'string') continue;
    const bar = value.indexOf('|');
    if (bar > 0) out[value.slice(0, bar)] = value.slice(bar + 1);
  }
  return out;
}

/** Plain messages for the backend's field error codes (PasswordPolicy, AccountService). */
export const FIELD_ERROR_MESSAGES: Readonly<Record<string, string>> = Object.freeze({
  PASSWORD_TOO_SHORT: 'Use at least 12 characters.',
  PASSWORD_TOO_LONG: 'Use at most 128 characters.',
  PASSWORD_COMMON: 'This password is too common. Choose another one.',
  PASSWORD_CONTAINS_EMAIL: 'The password must not contain your email address.',
  EMAIL_UNCHANGED: 'This is already your email address.',
});
