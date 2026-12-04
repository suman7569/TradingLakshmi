// Step 4.2: Kite login + token exchange against a local MOCK Kite server (never real Kite).
// Cases: success; wrong secret (checksum rejected); user cancels; malformed redirect; status=error;
// network failure; plus state checks (mismatch, replay, expiry) and no-leak checks.
import { createHash } from 'node:crypto';
import { isAppError } from '@ocl/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createKiteClient, type FetchLike, kiteChecksum } from '../../src/core/kite/kiteClient';
import {
  createKiteLoginService,
  KITE_LOGIN_STATE_KEY,
  KITE_SESSION_KEY,
  maskKiteUserId,
} from '../../src/core/kite/kiteLogin';
import { createTypedStorage } from '../../src/core/storage/chromeStorage';
import { createVaultService } from '../../src/core/vault/vault';
import { fakeStorageAreas } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';
import { testVaultConfig } from '../fakes/vaultConfig.fake';
import { testHttp } from './restConfig.fake';
import { MOCK_ACCESS_TOKEN, MOCK_USER_ID, type MockKite, startMockKite } from './mockKiteServer';

const API_KEY = 'kitetestkey1234';
const API_SECRET = ['kite', 'test', 'secret', 'value', '9876'].join('');
const PASSPHRASE = 'four unrelated words here';
const REDIRECT = 'https://meifdjhfogjajeieamkoadpeigcaglpp.chromiumapp.org/';
const LOGIN_URL = 'https://kite.zerodha.com/connect/login';

let kite: MockKite;
let now = 1_700_000_000_000;

beforeEach(async () => {
  kite = await startMockKite(API_KEY, API_SECRET);
  now = 1_700_000_000_000;
});
afterEach(async () => {
  await kite.close();
});

async function setup(options: { secret?: string; baseUrl?: string; lock?: boolean } = {}) {
  const areas = fakeStorageAreas();
  const log = captureLogger();
  const storage = createTypedStorage(areas, log.logger);
  const vault = createVaultService({ storage, config: testVaultConfig(), logger: log.logger });
  await vault.createVault(PASSPHRASE);
  await vault.putSecret('kite', { apiKey: API_KEY, apiSecret: options.secret ?? API_SECRET });
  if (options.lock === true) await vault.lock();
  const urls: string[] = [];
  const recordingFetch: FetchLike = (input, init) => {
    urls.push(input);
    return fetch(input, init);
  };
  const login = createKiteLoginService({
    vault,
    storage,
    client: createKiteClient({
      http: testHttp(options.baseUrl ?? kite.baseUrl, log.logger, { fetch: recordingFetch }),
    }),
    config: { loginUrl: LOGIN_URL, stateTtlSeconds: 600, redirectUrl: REDIRECT },
    logger: log.logger,
    clock: () => now,
  });
  return { areas, log, storage, vault, login, urls };
}

/** What Kite's login window would redirect to after a successful login. */
async function redirectFor(
  login: Awaited<ReturnType<typeof setup>>['login'],
  extra: Record<string, string> = {},
) {
  const { loginUrl } = await login.prepare();
  const state =
    new URLSearchParams(new URL(loginUrl).searchParams.get('redirect_params') ?? '').get('state') ??
    '';
  const params = new URLSearchParams({
    action: 'login',
    type: 'login',
    status: 'success',
    request_token: kite.issueRequestToken(),
    state,
    ...extra,
  });
  return { loginUrl, finalUrl: `${REDIRECT}?${params.toString()}`, state };
}

describe('checksum (EF-A, verified formula)', () => {
  it('equals hex SHA-256 of api_key + request_token + api_secret', async () => {
    const expected = createHash('sha256').update(`${API_KEY}req123${API_SECRET}`).digest('hex');
    expect(await kiteChecksum(API_KEY, 'req123', API_SECRET)).toBe(expected);
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('Kite login against the mock server', () => {
  it('success: official login URL, checksum, form POST with X-Kite-Version 3, profile check, masked id', async () => {
    const { login, areas, log, urls } = await setup();
    const { loginUrl, finalUrl } = await redirectFor(login);

    const url = new URL(loginUrl);
    expect(`${url.origin}${url.pathname}`).toBe(LOGIN_URL);
    expect(url.searchParams.get('v')).toBe('3');
    expect(url.searchParams.get('api_key')).toBe(API_KEY);
    expect(url.searchParams.get('redirect_params')).toMatch(/^state=[A-Za-z0-9_-]{43}$/);
    expect(loginUrl).not.toContain(API_SECRET);

    const result = await login.complete(finalUrl);
    expect(result).toEqual({ connected: true, userIdMasked: 'AB••34', shortName: 'Asha' });

    const [exchange, profile] = kite.seen;
    expect(exchange?.method).toBe('POST');
    expect(exchange?.path).toBe('/session/token');
    expect(exchange?.headers['x-kite-version']).toBe('3');
    expect(exchange?.headers['content-type']).toContain('application/x-www-form-urlencoded');
    const form = new URLSearchParams(exchange?.body);
    expect([...form.keys()].sort()).toEqual(['api_key', 'checksum', 'request_token']);
    expect(form.has('api_secret')).toBe(false); // the secret itself never travels
    expect(profile?.path).toBe('/user/profile');
    expect(profile?.headers.authorization).toBe(`token ${API_KEY}:${MOCK_ACCESS_TOKEN}`);
    expect(urls.every((u) => u.startsWith(kite.baseUrl))).toBe(true); // never real Kite

    // Only the allow-listed session fields are stored (KITE 3.3); enctoken etc. are dropped.
    const session = areas.session.data.get(KITE_SESSION_KEY.key) as Record<string, unknown>;
    expect(Object.keys(session).sort()).toEqual([
      'accessToken',
      'apiKey',
      'kiteUserId',
      'loginAt',
      'v',
    ]);
    expect(session['kiteUserId']).toBe(MOCK_USER_ID);
    const everything = JSON.stringify([
      ...areas.local.data.entries(),
      ...areas.session.data.entries(),
    ]);
    expect(everything).not.toMatch(/enctoken|mockpublictoken|asha@example|Asha Example/);
    expect(areas.session.data.has(KITE_LOGIN_STATE_KEY.key)).toBe(false); // state consumed
    expect(log.text()).not.toMatch(
      new RegExp(`${API_SECRET}|${MOCK_ACCESS_TOKEN}|mockrequesttoken`),
    );
    expect(await login.status()).toMatchObject({ connected: true, userIdMasked: 'AB••34' });
  });

  it('wrong secret: Kite rejects the checksum -> KITE_TOKEN_REJECTED, nothing stored', async () => {
    const { login, areas } = await setup({ secret: 'notthesecret999' });
    const { finalUrl } = await redirectFor(login);
    await expect(login.complete(finalUrl)).rejects.toSatisfy((e) =>
      isAppError(e, 'KITE_TOKEN_REJECTED'),
    );
    expect(kite.seen.map((r) => r.path)).toEqual(['/session/token']); // no profile call
    expect(areas.session.data.has(KITE_SESSION_KEY.key)).toBe(false);
    expect((await login.status()).connected).toBe(false);
  });

  it('user cancels: the login window never returns -> no token exchange happens', async () => {
    // The side panel maps a rejected/empty launchWebAuthFlow to KITE_LOGIN_CANCELLED (component test);
    // the service only ever prepared a state, which expires unused.
    const { login, areas } = await setup();
    await login.prepare();
    expect(kite.seen).toHaveLength(0);
    expect(areas.session.data.has(KITE_SESSION_KEY.key)).toBe(false);
    now += 601_000;
    const later = await redirectFor(login); // a new attempt still works
    expect((await login.complete(later.finalUrl)).connected).toBe(true);
  });

  it.each([
    ['not a URL at all', 'not a url', 'malformed-url'],
    [
      'another site',
      'https://evil.example/?status=success&request_token=abcdef123&state=x',
      'wrong-redirect',
    ],
    [
      'other path on our redirect host',
      `${REDIRECT}evil?status=success&request_token=abcdef123`,
      'wrong-redirect',
    ],
    ['no request_token', `${REDIRECT}?status=success`, 'bad-request-token'],
    [
      'request_token with odd characters',
      `${REDIRECT}?status=success&request_token=abc%27%3B--x`,
      'bad-request-token',
    ],
    ['no status', `${REDIRECT}?request_token=abcdef123`, 'missing-status'],
  ])(
    'malformed redirect (%s) -> KITE_LOGIN_FAILED without calling Kite',
    async (_label, finalUrl, reason) => {
      const { login } = await setup();
      await login.prepare();
      await expect(login.complete(finalUrl)).rejects.toSatisfy(
        (e) => isAppError(e, 'KITE_LOGIN_FAILED') && e.safeDetails['reason'] === reason,
      );
      expect(kite.seen).toHaveLength(0);
    },
  );

  it('status=error from Kite -> KITE_LOGIN_FAILED, no exchange', async () => {
    const { login } = await setup();
    const { finalUrl } = await redirectFor(login, { status: 'error' });
    await expect(login.complete(finalUrl)).rejects.toSatisfy(
      (e) => isAppError(e, 'KITE_LOGIN_FAILED') && e.safeDetails['reason'] === 'status-not-success',
    );
    expect(kite.seen).toHaveLength(0);
  });

  it('network failure -> KITE_UNAVAILABLE (retryable), nothing stored', async () => {
    const closed = await startMockKite(API_KEY, API_SECRET);
    const deadUrl = closed.baseUrl;
    await closed.close(); // nothing listens there any more
    const { login, areas } = await setup({ baseUrl: deadUrl });
    const { finalUrl } = await redirectFor(login);
    const error = await login.complete(finalUrl).catch((e: unknown) => e);
    expect(isAppError(error, 'KITE_UNAVAILABLE')).toBe(true);
    expect(areas.session.data.has(KITE_SESSION_KEY.key)).toBe(false);
  });

  it('state: a mismatch, a replay and an expired state are all refused', async () => {
    const { login } = await setup();
    const forged = await redirectFor(login, { state: 'A'.repeat(43) });
    await expect(login.complete(forged.finalUrl)).rejects.toSatisfy(
      (e) => isAppError(e, 'KITE_LOGIN_FAILED') && e.safeDetails['reason'] === 'state-mismatch',
    );

    const ok = await redirectFor(login);
    await login.complete(ok.finalUrl);
    await expect(login.complete(ok.finalUrl)).rejects.toSatisfy(
      (e) => isAppError(e, 'KITE_LOGIN_FAILED') && e.safeDetails['reason'] === 'state-mismatch', // single use
    );

    const old = await redirectFor(login);
    now += 601_000;
    await expect(login.complete(old.finalUrl)).rejects.toSatisfy(
      (e) => isAppError(e, 'KITE_LOGIN_FAILED') && e.safeDetails['reason'] === 'state-expired',
    );
  });

  it('a locked vault must be unlocked first; no vault -> set up first', async () => {
    const locked = await setup({ lock: true });
    await expect(locked.login.prepare()).rejects.toSatisfy((e) => isAppError(e, 'VAULT_LOCKED'));
    await locked.vault.unlock(PASSPHRASE);
    expect((await locked.login.prepare()).loginUrl).toContain('api_key=');

    const log = captureLogger();
    const storage = createTypedStorage(fakeStorageAreas(), log.logger);
    const empty = createKiteLoginService({
      vault: createVaultService({ storage, config: testVaultConfig(), logger: log.logger }),
      storage,
      client: createKiteClient({ http: testHttp(kite.baseUrl, log.logger) }),
      config: { loginUrl: LOGIN_URL, stateTtlSeconds: 600, redirectUrl: REDIRECT },
      logger: log.logger,
    });
    await expect(empty.prepare()).rejects.toSatisfy((e) => isAppError(e, 'KITE_NOT_SET_UP'));
  });

  it('masks the Kite user id', () => {
    expect(maskKiteUserId('AB1234')).toBe('AB••34');
    expect(maskKiteUserId('XYZ')).toBe('•••');
  });
});
