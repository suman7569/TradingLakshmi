// Kite login + token exchange in the service worker (Step 4.2; KITE_INTEGRATION_DESIGN 3).
// The side panel runs launchWebAuthFlow (it needs the user gesture and may wait minutes); this
// service prepares the login URL with a one-time `state`, then validates the redirect, computes the
// checksum with the vault's api_secret, exchanges the request_token, confirms with /user/profile
// and stores only the allow-listed session fields in storage.session.
import { AppError, type Logger } from '@ocl/shared';
import { z } from 'zod';
import { defineStorageKey, type TypedStorage } from '../storage/chromeStorage';
import type { Vault } from '../vault/vault';
import { type KiteClient, kiteChecksum } from './kiteClient';

/** DATA_DESIGN 4: memory-only session (cleared on browser restart, disconnect, expiry). */
export const KITE_SESSION_KEY = defineStorageKey(
  'session',
  'kite.session',
  z.strictObject({
    v: z.literal(1),
    accessToken: z.string().min(10).max(512),
    apiKey: z.string().min(1).max(256),
    kiteUserId: z.string().min(1).max(32),
    loginAt: z.number().int().nonnegative(),
  }),
);
export const KITE_LOGIN_STATE_KEY = defineStorageKey(
  'session',
  'kite.loginState',
  z.strictObject({ state: z.string().regex(/^[A-Za-z0-9_-]{43}$/), createdAt: z.number().int() }),
);

export interface KiteLoginConfig {
  loginUrl: string;
  stateTtlSeconds: number;
  /** chrome.identity.getRedirectURL(): the only place a login result may come back to. */
  redirectUrl: string;
}

export interface KiteLoginDeps {
  vault: Vault;
  storage: TypedStorage;
  client: KiteClient;
  config: KiteLoginConfig;
  logger: Logger;
  clock?: () => number;
  crypto?: Crypto;
}

export interface KiteConnection {
  connected: boolean;
  /** "AB••34" - never the full id in the UI. */
  userIdMasked: string | null;
  shortName: string | null;
}

const REQUEST_TOKEN = /^[A-Za-z0-9]{6,128}$/;

export function maskKiteUserId(userId: string): string {
  if (userId.length <= 4) return '•'.repeat(userId.length);
  return `${userId.slice(0, 2)}${'•'.repeat(userId.length - 4)}${userId.slice(-2)}`;
}

export function createKiteLoginService(deps: KiteLoginDeps) {
  const { vault, storage, client, config, logger } = deps;
  const clock = deps.clock ?? Date.now;
  const cryptoImpl = deps.crypto ?? globalThis.crypto;
  // Display name of the last successful login (memory; the session store keeps only design fields).
  let shortName: string | null = null;
  // Review K-4: prepare/complete run one at a time, so the single-use state is read AND deleted
  // before a second complete can look at it (two side panels / double submit).
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const run = queue.then(operation, operation);
    queue = run.catch(() => undefined);
    return run;
  };

  const credentials = async (): Promise<{ apiKey: string; apiSecret: string }> => {
    const status = await vault.status();
    if (!status.exists) throw new AppError('KITE_NOT_SET_UP');
    if (!status.unlocked) throw new AppError('VAULT_LOCKED');
    const secret = await vault.getSecret('kite');
    if (secret === null) throw new AppError('KITE_NOT_SET_UP');
    return secret;
  };

  const fail = (reason: string): AppError => {
    logger.warn('kite: login rejected', { reason });
    return new AppError('KITE_LOGIN_FAILED', { safeDetails: { reason } });
  };

  return {
    /** Step 1: login URL with v=3, api_key and a one-time state in redirect_params. */
    prepare: (): Promise<{ loginUrl: string }> =>
      serial(async () => {
        const { apiKey } = await credentials();
        const state = base64url(cryptoImpl.getRandomValues(new Uint8Array(32)));
        await storage.set(KITE_LOGIN_STATE_KEY, { state, createdAt: clock() });
        const url = new URL(config.loginUrl);
        url.searchParams.set('v', '3');
        url.searchParams.set('api_key', apiKey);
        url.searchParams.set('redirect_params', `state=${state}`); // URLSearchParams encodes it
        return { loginUrl: url.toString() };
      }),

    /** Step 2: the final URL launchWebAuthFlow returned -> validated -> exchanged -> confirmed. */
    complete: (finalUrl: string): Promise<KiteConnection> =>
      serial(async () => {
        // The state is single use: read and delete before anything else.
        const saved = await storage.get(KITE_LOGIN_STATE_KEY);
        await storage.remove(KITE_LOGIN_STATE_KEY);

        let url: URL;
        try {
          url = new URL(finalUrl);
        } catch {
          throw fail('malformed-url');
        }
        const expected = new URL(config.redirectUrl);
        if (url.origin !== expected.origin || url.pathname !== expected.pathname)
          throw fail('wrong-redirect');
        const params = url.searchParams;
        const status = params.get('status');
        if (status !== 'success')
          throw fail(status === null ? 'missing-status' : 'status-not-success');
        const requestToken = params.get('request_token') ?? '';
        if (!REQUEST_TOKEN.test(requestToken)) throw fail('bad-request-token');
        const state = params.get('state') ?? '';
        if (saved === undefined || !timingSafeEqual(state, saved.state))
          throw fail('state-mismatch');
        if (clock() - saved.createdAt > config.stateTtlSeconds * 1000) throw fail('state-expired');

        const { apiKey, apiSecret } = await credentials();
        const checksum = await kiteChecksum(apiKey, requestToken, apiSecret, cryptoImpl);
        const session = await client.exchangeToken(apiKey, requestToken, checksum);
        // Confirm the token works and belongs to the same Kite user (owner's Step 4.2).
        const profile = await client.getProfile(apiKey, session.access_token);
        if (profile.user_id !== session.user_id) {
          // Review K-3: never leave a token we will not use alive at Kite.
          await client.invalidateToken(apiKey, session.access_token).catch(() => undefined);
          throw fail('profile-mismatch');
        }

        await storage.set(KITE_SESSION_KEY, {
          v: 1,
          accessToken: session.access_token,
          apiKey,
          kiteUserId: session.user_id,
          loginAt: clock(),
        });
        shortName = session.user_shortname ?? null;
        logger.info('kite: connected');
        return { connected: true, userIdMasked: maskKiteUserId(session.user_id), shortName };
      }),

    async status(): Promise<KiteConnection> {
      const session = await storage.get(KITE_SESSION_KEY);
      return session === undefined
        ? { connected: false, userIdMasked: null, shortName: null }
        : { connected: true, userIdMasked: maskKiteUserId(session.kiteUserId), shortName };
    },
  };
}
export type KiteLoginService = ReturnType<typeof createKiteLoginService>;

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Constant-time comparison for the state value. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
