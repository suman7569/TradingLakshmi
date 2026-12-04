// Step 4.6 review: one regression test per fixed finding (SECURITY_REVIEW_KITE.md K-1..K-8).
// Each test failed before its fix (output recorded in DEVELOPMENT_PROGRESS).
import { AppError } from '@ocl/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKiteClient } from '../../src/core/kite/kiteClient';
import { createKiteConnectionService, NO_LIVE_DATA_YET } from '../../src/core/kite/kiteConnection';
import { createKiteLoginService, KITE_SESSION_KEY } from '../../src/core/kite/kiteLogin';
import { createKiteSetupHandlers } from '../../src/core/kite/kiteSetupHandlers';
import { mapKiteError } from '../../src/core/kite/rest/errorMap';
import { parseInstrumentsCsv } from '../../src/core/kite/rest/instrumentsCsv';
import { createTokenBucket } from '../../src/core/kite/rest/tokenBucket';
import { createTypedStorage } from '../../src/core/storage/chromeStorage';
import { createVaultService } from '../../src/core/vault/vault';
import { KITE_CONFIG } from '../../src/config/kiteConfig';
import { fakeStorageAreas } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';
import { testVaultConfig } from '../fakes/vaultConfig.fake';
import { type MockKite, startMockKite } from './mockKiteServer';
import { testHttp } from './restConfig.fake';

const API_KEY = 'kitetestkey1234';
const API_SECRET = ['zq7', 'sec', 'ret', 'val', 'ue98', '76'].join('');
const PASS = 'four unrelated words here';
const REDIRECT = 'https://meifdjhfogjajeieamkoadpeigcaglpp.chromiumapp.org/';
const CTX = { sender: 'SIDE_PANEL' as const, id: 'x' };

let kite: MockKite;
beforeEach(async () => {
  kite = await startMockKite(API_KEY, API_SECRET);
});
afterEach(async () => {
  await kite.close();
});

async function setup(opts: { scheduleFails?: boolean } = {}) {
  const clock = { now: Date.parse('2026-11-29T05:00:00Z') };
  const areas = fakeStorageAreas();
  const log = captureLogger();
  const storage = createTypedStorage(areas, log.logger);
  const vault = createVaultService({
    storage,
    config: testVaultConfig({ autoLock: { idleMinutes: 240, maxHours: 100 } }),
    logger: log.logger,
    clock: () => clock.now,
  });
  const client = createKiteClient({ http: testHttp(kite.baseUrl, log.logger) });
  const connection = createKiteConnectionService({
    vault,
    storage,
    client,
    config: { expiresAtLocal: '06:00', timeZone: 'Asia/Kolkata', loginStateTtlSeconds: 60 },
    logger: log.logger,
    liveData: NO_LIVE_DATA_YET,
    indicator: { show: () => Promise.resolve() },
    alarm: {
      schedule: () =>
        opts.scheduleFails === true ? Promise.reject(new Error('alarms quota')) : Promise.resolve(),
      clear: () => Promise.resolve(),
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
    { apiKey: API_KEY, apiSecret: API_SECRET, passphrase: PASS },
    CTX,
  );
  const redirect = async () => {
    const { loginUrl } = await h['kite.login.prepare']({}, CTX);
    const state =
      new URLSearchParams(new URL(loginUrl).searchParams.get('redirect_params') ?? '').get(
        'state',
      ) ?? '';
    return `${REDIRECT}?${new URLSearchParams({ status: 'success', request_token: kite.issueRequestToken(), state }).toString()}`;
  };
  return { clock, storage, connection, h, redirect };
}

describe('K-1 no orphan access token', () => {
  it('commit fails after the exchange (alarm error) -> token removed AND invalidated at Kite, state not CONNECTED', async () => {
    const env = await setup({ scheduleFails: true });
    const finalUrl = await env.redirect();
    await expect(env.h['kite.login.complete']({ finalUrl }, CTX)).rejects.toBeDefined();
    expect(await env.storage.get(KITE_SESSION_KEY)).toBeUndefined();
    expect((await env.connection.status()).state).toBe('DISCONNECTED');
    expect(kite.seen.filter((q) => q.method === 'DELETE')).toHaveLength(1); // K-3: not left alive
  });

  it('a token found in a non-session state is removed by reconcile and never handed to REST calls', async () => {
    const env = await setup();
    await env.storage.set(KITE_SESSION_KEY, {
      v: 1,
      accessToken: 'orphanaccesstoken000',
      apiKey: API_KEY,
      kiteUserId: 'AB1234',
      loginAt: env.clock.now,
    });
    expect(await env.connection.activeSession()).toBeNull(); // DISCONNECTED: REST gets nothing
    await env.connection.status();
    expect(await env.storage.get(KITE_SESSION_KEY)).toBeUndefined();
  });

  it('a live session is handed to REST calls only in CONNECTED / ERROR', async () => {
    const env = await setup();
    await env.h['kite.login.complete']({ finalUrl: await env.redirect() }, CTX);
    expect(await env.connection.activeSession()).toMatchObject({ apiKey: API_KEY });
  });
});

describe('K-2 token bucket survives a backwards clock jump', () => {
  it('-1 h wall-clock correction does not block the bucket for an hour', async () => {
    vi.useFakeTimers({ now: 10_000_000 });
    try {
      const bucket = createTokenBucket('quote', { ratePerSecond: 1, burst: 1, maxQueue: 5 });
      await bucket.acquire();
      vi.setSystemTime(10_000_000 - 3_600_000); // NTP / manual correction
      const start = Date.now();
      let at = -1;
      const p = bucket.acquire().then(() => {
        at = Date.now() - start;
      });
      await vi.advanceTimersByTimeAsync(2000);
      await p;
      expect(at).toBeLessThanOrEqual(1000);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('K-4 login state consumed atomically', () => {
  it('two concurrent completes with the same redirect: exactly one exchange reaches Kite', async () => {
    const env = await setup();
    const finalUrl = await env.redirect();
    const results = await Promise.allSettled([
      env.h['kite.login.complete']({ finalUrl }, CTX),
      env.h['kite.login.complete']({ finalUrl }, CTX),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(kite.seen.filter((q) => q.method === 'POST')).toHaveLength(1);
  });
});

describe('K-6 CSV: no silent truncation, no empty-as-zero', () => {
  const cols = KITE_CONFIG.rest.instruments.columns;
  const head = cols.join(',');
  it('an unterminated quote fails the whole dump instead of swallowing the rest', () => {
    const text = `${head}\n1,2,A,"broken,0,,0,0.05,1,EQ,NSE,NSE\n3,4,B,b,0,,0,0.05,1,EQ,NSE,NSE\n`;
    expect(() => parseInstrumentsCsv(text, cols)).toThrow(AppError);
  });
  it('empty or non-decimal numbers are bad rows, not 0', () => {
    const text = [
      head,
      '1,2,EMPTYLOT,x,0,,0,0.05,,EQ,NSE,NSE',
      '3,4,HEX,x,0x10,,0,0.05,1,EQ,NSE,NSE',
      '5,6,OK,x,10.5,,0,0.05,1,EQ,NSE,NSE',
    ].join('\n');
    const r = parseInstrumentsCsv(text, cols);
    expect(r.rows.map((x) => x.tradingsymbol)).toEqual(['OK']);
    expect(r.badRows).toBe(2);
  });
});

describe('K-7 TokenException with any status ends the session (except the login exchange)', () => {
  it('maps to KITE_SESSION_EXPIRED', () => {
    for (const status of [400, 403, 200, 500])
      expect(
        mapKiteError({ method: 'GET', route: '/quote', status, errorType: 'TokenException' }),
      ).toBe('KITE_SESSION_EXPIRED');
    expect(
      mapKiteError({
        method: 'POST',
        route: '/session/token',
        status: 403,
        errorType: 'TokenException',
      }),
    ).toBe('KITE_TOKEN_REJECTED');
  });
});
