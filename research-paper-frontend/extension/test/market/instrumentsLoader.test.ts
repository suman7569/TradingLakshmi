// Step 5.1: the service-worker orchestration of the daily instruments load - due/not due by the
// configured time and zone, "connect Kite first", all exchanges -> atomic active-date switch,
// resume after a failure (only the remaining exchanges are fetched again), safe retries, session
// end during a load (review K-5), retention, restart repair, progress events. Runs the real job code
// (as the Web Worker would) against a local MOCK Kite and an in-memory IndexedDB.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppError, isAppError } from '@ocl/shared';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KITE_CONFIG } from '../../src/config/kiteConfig';
import { openAppDb } from '../../src/core/idb/appDb';
import {
  ACTIVE_DATE_KEY,
  createInstrumentsLoader,
  INSTRUMENTS_DAILY_ALARM,
  INSTRUMENTS_RETRY_ALARM,
  INSTRUMENTS_STATUS_KEY,
  loadKey,
} from '../../src/core/market/instrumentsLoader';
import { runInstrumentsJob } from '../../src/core/market/instrumentsJob';
import { createTypedStorage } from '../../src/core/storage/chromeStorage';
import { fakeStorageAreas } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';
import {
  kiteError,
  MARKET_API_KEY,
  MARKET_TOKEN,
  type MockMarket,
  startMockMarket,
} from '../kite/mockKiteMarket';

const FIX = join(__dirname, '../fixtures/instruments');
const csv = (ex: string): string => readFileSync(join(FIX, `${ex}.csv`), 'utf8');
// 30 Nov 2026 09:00 IST = 03:30 UTC (after the 08:30 IST refresh time)
const T_0900 = Date.parse('2026-11-30T03:30:00Z');
const T_0700 = Date.parse('2026-11-30T01:30:00Z');

let kite: MockMarket;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  kite = await startMockMarket();
  for (const ex of ['NSE', 'BSE', 'NFO', 'BFO'])
    kite.on(`GET /instruments/${ex}`, { status: 200, text: csv(ex) });
});
afterEach(async () => {
  await kite.close();
});

function setup(opts: { now?: number; connected?: boolean } = {}) {
  const clock = { now: opts.now ?? T_0900 };
  const areas = fakeStorageAreas();
  const log = captureLogger();
  const storage = createTypedStorage(areas, log.logger);
  let session: { apiKey: string; accessToken: string; loginAt: number } | null =
    opts.connected === false
      ? null
      : { apiKey: MARKET_API_KEY, accessToken: MARKET_TOKEN, loginAt: 1 };
  const reported: string[] = [];
  const alarms = new Map<string, number>();
  let tokens = 0;
  const jobs: string[] = [];
  const make = () =>
    createInstrumentsLoader({
      storage,
      openDb: () => openAppDb(log.logger),
      session: () => Promise.resolve(session),
      reportKiteError: (e: AppError) => {
        reported.push(e.code);
        return Promise.resolve();
      },
      acquireToken: () => {
        tokens++;
        return Promise.resolve();
      },
      runExchange: (job) => {
        jobs.push(job.exchange);
        return runInstrumentsJob(job, {
          fetch: (i, init) => fetch(i, init),
          openDb: () => openAppDb(log.logger),
          onProgress: () => undefined,
          logger: log.logger,
          offMainThread: false,
        });
      },
      alarms: {
        schedule: (name, at) => {
          alarms.set(name, at);
          return Promise.resolve();
        },
        clear: (name) => {
          alarms.delete(name);
          return Promise.resolve();
        },
      },
      config: {
        baseUrl: kite.baseUrl,
        exchanges: KITE_CONFIG.instruments.exchanges,
        fetchAfterLocal: '08:30',
        timeZone: 'Asia/Kolkata',
        keepDays: 2,
        maxDownloadBytes: 10_000_000,
        maxCsvBytes: 10_000_000,
        batchRows: 5,
        retryMinutes: 15,
        stallSeconds: 180,
        timeoutMs: 5000,
        columns: KITE_CONFIG.rest.instruments.columns,
        retry: { baseMs: 1, capMs: 2, maxAttempts: 3 },
      },
      logger: log.logger,
      clock: () => clock.now,
      random: () => 0,
      sleep: () => Promise.resolve(),
    });
  const loader = make();
  return {
    clock,
    areas,
    log,
    storage,
    loader,
    make,
    reported,
    alarms,
    jobs,
    tokens: () => tokens,
    setSession: (s: typeof session) => {
      session = s;
    },
  };
}

const meta = async (key: string) => {
  const db = await openAppDb(captureLogger().logger);
  const v = (await db.get('meta', key))?.value;
  db.close();
  return v;
};
const rowCount = async (date?: string) => {
  const db = await openAppDb(captureLogger().logger);
  const all = await db.getAll('instruments');
  db.close();
  return date === undefined ? all.length : all.filter((r) => r.tradingDate === date).length;
};

describe('first load', () => {
  it('not connected -> NEEDS_KITE ("connect Kite first"), nothing fetched; connecting starts it', async () => {
    const env = setup({ connected: false });
    const s = await env.loader.maybeRun({ reason: 'startup' });
    expect(s).toMatchObject({ state: 'NEEDS_KITE', activeDate: null, targetDate: '2026-11-30' });
    expect(kite.seen).toHaveLength(0);
    env.setSession({ apiKey: MARKET_API_KEY, accessToken: MARKET_TOKEN, loginAt: 1 });
    expect((await env.loader.onKiteConnected()).state).toBe('RUNNING');
    await env.loader.whenIdle();
    const done = await env.loader.status();
    expect(done).toMatchObject({ state: 'DONE', activeDate: '2026-11-30', error: null });
    expect(done.exchanges.map((e) => [e.exchange, e.state, e.rows, e.badRows])).toEqual([
      ['NSE', 'DONE', 7, 3],
      ['BSE', 'DONE', 3, 1],
      ['NFO', 'DONE', 12, 4],
      ['BFO', 'DONE', 4, 1],
    ]);
    expect(await rowCount('2026-11-30')).toBe(26);
    expect(await meta(ACTIVE_DATE_KEY)).toBe('2026-11-30');
    expect(env.tokens()).toBe(4); // one rate-limit token per exchange request
    expect(env.alarms.get(INSTRUMENTS_DAILY_ALARM)).toBe(Date.parse('2026-12-01T03:00:00Z')); // next 08:30 IST
    // skipped rows logged by reason only
    expect(env.log.text()).toContain('duplicate-instrument_token');
    expect(env.log.text()).not.toContain('HEXSTRIKE');
  });
});

describe('when is a load due (refresh when the date changes)', () => {
  it('same day after the refresh time: not due again (no request); next day: due', async () => {
    const env = setup();
    await env.loader.maybeRun({ reason: 't' });
    await env.loader.whenIdle();
    const before = kite.seen.length;
    expect((await env.loader.maybeRun({ reason: 'alarm' })).state).toBe('DONE');
    expect(kite.seen.length).toBe(before);
    env.clock.now += 24 * 3_600_000; // next day 09:00 IST
    expect((await env.loader.onAlarm(INSTRUMENTS_DAILY_ALARM))?.state).toBe('RUNNING');
    await env.loader.whenIdle();
    expect(await meta(ACTIVE_DATE_KEY)).toBe('2026-12-01');
  });

  it('a list loaded before 08:30 is refreshed once after 08:30 the same day', async () => {
    const env = setup({ now: T_0700 });
    await env.loader.maybeRun({ reason: 't' });
    await env.loader.whenIdle();
    env.clock.now = T_0700 + 30 * 60_000; // 07:30: still not due
    expect((await env.loader.maybeRun({ reason: 't' })).state).toBe('DONE');
    env.clock.now = T_0900; // after 08:30
    expect((await env.loader.maybeRun({ reason: 't' })).state).toBe('RUNNING');
    await env.loader.whenIdle();
    expect((await env.loader.maybeRun({ reason: 't' })).state).toBe('DONE');
  });

  it('force = download again even when not due', async () => {
    const env = setup();
    await env.loader.maybeRun({ reason: 't' });
    await env.loader.whenIdle();
    expect((await env.loader.maybeRun({ reason: 'user', force: true })).state).toBe('RUNNING');
    await env.loader.whenIdle();
    expect(env.jobs).toHaveLength(8);
  });
});

describe('failure, retry and RESUME', () => {
  it('retryable 503 is retried with backoff inside the run', async () => {
    kite.on('GET /instruments/NFO', [
      kiteError(503, 'NetworkException'),
      { status: 200, text: csv('NFO') },
    ]);
    const env = setup();
    await env.loader.maybeRun({ reason: 't' });
    await env.loader.whenIdle();
    expect((await env.loader.status()).state).toBe('DONE');
    expect(kite.count('GET /instruments/NFO')).toBe(2);
  });

  it('a hard failure keeps the OLD list active, schedules a retry, and the retry fetches ONLY the remaining exchanges', async () => {
    const env = setup();
    await env.loader.maybeRun({ reason: 't' });
    await env.loader.whenIdle();
    env.clock.now += 24 * 3_600_000; // next day
    kite.on('GET /instruments/NFO', kiteError(500, 'GeneralException'));
    await env.loader.maybeRun({ reason: 't' });
    await env.loader.whenIdle();
    const failed = await env.loader.status();
    expect(failed).toMatchObject({
      state: 'FAILED',
      error: 'KITE_SERVER_ERROR',
      activeDate: '2026-11-30',
    });
    expect(failed.exchanges.map((e) => e.state)).toEqual(['DONE', 'DONE', 'FAILED', 'PENDING']);
    expect(env.alarms.get(INSTRUMENTS_RETRY_ALARM)).toBe(env.clock.now + 15 * 60_000);
    expect(await meta(ACTIVE_DATE_KEY)).toBe('2026-11-30'); // not switched to a half list
    expect(env.reported).toEqual(['KITE_SERVER_ERROR']); // Kite fault -> connection ERROR
    const seen = kite.seen.length;
    kite.on('GET /instruments/NFO', { status: 200, text: csv('NFO') });
    await env.loader.onAlarm(INSTRUMENTS_RETRY_ALARM);
    await env.loader.whenIdle();
    expect(kite.seen.slice(seen).map((r) => r.path)).toEqual([
      '/instruments/NFO',
      '/instruments/BFO',
    ]);
    expect(await meta(ACTIVE_DATE_KEY)).toBe('2026-12-01');
    expect((await env.loader.status()).state).toBe('DONE');
  });

  it('the worker was stopped mid-run (browser/worker restart): status repairs RUNNING -> resumable FAILED', async () => {
    const env = setup();
    await env.storage.set(INSTRUMENTS_STATUS_KEY, {
      status: {
        state: 'RUNNING',
        activeDate: null,
        targetDate: '2026-11-30',
        exchanges: [],
        error: null,
        nextAttemptAt: null,
        updatedAt: 0,
      },
      job: { id: '0193a1b2-0000-7000-8000-00000000000a', loginAt: 1, lastProgressAt: 0 },
    });
    const restarted = env.make(); // new service-worker instance
    expect(await restarted.status()).toMatchObject({ state: 'FAILED', error: 'KITE_TIMEOUT' });
    expect(env.alarms.has(INSTRUMENTS_RETRY_ALARM)).toBe(true);
    await restarted.maybeRun({ reason: 'retry' });
    await restarted.whenIdle();
    expect((await restarted.status()).state).toBe('DONE');
  });

  it('session expired (403 Token) during the load -> NEEDS_KITE, reported once; no retry storm', async () => {
    kite.on('GET /instruments/BSE', kiteError(403, 'TokenException'));
    const env = setup();
    await env.loader.maybeRun({ reason: 't' });
    await env.loader.whenIdle();
    expect(await env.loader.status()).toMatchObject({
      state: 'NEEDS_KITE',
      error: 'KITE_SESSION_EXPIRED',
    });
    expect(env.reported).toEqual(['KITE_SESSION_EXPIRED']);
    expect(kite.count('GET /instruments/BSE')).toBe(1);
  });

  it('review K-5: a 403 from an OLD session does not end a NEW one', async () => {
    const env = setup();
    kite.on('GET /instruments/NSE', () => {
      env.setSession({ apiKey: MARKET_API_KEY, accessToken: MARKET_TOKEN, loginAt: 2 }); // user reconnected meanwhile
      return kiteError(403, 'TokenException');
    });
    await env.loader.maybeRun({ reason: 't' });
    await env.loader.whenIdle();
    expect(env.reported).toEqual([]); // not reported against the new session
  });

  it('a stale progress event (older job) is ignored', async () => {
    const env = setup();
    await env.loader.onProgress({
      jobId: '0193a1b2-0000-7000-8000-0000000000ff',
      exchange: 'NSE',
      rows: 5,
      badRows: 0,
      bytes: 9,
      totalBytes: null,
    });
    expect((await env.loader.status()).exchanges).toEqual([]);
  });
});

describe('retention (keepDays = 2)', () => {
  it('after three daily loads only the newest two dates remain (rows and meta)', async () => {
    const env = setup();
    for (let d = 0; d < 3; d++) {
      await env.loader.maybeRun({ reason: 't' });
      await env.loader.whenIdle();
      env.clock.now += 24 * 3_600_000;
    }
    expect(await rowCount('2026-11-30')).toBe(0);
    expect(await rowCount('2026-12-01')).toBe(26);
    expect(await rowCount('2026-12-02')).toBe(26);
    expect(await meta(loadKey('2026-11-30'))).toBeUndefined();
    expect(await meta(ACTIVE_DATE_KEY)).toBe('2026-12-02');
  });
});

describe('contract', () => {
  it('offscreen job message: from the service worker only, sensitive (carries the token)', async () => {
    const { marketMessages } = await import('@ocl/shared');
    expect(marketMessages['offscreen.instruments.run'].from).toEqual(['SERVICE_WORKER']);
    expect(marketMessages['offscreen.instruments.run'].sensitive).toBe(true);
    expect(marketMessages['market.instruments.progress'].from).toEqual(['OFFSCREEN']);
    expect(isAppError(new Error('x'), 'INTERNAL')).toBe(false);
  });
});
