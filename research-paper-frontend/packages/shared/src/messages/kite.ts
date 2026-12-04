// Kite setup bus messages (Step 4.1). The vault lives in the service worker; the wizard sends the
// keys and passphrase once, the worker encrypts them into the vault. Nothing leaves the browser.
import { z } from 'zod';
import { defineMessage, defineRegistry } from '../bus/contract';

/**
 * Kite API key / secret format check only (KITE_INTEGRATION_DESIGN 1.4 [TA]): exact formats are not
 * documented, so: trimmed, printable ASCII without spaces, 6-128 characters.
 */
export const KITE_CREDENTIAL_PATTERN = /^[\x21-\x7e]{6,128}$/;
export const KiteApiKey = z
  .string()
  .trim()
  .min(1, 'Enter the API key.')
  .regex(
    KITE_CREDENTIAL_PATTERN,
    'This does not look like an API key (6-128 characters, no spaces).',
  );
export const KiteApiSecret = z
  .string()
  .trim()
  .min(1, 'Enter the API secret.')
  .regex(
    KITE_CREDENTIAL_PATTERN,
    'This does not look like an API secret (6-128 characters, no spaces).',
  );

export const VaultStatusResponse = z.strictObject({
  exists: z.boolean(),
  unlocked: z.boolean(),
  /** Step 4.5: when an unlocked vault locks itself (epoch ms), else null. */
  autoLockAt: z.int().nonnegative().nullable(),
  /** Unlock attempts refused until (epoch ms) after too many wrong passphrases, else null. */
  waitUntil: z.int().nonnegative().nullable(),
  failures: z.int().nonnegative(),
  idleMinutes: z.int().min(1),
  /** Choices for the auto-lock setting (from config). */
  idleChoicesMinutes: z.array(z.int().min(1)).max(12),
});
export type VaultStatusResponse = z.infer<typeof VaultStatusResponse>;

export const KiteSaveCredentials = z.strictObject({
  apiKey: KiteApiKey,
  apiSecret: KiteApiSecret,
  passphrase: z.string().min(1).max(1024),
});

/**
 * Step 4.3 - Kite connection state machine (KITE_INTEGRATION_DESIGN 4.1, ADR-041). The service
 * worker owns the state; pages only read it (kite.status) and ask for actions.
 */
export const KITE_CONNECTION_STATES = [
  'NOT_CONFIGURED',
  'LOCKED',
  'DISCONNECTED',
  'CONNECTING',
  'CONNECTED',
  'EXPIRED',
  'ERROR',
] as const;
export const KiteConnectionState = z.enum(KITE_CONNECTION_STATES);
export type KiteConnectionState = z.infer<typeof KiteConnectionState>;

/** Why the connection is not (or no longer) CONNECTED - for the status text, never raw Kite text. */
export const KiteStatusReason = z.enum([
  'TOKEN_REJECTED', // Kite answered TokenException / 403: flushed at 6 AM or logged out elsewhere
  'DAILY_EXPIRY', // the configured daily expiry time passed (proactive, no Kite call needed)
  'USER_DISCONNECTED',
  'LOGIN_FAILED',
  'KITE_ERROR',
]);
export type KiteStatusReason = z.infer<typeof KiteStatusReason>;

export const KiteStatus = z.strictObject({
  state: KiteConnectionState,
  /** Epoch ms of the last state change. */
  since: z.int().nonnegative(),
  /** "AB••34" - never the full Kite user id in a page. Kept after expiry for "Reconnect as". */
  userIdMasked: z.string().max(32).nullable(),
  shortName: z.string().max(100).nullable(),
  vaultUnlocked: z.boolean(),
  /** CONNECTED only: when the access token expires by the daily rule (config, A5). */
  expiresAt: z.int().nonnegative().nullable(),
  /** Live data stopped at this time; anything shown is "as of" then (MKT-08). */
  staleSince: z.int().nonnegative().nullable(),
  reason: KiteStatusReason.nullable(),
});
export type KiteStatus = z.infer<typeof KiteStatus>;

export const kiteMessages = defineRegistry({
  'vault.status': defineMessage({
    type: 'vault.status',
    payload: z.strictObject({}),
    response: VaultStatusResponse,
    from: ['SIDE_PANEL', 'POPUP', 'OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
  // PBKDF2 600k derivation runs in the worker: allow time on slow devices.
  // Step 4.5 - vault hardening (KITE_INTEGRATION_DESIGN 2.3-2.5, API_CONTRACTS 5.2).
  'vault.lock': defineMessage({
    type: 'vault.lock',
    payload: z.strictObject({}),
    response: z.strictObject({}),
    from: ['SIDE_PANEL', 'POPUP', 'OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
  // Two PBKDF2 derivations (verify current, derive new) + re-encryption: allow time.
  'vault.changePassphrase': defineMessage({
    type: 'vault.changePassphrase',
    payload: z.strictObject({
      currentPassphrase: z.string().min(1).max(1024),
      newPassphrase: z.string().min(1).max(1024),
    }),
    response: z.strictObject({}),
    from: ['SIDE_PANEL', 'OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 120_000,
    sensitive: true,
  }),
  'vault.setAutoLock': defineMessage({
    type: 'vault.setAutoLock',
    payload: z.strictObject({ idleMinutes: z.int().min(1).max(1440) }),
    response: z.strictObject({}),
    from: ['SIDE_PANEL', 'OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
  // Wipe-all (KITE 2.5 "forgot passphrase" and "remove everything"): works while locked.
  'vault.reset': defineMessage({
    type: 'vault.reset',
    payload: z.strictObject({ confirm: z.literal('RESET') }),
    response: z.strictObject({
      remote: z.enum(['INVALIDATED', 'FAILED', 'NOT_NEEDED']),
    }),
    from: ['SIDE_PANEL', 'OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 20_000,
    sensitive: false,
  }),
  'kite.saveCredentials': defineMessage({
    type: 'kite.saveCredentials',
    payload: KiteSaveCredentials,
    response: z.strictObject({ saved: z.literal(true) }),
    from: ['SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 60_000,
    sensitive: true,
  }),
  // Step 4.2: unlock (if locked), prepare the login URL, complete the exchange, status.
  'vault.unlock': defineMessage({
    type: 'vault.unlock',
    payload: z.strictObject({ passphrase: z.string().min(1).max(1024) }),
    response: z.strictObject({}),
    from: ['SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 60_000,
    sensitive: true,
  }),
  'kite.login.prepare': defineMessage({
    type: 'kite.login.prepare',
    payload: z.strictObject({}),
    // The URL contains the api_key (an identifier, not the secret) and the one-time state.
    response: z.strictObject({ loginUrl: z.url({ protocol: /^https$/ }) }),
    from: ['SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 10_000,
    sensitive: true,
  }),
  'kite.login.complete': defineMessage({
    type: 'kite.login.complete',
    // The redirect URL carries the request_token: sensitive, never logged.
    payload: z.strictObject({ finalUrl: z.string().min(1).max(4096) }),
    response: KiteStatus,
    from: ['SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 30_000,
    sensitive: true,
  }),
  'kite.status': defineMessage({
    type: 'kite.status',
    payload: z.strictObject({}),
    response: KiteStatus,
    from: ['SIDE_PANEL', 'POPUP', 'OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
  // Step 4.3: the login window was closed / failed in the side panel (CONNECTING -> DISCONNECTED).
  'kite.login.cancel': defineMessage({
    type: 'kite.login.cancel',
    payload: z.strictObject({}),
    response: KiteStatus,
    from: ['SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
  // KITE 3.4: local removal first, then one DELETE /session/token attempt (timeout = REST + margin).
  'kite.disconnect': defineMessage({
    type: 'kite.disconnect',
    payload: z.strictObject({}),
    // remote: INVALIDATED (Kite confirmed), FAILED (shown, not blocking - KITE-06), NOT_NEEDED (no token).
    response: z.strictObject({
      status: KiteStatus,
      remote: z.enum(['INVALIDATED', 'FAILED', 'NOT_NEEDED']),
    }),
    from: ['SIDE_PANEL', 'POPUP', 'OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 15_000,
    sensitive: false,
  }),
  // KITE-07: removes the Kite keys from the vault after a confirmation in the UI.
  'kite.forget': defineMessage({
    type: 'kite.forget',
    payload: z.strictObject({ confirm: z.literal('FORGET') }),
    response: KiteStatus,
    from: ['SIDE_PANEL', 'OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 15_000,
    sensitive: false,
  }),
  'kite.basket.credentials': defineMessage({
    type: 'kite.basket.credentials',
    payload: z.strictObject({}),
    response: z.strictObject({ apiKey: z.string().min(1).nullable() }),
    from: ['SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
  // KITE 3.5 "Test connection": GET /user/profile; TokenException/403 -> EXPIRED.
  'kite.checkConnection': defineMessage({
    type: 'kite.checkConnection',
    payload: z.strictObject({}),
    response: KiteStatus,
    from: ['SIDE_PANEL', 'OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 15_000,
    sensitive: false,
  }),
});
export type KiteMessages = typeof kiteMessages;
