// Step 3.9 auth security review - regression tests for the extension findings (F1-F4, F7).
import { AppError, isAppError, MeResponse, redactString } from '@ocl/shared';
import { describe, expect, it } from 'vitest';
import { createAccountHandlers } from '../../src/core/api/accountHandlers';
import { type ApiClient, createApiClient } from '../../src/core/api/apiClient';
import { createTokenStore, REFRESH_TOKEN_KEY } from '../../src/core/api/tokenStore';
import {
  createTypedStorage,
  type StorageAreaLike,
  type StorageAreas,
} from '../../src/core/storage/chromeStorage';
import { fakeStorageAreas } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';

const USER = {
  id: '0193a6c4-1111-7000-8000-000000000001',
  displayName: null,
  emailVerified: true,
  mfaEnabled: false,
};
const future = () => new Date(Date.now() + 15 * 60_000).toISOString();
const tokens = (n: number) => ({
  accessToken: `access-token-${String(n)}-${'x'.repeat(24)}`,
  accessTokenExpiresAt: future(),
  refreshToken: `rt_${String(n).padStart(43, 'r')}`,
  refreshTokenExpiresAt: future(),
  tokenType: 'Bearer' as const,
  user: USER,
});

async function signedIn(areas: StorageAreas = fakeStorageAreas()) {
  const log = captureLogger();
  const store = createTokenStore(createTypedStorage(areas, log.logger));
  await store.save(tokens(1));
  return { store, log, areas };
}

function handlersWith(
  api: Partial<ApiClient>,
  store: Awaited<ReturnType<typeof signedIn>>['store'],
) {
  return createAccountHandlers({
    api: api as ApiClient,
    tokens: store,
    logger: captureLogger().logger,
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130',
  });
}
const ctx = { sender: 'SIDE_PANEL' as const, id: 'x' };

describe('F1 sign out everywhere is only reported when the server did it', () => {
  it('a temporary failure keeps the session (user can retry) and is reported as an error', async () => {
    const { store } = await signedIn();
    const h = handlersWith({ call: () => Promise.reject(new AppError('API_UNAVAILABLE')) }, store);
    await expect(Promise.resolve(h['account.logoutAll']({}, ctx))).rejects.toSatisfy((e) =>
      isAppError(e, 'API_UNAVAILABLE'),
    );
    expect(await store.getRefresh()).toBe(tokens(1).refreshToken);
  });

  it('success, or a session that is already over, clears local tokens', async () => {
    const ok = await signedIn();
    await handlersWith({ call: (() => Promise.resolve({})) as ApiClient['call'] }, ok.store)[
      'account.logoutAll'
    ]({}, ctx);
    expect(await ok.store.getRefresh()).toBeUndefined();

    const gone = await signedIn();
    const h = handlersWith(
      { call: () => Promise.reject(new AppError('SESSION_EXPIRED')) },
      gone.store,
    );
    await expect(Promise.resolve(h['account.logoutAll']({}, ctx))).rejects.toBeInstanceOf(AppError);
    expect(await gone.store.getRefresh()).toBeUndefined();
  });

  it('plain logout still clears locally when the server call fails (AUTH_DESIGN 6 mitigation 6)', async () => {
    const { store } = await signedIn();
    const h = handlersWith({ call: () => Promise.reject(new AppError('API_UNAVAILABLE')) }, store);
    await h['account.logout']({}, ctx);
    expect(await store.getRefresh()).toBeUndefined();
  });
});

describe('F2 bus timeout covers the worst case of the API client', () => {
  it('every account message waits longer than refresh + request + refresh + retry (4 x 15 s)', async () => {
    const { accountMessages } = await import('@ocl/shared');
    for (const def of Object.values(accountMessages))
      expect(def.timeoutMs, def.type).toBeGreaterThan(60_000);
  });
});

describe('F3 a worker killed mid-save never loses the rotated refresh token', () => {
  it('the refresh token is written before the access token', async () => {
    const base = fakeStorageAreas();
    const order: string[] = [];
    const spy = (name: string, area: StorageAreaLike): StorageAreaLike => ({
      get: (k) => area.get(k),
      remove: (k) => area.remove(k),
      set: (items) => {
        order.push(`${name}:${Object.keys(items).join(',')}`);
        return area.set(items);
      },
    });
    const areas = { local: spy('local', base.local), session: spy('session', base.session) };
    await signedIn(areas);
    expect(order[0]).toContain(REFRESH_TOKEN_KEY.key);
    expect(order[1]).toBe('session:auth.accessToken');
  });
});

describe('F4 a refresh that finishes after logout does not restore the tokens', () => {
  it('logout during an in-flight refresh wins', async () => {
    const { store, log } = await signedIn();
    await store.dropAccess();
    let release: () => void = () => undefined;
    const api = createApiClient({
      baseUrl: 'http://api.test',
      tokens: store,
      logger: log.logger,
      fetch: async (url) => {
        if (url.endsWith('/auth/refresh')) {
          await new Promise<void>((r) => {
            release = r;
          });
          return new Response(JSON.stringify(tokens(2)), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      },
    });
    const pending = api
      .call({ method: 'GET', path: '/api/v1/me', schema: MeResponse })
      .catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 10));
    await store.clear(); // user signs out while the refresh is on the wire
    release();
    expect(isAppError(await pending, 'NOT_SIGNED_IN')).toBe(true);
    expect(await store.getRefresh()).toBeUndefined();
    expect(await store.getAccess()).toBeUndefined();
  });
});

describe('F7 refresh tokens are redacted from free text', () => {
  it('rt_ tokens never survive the redactor', () => {
    const token = `rt_${'Ab9_-'.repeat(8)}xyz`;
    expect(token).toHaveLength(46);
    expect(redactString(`refresh failed for ${token} at 10:00`)).not.toContain(token);
  });
});
