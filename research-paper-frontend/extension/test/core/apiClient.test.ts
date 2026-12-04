// Step 3.8: API client - auth header, single-flight refresh (race), clean logout on refresh
// failure, zod-validated responses, problem+json -> AppError, token storage per AUTH_DESIGN 6.
import { type AppError, fieldErrors, isAppError, MeResponse } from '@ocl/shared';
import { describe, expect, it } from 'vitest';
import { createApiClient, type FetchLike } from '../../src/core/api/apiClient';
import {
  ACCESS_TOKEN_KEY,
  createTokenStore,
  REFRESH_TOKEN_KEY,
  USER_KEY,
} from '../../src/core/api/tokenStore';
import { createTypedStorage } from '../../src/core/storage/chromeStorage';
import { fakeStorageAreas } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';

const BASE = 'http://api.test';
const USER_ID = '0193a6c4-1111-7000-8000-000000000001';
const ME = {
  id: USER_ID,
  email: 'asha@example.test',
  displayName: 'Asha',
  emailVerified: true,
  mfaEnabled: false,
  createdAt: '2026-11-29T10:00:00Z',
  linkedProviders: [],
};
const access = (n: number) => `access.token.number-${String(n)}-${'x'.repeat(20)}`;
const refreshToken = (n: number) => `rt_${String(n).padStart(43, 'r')}`;
const future = () => new Date(Date.now() + 15 * 60_000).toISOString();

function tokenResponse(n: number) {
  return {
    accessToken: access(n),
    accessTokenExpiresAt: future(),
    refreshToken: refreshToken(n),
    refreshTokenExpiresAt: future(),
    tokenType: 'Bearer' as const,
    user: { id: USER_ID, displayName: 'Asha', emailVerified: true, mfaEnabled: false },
  };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  const type = status >= 400 ? 'application/problem+json' : 'application/json';
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': type, ...headers },
  });
}
const problem = (status: number, slug: string, extra: object = {}) =>
  json(status, { type: `${BASE}/problems/${slug}`, title: slug, status, ...extra });

interface Seen {
  method: string;
  url: string;
  auth: string | null;
  body: unknown;
}

/** In-memory backend: validates bearer tokens, rotates refresh tokens. */
function fakeBackend() {
  const seen: Seen[] = [];
  let validAccess = access(1);
  let validRefresh = refreshToken(1);
  let generation = 1;
  let refreshCalls = 0;
  let refreshDelayMs = 20;
  let refreshFails: Response | null = null;
  const fetch: FetchLike = async (url, init) => {
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    seen.push({ method: init.method ?? 'GET', url, auth: headers.get('Authorization'), body });
    const path = url.slice(BASE.length);
    if (path === '/api/v1/auth/refresh') {
      refreshCalls++;
      await new Promise((r) => setTimeout(r, refreshDelayMs));
      if (refreshFails !== null) return refreshFails;
      if ((body as { refreshToken: string }).refreshToken !== validRefresh) {
        return problem(401, 'refresh-token-reused');
      }
      generation++;
      validAccess = access(generation);
      validRefresh = refreshToken(generation);
      return json(200, tokenResponse(generation));
    }
    const isPublic = path.startsWith('/api/v1/auth/') && !path.startsWith('/api/v1/auth/logout');
    if (isPublic) return json(202, { status: 'CHECK_EMAIL' });
    if (headers.get('Authorization') !== `Bearer ${validAccess}`)
      return problem(401, 'unauthorized');
    if (path === '/api/v1/me') return json(200, ME);
    if (path === '/api/v1/account/bad') return json(200, { id: 'not-a-uuid' });
    return json(204, undefined);
  };
  return {
    fetch,
    seen,
    get refreshCalls() {
      return refreshCalls;
    },
    expireAccess() {
      validAccess = 'server-forgot-it';
    },
    set refreshDelay(ms: number) {
      refreshDelayMs = ms;
    },
    failRefreshWith(r: Response) {
      refreshFails = r;
    },
  };
}

async function setup() {
  const areas = fakeStorageAreas();
  const log = captureLogger();
  const storage = createTypedStorage(areas, log.logger);
  const tokens = createTokenStore(storage);
  await tokens.save(tokenResponse(1));
  const backend = fakeBackend();
  let ended = 0;
  const api = createApiClient({
    baseUrl: `${BASE}/`,
    tokens,
    logger: log.logger,
    fetch: backend.fetch,
    onSessionEnded: () => {
      ended++;
    },
  });
  return { areas, log, tokens, backend, api, ended: () => ended };
}

describe('token storage (AUTH_DESIGN 6)', () => {
  it('access token in storage.session, refresh token + user in storage.local', async () => {
    const { areas } = await setup();
    expect(areas.session.data.get(ACCESS_TOKEN_KEY.key)).toMatchObject({ value: access(1) });
    expect(areas.local.data.get(REFRESH_TOKEN_KEY.key)).toBe(refreshToken(1));
    expect(areas.local.data.get(USER_KEY.key)).toMatchObject({ id: USER_ID });
    expect(areas.local.data.has(ACCESS_TOKEN_KEY.key)).toBe(false);
    expect(areas.session.data.has(REFRESH_TOKEN_KEY.key)).toBe(false);
  });

  it('a restarted worker (empty memory) reloads the access token from storage.session', async () => {
    const { areas, log } = await setup();
    const reborn = createTokenStore(createTypedStorage(areas, log.logger));
    expect(await reborn.getAccess()).toBe(access(1));
  });

  it('an access token about to expire is not used', async () => {
    const areas = fakeStorageAreas();
    const tokens = createTokenStore(createTypedStorage(areas, captureLogger().logger));
    await tokens.save({
      ...tokenResponse(1),
      accessTokenExpiresAt: new Date(Date.now() + 10_000).toISOString(),
    });
    expect(await tokens.getAccess()).toBeUndefined();
  });
});

describe('api client', () => {
  it('sends the bearer token to the configured base URL and validates the response', async () => {
    const { api, backend } = await setup();
    const me = await api.call({ method: 'GET', path: '/api/v1/me', schema: MeResponse });
    expect(me.email).toBe('asha@example.test');
    expect(backend.seen[0]).toMatchObject({
      url: `${BASE}/api/v1/me`,
      auth: `Bearer ${access(1)}`,
    });
  });

  it('public calls carry no Authorization header', async () => {
    const { api, backend } = await setup();
    await api.call({
      method: 'POST',
      path: '/api/v1/auth/forgot-password',
      body: { email: 'a@b.test' },
      auth: false,
    });
    expect(backend.seen[0]?.auth).toBeNull();
  });

  it('a response that fails its schema is API_UNEXPECTED (never passed on)', async () => {
    const { api } = await setup();
    await expect(
      api.call({ method: 'GET', path: '/api/v1/account/bad', schema: MeResponse }),
    ).rejects.toSatisfy((e) => isAppError(e, 'API_UNEXPECTED'));
  });

  it('RACE: five concurrent calls that all get 401 share ONE refresh and all succeed', async () => {
    const { api, backend, tokens } = await setup();
    backend.expireAccess();
    backend.refreshDelay = 50; // every call sees the 401 before the refresh finishes
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        api.call({ method: 'GET', path: '/api/v1/me', schema: MeResponse }),
      ),
    );
    expect(results.every((r) => r.id === USER_ID)).toBe(true);
    expect(backend.refreshCalls).toBe(1);
    expect(await tokens.getRefresh()).toBe(refreshToken(2)); // rotated once, stored
    const retries = backend.seen.filter(
      (s) => s.url.endsWith('/me') && s.auth === `Bearer ${access(2)}`,
    );
    expect(retries).toHaveLength(5);
  });

  it('a call that started before a finished refresh retries with the new token without refreshing again', async () => {
    const { api, backend } = await setup();
    backend.expireAccess();
    await api.call({ method: 'GET', path: '/api/v1/me', schema: MeResponse }); // refresh #1
    await api.call({ method: 'GET', path: '/api/v1/me', schema: MeResponse }); // uses access(2)
    expect(backend.refreshCalls).toBe(1);
  });

  it('missing access token (worker restart after expiry) refreshes first', async () => {
    const { api, backend, tokens } = await setup();
    await tokens.dropAccess();
    await api.call({ method: 'GET', path: '/api/v1/me', schema: MeResponse });
    expect(backend.seen.map((s) => s.url.slice(BASE.length))).toEqual([
      '/api/v1/auth/refresh',
      '/api/v1/me',
    ]);
  });

  it('refresh refused -> clean logout: every token cleared, SESSION_EXPIRED, listener told once', async () => {
    const { api, backend, tokens, areas, ended } = await setup();
    backend.expireAccess();
    backend.failRefreshWith(problem(401, 'refresh-token-reused'));
    const calls = Array.from({ length: 3 }, () =>
      api.call({ method: 'GET', path: '/api/v1/me', schema: MeResponse }).catch((e: unknown) => e),
    );
    const errors = await Promise.all(calls);
    expect(errors.every((e) => isAppError(e, 'SESSION_EXPIRED'))).toBe(true);
    expect(backend.refreshCalls).toBe(1);
    expect(ended()).toBe(1);
    expect(await tokens.getRefresh()).toBeUndefined();
    expect(await tokens.getAccess()).toBeUndefined();
    expect(areas.local.data.size + areas.session.data.size).toBe(0);
  });

  it('refresh hit by 429/5xx keeps the tokens (temporary problem, not a logout)', async () => {
    const { api, backend, tokens } = await setup();
    backend.expireAccess();
    backend.failRefreshWith(problem(503, 'internal-error'));
    await expect(
      api.call({ method: 'GET', path: '/api/v1/me', schema: MeResponse }),
    ).rejects.toSatisfy((e) => isAppError(e, 'API_UNEXPECTED'));
    expect(await tokens.getRefresh()).toBe(refreshToken(1));
  });

  it('network failure is API_UNAVAILABLE (retryable)', async () => {
    const log = captureLogger();
    const tokens = createTokenStore(createTypedStorage(fakeStorageAreas(), log.logger));
    const api = createApiClient({
      baseUrl: BASE,
      tokens,
      logger: log.logger,
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    const error = await api
      .call({ method: 'POST', path: '/api/v1/auth/login', body: {}, auth: false })
      .catch((e: unknown) => e);
    expect(isAppError(error, 'API_UNAVAILABLE')).toBe(true);
    expect((error as AppError).retryable).toBe(true);
  });

  it('problem+json becomes an AppError with field errors and Retry-After, never the server text', async () => {
    const log = captureLogger();
    const tokens = createTokenStore(createTypedStorage(fakeStorageAreas(), log.logger));
    const responses = [
      problem(400, 'validation-failed', {
        detail: 'Internal server words',
        errors: [{ field: 'password', code: 'PASSWORD_COMMON' }],
      }),
      problem(429, 'rate-limited'),
      problem(409, 'consent-version-outdated', { currentVersions: { terms: 't2', privacy: 'p2' } }),
      json(500, { not: 'a problem' }),
    ];
    responses[1]?.headers.set('Retry-After', '42');
    const api = createApiClient({
      baseUrl: BASE,
      tokens,
      logger: log.logger,
      fetch: () => {
        const next = responses.shift();
        return next === undefined
          ? Promise.reject(new Error('no more responses'))
          : Promise.resolve(next);
      },
    });
    const go = () =>
      api.call({ method: 'POST', path: '/api/v1/auth/register', body: {}, auth: false }).then(
        () => {
          throw new Error('expected a failure');
        },
        (e: unknown) => e as AppError,
      );
    const validation = await go();
    expect(validation.code).toBe('VALIDATION_FAILED');
    expect(fieldErrors(validation)).toEqual({ password: 'PASSWORD_COMMON' });
    expect(validation.userMessage).not.toContain('Internal server words');
    const limited = await go();
    expect(limited.code).toBe('RATE_LIMITED');
    expect(limited.safeDetails['retryAfterSeconds']).toBe(42);
    const consent = await go();
    expect(consent.code).toBe('CONSENT_OUTDATED');
    expect(consent.safeDetails['termsVersion']).toBe('t2');
    expect((await go()).code).toBe('API_UNEXPECTED');
  });

  it('logs never contain tokens or request bodies', async () => {
    const { api, backend, log } = await setup();
    backend.expireAccess();
    await api.call({ method: 'GET', path: '/api/v1/me', schema: MeResponse });
    await api.call({
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'a@b.test', password: 'Hunter2-secret-pass' },
      auth: false,
    });
    const text = log.text();
    expect(text).not.toContain(access(1));
    expect(text).not.toContain(refreshToken(1));
    expect(text).not.toContain(refreshToken(2));
    expect(text).not.toContain('Hunter2-secret-pass');
  });
});
