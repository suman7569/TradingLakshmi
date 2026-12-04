// Backend API contract (API_CONTRACTS 2, AUTH_DESIGN 7) as zod schemas: request bodies mirror the
// backend's bean validation + password policy; responses are validated before use (F1).
import { z } from 'zod';

// ---------------------------------------------------------------- field rules (mirror backend)

/** Same shape check as the backend RegisterRequest (@Email + pattern, max 254). */
export const Email = z
  .string()
  .trim()
  .min(1, 'Enter your email address.')
  .max(254, 'This email address is too long.')
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'Enter a valid email address.');

/** Code points after NFKC, like PasswordPolicy (AUTH_DESIGN 2). Deny-list is server-side only. */
export function passwordLength(value: string): number {
  return Array.from(value.normalize('NFKC')).length; // code points, like Java's codePointCount
}

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export const NewPassword = z
  .string()
  .refine((v) => passwordLength(v) >= PASSWORD_MIN, 'Use at least 12 characters.')
  .refine((v) => passwordLength(v) <= PASSWORD_MAX, 'Use at most 128 characters.');

/** Existing password: only the backend's transport limit (never re-validated against policy). */
export const CurrentPassword = z.string().min(1, 'Enter your password.').max(1024);

/** PASSWORD_CONTAINS_EMAIL mirror: the email's local part (>= 3 chars) must not appear. */
export function containsEmailLocalPart(password: string, email: string): boolean {
  const local = email.trim().toLowerCase().split('@')[0] ?? '';
  return local.length >= 3 && password.normalize('NFKC').toLowerCase().includes(local);
}

export const DisplayName = z
  .string()
  .trim()
  .max(64, 'Use at most 64 characters.')
  // eslint-disable-next-line no-control-regex
  .regex(/^[^\u0000-\u001f\u007f]*$/, 'Remove special control characters.');

export const DeviceLabel = z.string().max(80);

/** One-time tokens from email links: 43 base64url chars. */
export const LinkToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'This link is not complete.');

// ---------------------------------------------------------------- request bodies

export const RegisterBody = z.strictObject({
  email: Email,
  password: NewPassword,
  displayName: DisplayName.min(1).optional(),
  acceptedTermsVersion: z.string().min(1).max(32),
  acceptedPrivacyVersion: z.string().min(1).max(32),
});
export type RegisterBody = z.infer<typeof RegisterBody>;

export const LoginBody = z.strictObject({
  email: Email,
  password: CurrentPassword,
  deviceLabel: DeviceLabel.optional(),
});
export type LoginBody = z.infer<typeof LoginBody>;

export const EmailBody = z.strictObject({ email: Email });
export const ResetPasswordBody = z.strictObject({ token: LinkToken, newPassword: NewPassword });
export const ChangePasswordBody = z.strictObject({
  currentPassword: CurrentPassword,
  newPassword: NewPassword,
});
export const ChangeEmailBody = z.strictObject({
  newEmail: Email,
  currentPassword: CurrentPassword,
});
export const ReauthBody = z.strictObject({ currentPassword: CurrentPassword });
export const DeleteAccountBody = z.strictObject({
  currentPassword: CurrentPassword,
  confirm: z.literal('DELETE'),
});
export const CancelDeletionBody = z.strictObject({ email: Email, password: CurrentPassword });

// ---------------------------------------------------------------- responses

const Instant = z.iso.datetime({ offset: true });

export const UserSummary = z.object({
  id: z.uuid(),
  displayName: z.string().max(64).nullable(),
  emailVerified: z.boolean(),
  mfaEnabled: z.boolean(),
});
export type UserSummary = z.infer<typeof UserSummary>;

/** POST /auth/login and /auth/refresh. Tokens stay inside the service worker. */
export const TokenResponse = z.object({
  accessToken: z.string().min(20).max(4096),
  accessTokenExpiresAt: Instant,
  refreshToken: z.string().regex(/^rt_[A-Za-z0-9_-]{43}$/),
  refreshTokenExpiresAt: Instant,
  tokenType: z.literal('Bearer'),
  user: UserSummary,
});
export type TokenResponse = z.infer<typeof TokenResponse>;

export const AccessTokenResponse = z.object({
  accessToken: z.string().min(20).max(4096),
  accessTokenExpiresAt: Instant,
  tokenType: z.literal('Bearer'),
});

export const StatusResponse = z.object({ status: z.string().max(32) });

export const MeResponse = z.object({
  id: z.uuid(),
  email: z.string().max(254),
  displayName: z.string().max(64).nullable(),
  emailVerified: z.boolean(),
  mfaEnabled: z.boolean(),
  createdAt: Instant,
  linkedProviders: z.array(z.unknown()).max(10),
});
export type MeResponse = z.infer<typeof MeResponse>;

export const SessionDto = z.object({
  id: z.uuid(),
  deviceLabel: z.string().max(80).nullable(),
  createdAt: Instant,
  lastUsedAt: Instant,
  expiresAt: Instant,
  current: z.boolean(),
});
export type SessionDto = z.infer<typeof SessionDto>;
export const SessionList = z.array(SessionDto).max(100);

export const SecurityEventDto = z.object({
  type: z.string().max(48),
  occurredAt: Instant,
  ipMasked: z.string().max(64).nullable(),
});
export type SecurityEventDto = z.infer<typeof SecurityEventDto>;
export const SecurityEventPage = z.object({
  items: z.array(SecurityEventDto).max(100),
  nextCursor: z.string().max(64).nullable(),
});
export type SecurityEventPage = z.infer<typeof SecurityEventPage>;

export const DeletionResponse = z.object({
  status: z.enum(['DELETION_SCHEDULED', 'DELETED']),
  effectiveAt: Instant.nullable(),
});
export type DeletionResponse = z.infer<typeof DeletionResponse>;

/** GET /account/export - checked loosely (it is shown/saved, not interpreted). */
export const AccountExport = z
  .object({ schemaVersion: z.literal(1), exportedAt: Instant })
  .catchall(z.unknown());
export type AccountExport = z.infer<typeof AccountExport>;

/** RFC 9457 problem+json as the backend writes it (ProblemFactory). */
export const Problem = z.object({
  type: z.string().max(512),
  title: z.string().max(200).optional(),
  status: z.number().int(),
  detail: z.string().max(1000).optional(),
  errors: z
    .array(z.object({ field: z.string().max(64), code: z.string().max(64) }))
    .max(50)
    .optional(),
  currentVersions: z.object({ terms: z.string(), privacy: z.string() }).optional(),
});
export type Problem = z.infer<typeof Problem>;
