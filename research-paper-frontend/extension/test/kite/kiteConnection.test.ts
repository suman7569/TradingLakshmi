// Step 4.3: connection lifecycle in the service worker against a local MOCK Kite server (never real
// Kite): expiry by TokenException/403 and by the daily time, disconnect (local first + DELETE
// /session/token), forget (vault), reconcile after restart / auto-lock, badge, no token leaks.
import { isAppError, type KiteStatus } from '@ocl/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createKiteClient } from '../../src/core/kite/kiteClient';
import { mapKiteError } from '../../src/core/kite/rest/errorMap';
import {
  createKiteConnectionService,
  KITE_STATUS_KEY,
  type LiveDataControl,
} from '../../src/core/kite/kiteConnection';
import { createKiteLoginService, KITE_SESSION_KEY } from '../../src/core/kite/kiteLogin';
import { createKiteSetupHandlers } from '../../src/core/kite/kiteSetupHandlers';
import { badgeFor } from '../../src/core/kite/statusBadge';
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
const CTX = { sender: 'SIDE_PANEL' as const, id: 'x' };
// 29 Nov 2026 10:00 IST (04:30 UTC); next 06:00 IST = 30 Nov 00:30 UTC
const T0 = Date.parse('2026-11-29T04:30:00Z');
const NEXT_EXPIRY = Date.parse('2026-11-30T00:30:00Z');

let kite: MockKite;
beforeEach(async () => {
  kite = await startMockKite(API_KEY, API_SECRET);
});
afterEach(async () => {
  await kite.close();
});

async function setup(opts: { gemini?: boolean; ttlSeconds?: number; realAutoLock?: boolean } = {}) {
  const clock = { now: T0 };
  const areas = fakeStorageAreas();
  const log = captureLogger();
  const storage = createTypedStorage(areas, log.logger);
  const vault = createVaultService({
    storage,
    // Long auto-lock by default so clock jumps test Kite expiry alone; realAutoLock uses the
    // production limits (60 min idle / 12 h) to test both together.
    config:
      opts.realAutoLock === true
        ? testVaultConfig()
        : testVaultConfig({ autoLock: { idleMinutes: 10_000, maxHours: 1_000 } }),
    logger: log.logger,
    clock: () => clock.now,
  });
  const client = createKiteClient({ http: testHttp(kite.baseUrl, log.logger) });
  const stops: string[] = [];
  const liveData: LiveDataControl = {
    stop: (reason) => {
      stops.push(reason);
      return Promise.resolve();
    },
  };
  const shown: KiteStatus[] = [];
  const alarms: (number | 'cleared')[] = [];
  const connection = createKiteConnectionService({
    vault,
    storage,
    client,
    config: {
      expiresAtLocal: '06:00',
      timeZone: 'Asia/Kolkata',
      loginStateTtlSeconds: opts.ttlSeconds ?? 600,
    },
    logger: log.logger,
    liveData,
    indicator: {
      show: (s) => {
        shown.push(s);
        return Promise.resolve();
      },
    },
    alarm: {
      schedule: (at) => {
        alarms.push(at);
        return Promise.resolve();
      },
      clear: () => {
        alarms.push('cleared');
        return Promise.resolve();
      },
    },
    clock: () => clock.now,
  });
  const login = createKiteLoginService({
    vault,
    storage,
    client,
    config: {
      loginUrl: 'https://kite.zerodha.com/connect/login',
      stateTtlSeconds: 600,
      redirectUrl: REDIRECT,
    },
    logger: log.logger,
    clock: () => clock.now,
  });
  const h = createKiteSetupHandlers({ vault, login, connection, logger: log.logger });
  await h['kite.saveCredentials'](
    { apiKey: API_KEY, apiSecret: API_SECRET, passphrase: PASSPHRASE },
    CTX,
  );
  if (opts.gemini === true) await vault.putSecret('gemini', { apiKey: 'geminitestkey123' });

  /** Full UI path: prepare -> (Kite login window) -> complete. */
  const connect = async (): Promise<KiteStatus> => {
    const { loginUrl } = await h['kite.login.prepare']({}, CTX);
    const state =
      new URLSearchParams(new URL(loginUrl).searchParams.get('redirect_params') ?? '').get(
        'state',
      ) ?? '';
    const params = new URLSearchParams({
      status: 'success',
      request_token: kite.issueRequestToken(),
      state,
    });
    return h['kite.login.complete']({ finalUrl: `${REDIRECT}?${params.toString()}` }, CTX);
  };
  return { clock, areas, log, storage, vault, connection, h, connect, stops, shown, alarms };
}

/** Last status the badge indicator received (fails clearly if none). */
const lastShown = (env: Awaited<ReturnType<typeof setup>>): KiteStatus => {
  const last = env.shown.at(-1);
  if (last === undefined) throw new Error('indicator never updated');
  return last;
};

const expectNoTokenLeak = (env: Awaited<ReturnType<typeof setup>>): void => {
  const logs = env.log.text();
  expect(logs).not.toContain(MOCK_ACCESS_TOKEN);
  expect(logs).not.toContain(API_SECRET);
  expect(JSON.stringify(env.shown)).not.toContain(MOCK_ACCESS_TOKEN);
  expect(JSON.stringify(env.shown)).not.toContain(MOCK_USER_ID); // pages get the masked id only
};

describe('lifecycle', () => {
  it('setup -> DISCONNECTED; connect -> CONNECTED with the daily expiry alarm', async () => {
    const env = await setup();
    expect((await env.h['kite.status']({}, CTX)).state).toBe('DISCONNECTED');
    const s = await env.connect();
    expect(s).toMatchObject({
      state: 'CONNECTED',
      userIdMasked: 'AB••34',
      shortName: 'Asha',
      vaultUnlocked: true,
      expiresAt: NEXT_EXPIRY,
      staleSince: null,
      reason: null,
    });
    expect(env.alarms).toContain(NEXT_EXPIRY);
    expect(env.shown.at(-1)?.state).toBe('CONNECTED');
    expectNoTokenLeak(env);
  });

  it('a second Connect while CONNECTED is refused (illegal transition)', async () => {
    const env = await setup();
    await env.connect();
    await expect(env.h['kite.login.prepare']({}, CTX)).rejects.toSatisfy((e) =>
      isAppError(e, 'KITE_STATE_CONFLICT'),
    );
    expect((await env.connection.status()).state).toBe('CONNECTED');
    expect(env.log.text()).toContain('kite: illegal transition refused');
  });

  it('login window closed -> kite.login.cancel -> DISCONNECTED (reason LOGIN_FAILED)', async () => {
    const env = await setup();
    await env.h['kite.login.prepare']({}, CTX);
    expect((await env.connection.status()).state).toBe('CONNECTING');
    const s = await env.h['kite.login.cancel']({}, CTX);
    expect(s).toMatchObject({ state: 'DISCONNECTED', reason: 'LOGIN_FAILED' });
  });

  it('a failed exchange (bad redirect) -> DISCONNECTED', async () => {
    const env = await setup();
    await env.h['kite.login.prepare']({}, CTX);
    await expect(
      env.h['kite.login.complete']({ finalUrl: `${REDIRECT}?status=cancelled` }, CTX),
    ).rejects.toSatisfy((e) => isAppError(e, 'KITE_LOGIN_FAILED'));
    expect((await env.connection.status()).state).toBe('DISCONNECTED');
  });

  it('an abandoned login (side panel closed) times out -> DISCONNECTED on the next status', async () => {
    const env = await setup({ ttlSeconds: 60 });
    await env.h['kite.login.prepare']({}, CTX);
    env.clock.now += 61_000;
    expect(await env.connection.status()).toMatchObject({
      state: 'DISCONNECTED',
      reason: 'LOGIN_FAILED',
    });
  });

  it('a login that completes after the attempt ended leaves no token behind', async () => {
    const env = await setup();
    const { loginUrl } = await env.h['kite.login.prepare']({}, CTX);
    await env.h['kite.login.cancel']({}, CTX); // e.g. timed out / cancelled meanwhile
    const state =
      new URLSearchParams(new URL(loginUrl).searchParams.get('redirect_params') ?? '').get(
        'state',
      ) ?? '';
    // the state was consumed by cancel -> complete fails; no session either way
    await expect(
      env.h['kite.login.complete'](
        {
          finalUrl: `${REDIRECT}?status=success&request_token=${kite.issueRequestToken()}&state=${state}`,
        },
        CTX,
      ),
    ).rejects.toBeDefined();
    expect(await env.storage.get(KITE_SESSION_KEY)).toBeUndefined();
  });
});

describe('expiry detection', () => {
  it('Kite answers TokenException/403 (6 AM flush or logout elsewhere) -> EXPIRED', async () => {
    const env = await setup();
    await env.connect();
    env.clock.now += 3_600_000;
    kite.flushSessions();
    const s = await env.h['kite.checkConnection']({}, CTX);
    expect(s).toMatchObject({
      state: 'EXPIRED',
      reason: 'TOKEN_REJECTED',
      userIdMasked: 'AB••34', // kept for "Reconnect as ..."
      expiresAt: null,
      staleSince: env.clock.now, // UI keeps the last data, marked stale from now
    });
    expect(env.stops).toEqual(['EXPIRED']); // live data stopped
    expect(await env.storage.get(KITE_SESSION_KEY)).toBeUndefined(); // token wiped
    expect(env.alarms.at(-1)).toBe('cleared');
    expect(badgeFor(lastShown(env)).text).toBe('EXP');
    expectNoTokenLeak(env);
  });

  it('a second expiry signal changes nothing (idempotent) and nothing retries with the dead token', async () => {
    const env = await setup();
    await env.connect();
    kite.flushSessions();
    await env.h['kite.checkConnection']({}, CTX);
    const calls = kite.seen.length;
    const again = await env.connection.reportKiteError(
      new (await import('@ocl/shared')).AppError('KITE_SESSION_EXPIRED'),
    );
    expect(again.state).toBe('EXPIRED');
    expect(env.stops).toEqual(['EXPIRED']);
    expect(kite.seen.length).toBe(calls); // no silent retry
    await expect(env.h['kite.checkConnection']({}, CTX)).rejects.toSatisfy((e) =>
      isAppError(e, 'KITE_STATE_CONFLICT'),
    );
  });

  it('the daily expiry time passes (alarm) -> EXPIRED without any Kite call', async () => {
    const env = await setup();
    await env.connect();
    const calls = kite.seen.length;
    env.clock.now = NEXT_EXPIRY - 1000;
    expect((await env.connection.onExpiryAlarm()).state).toBe('CONNECTED'); // early wake-up
    env.clock.now = NEXT_EXPIRY;
    const s = await env.connection.onExpiryAlarm();
    expect(s).toMatchObject({ state: 'EXPIRED', reason: 'DAILY_EXPIRY', staleSince: NEXT_EXPIRY });
    expect(kite.seen.length).toBe(calls);
    expect(await env.storage.get(KITE_SESSION_KEY)).toBeUndefined();
    expect(env.stops).toEqual(['EXPIRED']);
  });

  it('a missed alarm (worker asleep) is caught by the next status read', async () => {
    const env = await setup();
    await env.connect();
    env.clock.now = NEXT_EXPIRY + 3_600_000;
    expect((await env.h['kite.status']({}, CTX)).state).toBe('EXPIRED');
  });

  it('overnight the vault also auto-locks: LOCKED wins, but the reason and stale mark stay', async () => {
    const env = await setup({ realAutoLock: true });
    await env.connect();
    env.clock.now = NEXT_EXPIRY + 60_000;
    expect(await env.connection.onExpiryAlarm()).toMatchObject({
      state: 'LOCKED',
      vaultUnlocked: false,
      reason: 'DAILY_EXPIRY',
      staleSince: NEXT_EXPIRY + 60_000,
    });
    expect(await env.storage.get(KITE_SESSION_KEY)).toBeUndefined();
    // unlock -> DISCONNECTED (still stale) -> connect works
    await env.h['vault.unlock']({ passphrase: PASSPHRASE }, CTX);
    expect((await env.connection.status()).state).toBe('DISCONNECTED');
    expect((await env.connect()).state).toBe('CONNECTED');
  });

  it('one-click reconnect from EXPIRED -> CONNECTED again, stale mark cleared', async () => {
    const env = await setup();
    await env.connect();
    kite.flushSessions();
    await env.h['kite.checkConnection']({}, CTX);
    env.clock.now = NEXT_EXPIRY + 60_000; // next morning
    const s = await env.connect();
    expect(s).toMatchObject({
      state: 'CONNECTED',
      staleSince: null,
      reason: null,
      expiresAt: Date.parse('2026-12-01T00:30:00Z'),
    });
  });

  it('an unexpected Kite error -> ERROR; a later good check -> CONNECTED', async () => {
    const env = await setup();
    await env.connect();
    kite.failNextProfile(500, 'GeneralException');
    expect(await env.h['kite.checkConnection']({}, CTX)).toMatchObject({
      state: 'ERROR',
      reason: 'KITE_ERROR',
    });
    expect(badgeFor(lastShown(env)).text).toBe('ERR');
    expect((await env.h['kite.checkConnection']({}, CTX)).state).toBe('CONNECTED');
  });

  it('network trouble is not a Kite verdict: state kept, error shown', async () => {
    const env = await setup();
    await env.connect();
    kite.setOffline(true);
    await expect(env.h['kite.checkConnection']({}, CTX)).rejects.toSatisfy((e) =>
      isAppError(e, 'KITE_UNAVAILABLE'),
    );
    kite.setOffline(false);
    expect((await env.connection.status()).state).toBe('CONNECTED');
  });

  it('error mapping (KITE 5.4): 403 TokenException = expired, except on the login exchange', () => {
    const m = (method: 'GET' | 'POST', route: string, status: number, errorType: string) =>
      mapKiteError({ method, route, status, errorType });
    expect(m('GET', '/user/profile', 403, 'TokenException')).toBe('KITE_SESSION_EXPIRED');
    expect(m('GET', '/quote', 403, 'TokenException')).toBe('KITE_SESSION_EXPIRED');
    expect(m('POST', '/session/token', 403, 'TokenException')).toBe('KITE_TOKEN_REJECTED');
    expect(m('GET', '/user/profile', 403, 'PermissionException')).toBe('KITE_PERMISSION_DENIED');
    expect(m('GET', '/user/profile', 400, 'TokenException')).toBe('KITE_SESSION_EXPIRED'); // review K-7
  });
});

describe('disconnect', () => {
  it('local removal first, then DELETE /session/token with api_key + access_token', async () => {
    const env = await setup();
    await env.connect();
    const r = await env.h['kite.disconnect']({}, CTX);
    expect(r.remote).toBe('INVALIDATED');
    expect(r.status).toMatchObject({ state: 'DISCONNECTED', reason: 'USER_DISCONNECTED' });
    const del = kite.seen.find((q) => q.method === 'DELETE');
    expect(del?.path).toBe('/session/token');
    expect(del?.headers['x-kite-version']).toBe('3');
    expect(env.stops).toEqual(['DISCONNECTED']);
    expect(await env.storage.get(KITE_SESSION_KEY)).toBeUndefined();
    // the token is really dead at Kite now
    expect(kite.seen.filter((q) => q.method === 'DELETE')).toHaveLength(1);
    expectNoTokenLeak(env);
  });

  it('Kite unreachable: still disconnected locally, remote FAILED (shown, not blocking)', async () => {
    const env = await setup();
    await env.connect();
    kite.setOffline(true);
    const r = await env.h['kite.disconnect']({}, CTX);
    kite.setOffline(false);
    expect(r).toMatchObject({ remote: 'FAILED', status: { state: 'DISCONNECTED' } });
    expect(await env.storage.get(KITE_SESSION_KEY)).toBeUndefined();
  });

  it('from EXPIRED: nothing to invalidate; DISCONNECTED (NOT_NEEDED)', async () => {
    const env = await setup();
    await env.connect();
    kite.flushSessions();
    await env.h['kite.checkConnection']({}, CTX);
    const r = await env.h['kite.disconnect']({}, CTX);
    expect(r).toMatchObject({ remote: 'NOT_NEEDED', status: { state: 'DISCONNECTED' } });
    expect(kite.seen.some((q) => q.method === 'DELETE')).toBe(false);
  });

  it('when already disconnected: no-op; when locked: refused', async () => {
    const env = await setup();
    expect((await env.h['kite.disconnect']({}, CTX)).remote).toBe('NOT_NEEDED');
    await env.vault.lock();
    await expect(env.h['kite.disconnect']({}, CTX)).rejects.toSatisfy((e) =>
      isAppError(e, 'KITE_STATE_CONFLICT'),
    );
  });
});

describe('forget credentials', () => {
  it('connected -> disconnects, then wipes the vault (only Kite keys in it)', async () => {
    const env = await setup();
    await env.connect();
    const s = await env.h['kite.forget']({ confirm: 'FORGET' }, CTX);
    expect(s).toMatchObject({ state: 'NOT_CONFIGURED', userIdMasked: null, staleSince: null });
    expect(kite.seen.some((q) => q.method === 'DELETE')).toBe(true);
    expect((await env.vault.status()).exists).toBe(false);
    expect(env.areas.local.dump()).not.toContain('vault.kite');
    expect(badgeFor(s).text).toBe('');
  });

  it('keeps the vault (and the AI key) when another secret is stored; removes only Kite', async () => {
    const env = await setup({ gemini: true });
    await env.h['kite.forget']({ confirm: 'FORGET' }, CTX);
    expect((await env.vault.status()).exists).toBe(true);
    expect(await env.vault.hasSecret('kite')).toBe(false);
    expect(await env.vault.getSecret('gemini')).toEqual({ apiKey: 'geminitestkey123' });
    expect((await env.connection.status()).state).toBe('NOT_CONFIGURED');
  });

  it('a locked vault must be unlocked first (VAULT_LOCKED), keys untouched', async () => {
    const env = await setup();
    await env.vault.lock();
    await expect(env.h['kite.forget']({ confirm: 'FORGET' }, CTX)).rejects.toSatisfy((e) =>
      isAppError(e, 'VAULT_LOCKED'),
    );
    expect(await env.vault.hasSecret('kite')).toBe(true);
  });
});

describe('reconcile with the vault and browser restarts', () => {
  it('locking the vault: DISCONNECTED -> LOCKED; connect refused; unlock -> DISCONNECTED', async () => {
    const env = await setup();
    await env.vault.lock();
    expect((await env.connection.status()).state).toBe('LOCKED');
    expect(badgeFor(await env.connection.status()).text).toBe('LOCK');
    await expect(env.h['kite.login.prepare']({}, CTX)).rejects.toSatisfy((e) =>
      isAppError(e, 'VAULT_LOCKED'),
    );
    await env.h['vault.unlock']({ passphrase: PASSPHRASE }, CTX);
    expect((await env.connection.status()).state).toBe('DISCONNECTED');
  });

  it('locking the vault keeps a live session (CONNECTED, vault locked)', async () => {
    const env = await setup();
    await env.connect();
    await env.vault.lock();
    expect(await env.connection.status()).toMatchObject({
      state: 'CONNECTED',
      vaultUnlocked: false,
    });
  });

  it('browser restart clears storage.session -> no session, vault locked -> LOCKED', async () => {
    const env = await setup();
    await env.connect();
    env.areas.session.data.clear(); // what Chrome does on restart
    expect((await env.connection.status()).state).toBe('LOCKED');
  });

  it('a Step 4.2 session without a status record is adopted as CONNECTED', async () => {
    const env = await setup();
    await env.connect();
    await env.storage.remove(KITE_STATUS_KEY);
    expect(await env.connection.status()).toMatchObject({
      state: 'CONNECTED',
      expiresAt: NEXT_EXPIRY,
    });
  });

  it('keys removed underneath (storage cleared) -> NOT_CONFIGURED, session dropped', async () => {
    const env = await setup();
    await env.connect();
    env.areas.local.data.clear();
    expect((await env.connection.status()).state).toBe('NOT_CONFIGURED');
    expect(await env.storage.get(KITE_SESSION_KEY)).toBeUndefined();
  });
});

describe('badge (KITE-08)', () => {
  const s = (state: KiteStatus['state'], vaultUnlocked = true): KiteStatus => ({
    state,
    since: 0,
    userIdMasked: null,
    shortName: null,
    vaultUnlocked,
    expiresAt: null,
    staleSince: null,
    reason: null,
  });
  it('maps every state to short text, a colour and words in the tooltip', () => {
    const texts = {
      NOT_CONFIGURED: '',
      LOCKED: 'LOCK',
      DISCONNECTED: 'OFF',
      CONNECTING: '...',
      CONNECTED: 'ON',
      EXPIRED: 'EXP',
      ERROR: 'ERR',
    } as const;
    for (const [state, text] of Object.entries(texts)) {
      const b = badgeFor(s(state as KiteStatus['state']));
      expect(b.text).toBe(text);
      expect(b.text.length).toBeLessThanOrEqual(4);
      expect(b.color).toMatch(/^#[0-9A-F]{6}$/);
      expect(b.title).toMatch(/^Option Chain Learning Tool - /);
    }
    expect(badgeFor(s('CONNECTED', false)).title).toContain('vault locked');
  });
});
