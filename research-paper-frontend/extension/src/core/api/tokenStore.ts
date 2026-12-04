// Token storage exactly per AUTH_DESIGN 6 / ADR-019: access token in service-worker memory AND
// chrome.storage.session (survives the worker being killed, gone on browser restart); refresh token
// in chrome.storage.local (keeps the user signed in across restarts). Only the service worker uses
// this module; tokens never cross the message bus.
import { type TokenResponse, UserSummary } from '@ocl/shared';
import { z } from 'zod';
import { defineStorageKey, entry, type TypedStorage } from '../storage/chromeStorage';

const AccessToken = z.strictObject({
  value: z.string().min(20).max(4096),
  expiresAt: z.number().int().nonnegative(),
});
type AccessToken = z.infer<typeof AccessToken>;

export const ACCESS_TOKEN_KEY = defineStorageKey('session', 'auth.accessToken', AccessToken);
export const REFRESH_TOKEN_KEY = defineStorageKey(
  'local',
  'auth.refreshToken',
  z.string().regex(/^rt_[A-Za-z0-9_-]{43}$/),
);
/** Non-secret summary for the UI (who is signed in). */
export const USER_KEY = defineStorageKey('local', 'auth.user', UserSummary);

/** An access token this close to expiry is treated as expired (refresh first). */
export const EXPIRY_MARGIN_MS = 30_000;

export interface TokenStore {
  /** A usable access token (memory, then storage.session), or undefined if missing/expiring. */
  getAccess(): Promise<string | undefined>;
  getRefresh(): Promise<string | undefined>;
  getUser(): Promise<UserSummary | undefined>;
  /** Login / refresh result: both tokens + user summary. */
  save(tokens: TokenResponse): Promise<void>;
  /** New access token only (reauth). */
  saveAccess(value: string, expiresAtIso: string): Promise<void>;
  /** Forget the access token only (e.g. after a password change bumped token_version). */
  dropAccess(): Promise<void>;
  /** Increases on every clear(): a refresh that started before a logout must not save. */
  generation(): number;
  /** Clean logout: every token and the user summary, memory included. */
  clear(): Promise<void>;
}

export function createTokenStore(storage: TypedStorage, now: () => number = Date.now): TokenStore {
  let memory: AccessToken | undefined;
  let generation = 0;
  const usable = (t: AccessToken | undefined): string | undefined =>
    t !== undefined && t.expiresAt - EXPIRY_MARGIN_MS > now() ? t.value : undefined;

  return {
    async getAccess() {
      if (usable(memory) !== undefined) return memory?.value;
      memory = await storage.get(ACCESS_TOKEN_KEY); // worker restarted: reload from session
      return usable(memory);
    },
    getRefresh: () => storage.get(REFRESH_TOKEN_KEY),
    getUser: () => storage.get(USER_KEY),
    generation: () => generation,
    async save(tokens) {
      const access = {
        value: tokens.accessToken,
        expiresAt: Date.parse(tokens.accessTokenExpiresAt),
      };
      // Step 3.9 (F3): refresh token first. If the worker dies between the writes, only the
      // access token is lost (harmless) - never the rotated refresh token (that would trip the
      // backend's reuse detection and revoke the session).
      await storage.setMany([
        entry(REFRESH_TOKEN_KEY, tokens.refreshToken),
        entry(USER_KEY, tokens.user),
      ]);
      memory = access;
      await storage.set(ACCESS_TOKEN_KEY, access);
    },
    async saveAccess(value, expiresAtIso) {
      memory = { value, expiresAt: Date.parse(expiresAtIso) };
      await storage.set(ACCESS_TOKEN_KEY, memory);
    },
    async dropAccess() {
      memory = undefined;
      await storage.remove(ACCESS_TOKEN_KEY);
    },
    async clear() {
      generation++;
      memory = undefined;
      await storage.remove(ACCESS_TOKEN_KEY);
      await storage.remove(REFRESH_TOKEN_KEY, USER_KEY);
    },
  };
}
