// Step 4.4: Kite REST client against a scriptable local MOCK Kite (never real Kite).
// Pack cases: 429, 5xx retry, timeout, token exception, malformed JSON, schema drift, the rate
// limiter really queueing / rejecting - plus abort, Retry-After, jitter bounds, every endpoint's
// shape, CSV + gzip instruments, observer hooks, redacted logs, and no order paths (A3).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { type AppError, isAppError } from '@ocl/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createKiteClient } from '../../src/core/kite/kiteClient';
import type { KiteRestConfig } from '../../src/core/kite/rest/kiteHttp';
import { createKiteRestClient } from '../../src/core/kite/rest/kiteRestClient';
import { captureLogger } from '../fakes/logger.fake';
import {
  kiteError,
  MARKET_API_KEY,
  MARKET_TOKEN,
  type MockMarket,
  ok,
  startMockMarket,
} from './mockKiteMarket';
import { testHttp, testRestConfig } from './restConfig.fake';

let kite: MockMarket;
beforeEach(async () => {
  kite = await startMockMarket();
});
afterEach(async () => {
  await kite.close();
});

function setup(opts: { rest?: KiteRestConfig; random?: () => number; connected?: boolean } = {}) {
  const log = captureLogger();
  const rest = opts.rest ?? testRestConfig();
  const http = testHttp(kite.baseUrl, log.logger, {
    rest,
    ...(opts.random === undefined ? {} : { random: opts.random }),
  });
  const events: string[] = [];
  const client = createKiteRestClient({
    http,
    rest,
    session: () =>
      Promise.resolve(
        opts.connected === false ? null : { apiKey: MARKET_API_KEY, accessToken: MARKET_TOKEN },
      ),
    observer: {
      onError: (e) => events.push(`error:${e.code}`),
      onSuccess: () => events.push('ok'),
    },
  });
  return { log, http, client, events };
}

const PROFILE = {
  user_id: 'AB1234',
  user_shortname: 'Asha',
  email: 'x@example.test',
  broker: 'ZERODHA',
};
const code = (e: unknown): string => (e as AppError).code;
const failWith = async (p: Promise<unknown>): Promise<AppError> => {
  try {
    await p;
  } catch (e: unknown) {
    return e as AppError;
  }
  throw new Error('expected a rejection');
};
const LTP = (k: string, price = 100): Record<string, unknown> => ({
  [k]: { instrument_token: 256265, last_price: price },
});

describe('profile + request basics', () => {
  it('sends X-Kite-Version 3 + Authorization, validates, strips unknown fields', async () => {
    kite.on('GET /user/profile', ok(PROFILE));
    const { client, events } = setup();
    const p = await client.getProfile();
    expect(p).toEqual({ user_id: 'AB1234', user_shortname: 'Asha' }); // email/broker not kept
    const req = kite.seen[0];
    expect(req?.headers['x-kite-version']).toBe('3');
    expect(req?.headers.authorization).toBe(`token ${MARKET_API_KEY}:${MARKET_TOKEN}`);
    expect(events).toEqual(['ok']);
  });

  it('no session -> refused before any request', async () => {
    const { client } = setup({ connected: false });
    expect(code(await failWith(client.getProfile()))).toBe('KITE_STATE_CONFLICT');
    expect(kite.seen).toHaveLength(0);
  });
});

describe('token exception', () => {
  it('403 TokenException -> KITE_SESSION_EXPIRED, NOT retried, reported to the state machine', async () => {
    kite.on('GET /quote/ltp', kiteError(403, 'TokenException', 'Token is invalid or has expired.'));
    const { client, events } = setup();
    const e = await failWith(client.getLtp(['NSE:NIFTY 50']));
    expect(code(e)).toBe('KITE_SESSION_EXPIRED');
    expect(e.safeDetails).toMatchObject({
      path: '/quote/ltp',
      status: 403,
      errorType: 'TokenException',
    });
    expect(kite.count('GET /quote/ltp')).toBe(1);
    expect(events).toEqual(['error:KITE_SESSION_EXPIRED']);
  });

  it("the CSV endpoint's JSON error envelope is mapped too", async () => {
    kite.on('GET /instruments/NFO', kiteError(403, 'TokenException'));
    const { client } = setup();
    expect(code(await failWith(client.getInstruments('NFO')))).toBe('KITE_SESSION_EXPIRED');
  });
});

describe('429 and 5xx retries (GET only, full-jitter backoff)', () => {
  it('429 then 200 -> retried and succeeds', async () => {
    kite.on('GET /quote/ltp', [
      kiteError(429, 'NetworkException', 'Too many requests'),
      ok(LTP('NSE:NIFTY 50')),
    ]);
    const { client, log } = setup();
    const r = await client.getLtp(['NSE:NIFTY 50']);
    expect(r['NSE:NIFTY 50']?.last_price).toBe(100);
    expect(kite.count('GET /quote/ltp')).toBe(2);
    expect(log.text()).toContain('kite: retrying');
  });

  it('429 every time -> KITE_RATE_LIMITED after maxAttempts (3)', async () => {
    kite.on('GET /quote/ltp', kiteError(429, 'NetworkException'));
    const { client } = setup();
    expect(code(await failWith(client.getLtp(['NSE:NIFTY 50'])))).toBe('KITE_RATE_LIMITED');
    expect(kite.count('GET /quote/ltp')).toBe(3);
  });

  it('Retry-After is honoured (wait at least that long)', async () => {
    kite.on('GET /user/profile', [
      { ...kiteError(429, 'NetworkException'), headers: { 'Retry-After': '0.3' } },
      ok(PROFILE),
    ]);
    const { client } = setup();
    await client.getProfile();
    const [a, b] = kite.seen;
    expect((b?.at ?? 0) - (a?.at ?? 0)).toBeGreaterThanOrEqual(290);
  });

  it('503, 502 (non-JSON HTML from a proxy), then 200 -> success on the 3rd attempt', async () => {
    kite.on('GET /quote/ohlc', [
      kiteError(503, 'NetworkException'),
      { status: 502, text: '<html>Bad Gateway</html>', headers: { 'Content-Type': 'text/html' } },
      ok({
        'NSE:INFY': {
          instrument_token: 408065,
          last_price: 1500,
          ohlc: { open: 1, high: 2, low: 0.5, close: 1.5 },
        },
      }),
    ]);
    const { client } = setup();
    const r = await client.getOhlc(['NSE:INFY']);
    expect(r['NSE:INFY']?.ohlc.close).toBe(1.5);
    expect(kite.count('GET /quote/ohlc')).toBe(3);
  });

  it('504 -> KITE_DATA_ERROR after retries; 500 -> KITE_SERVER_ERROR with NO retry', async () => {
    kite.on('GET /quote/ltp', kiteError(504, 'DataException'));
    kite.on('GET /user/profile', kiteError(500, 'GeneralException'));
    const { client } = setup();
    expect(code(await failWith(client.getLtp(['NSE:INFY'])))).toBe('KITE_DATA_ERROR');
    expect(kite.count('GET /quote/ltp')).toBe(3);
    expect(code(await failWith(client.getProfile()))).toBe('KITE_SERVER_ERROR');
    expect(kite.count('GET /user/profile')).toBe(1);
  });

  it('non-retryable 4xx are not retried (400 InputException, 403 permission, 404)', async () => {
    kite.on('GET /quote', kiteError(400, 'InputException'));
    kite.on('GET /quote/ltp', kiteError(403, 'PermissionException', 'Insufficient permission'));
    kite.on('GET /quote/ohlc', kiteError(404, 'GeneralException'));
    const { client } = setup();
    expect(code(await failWith(client.getQuote(['NSE:INFY'])))).toBe('KITE_BAD_REQUEST');
    expect(code(await failWith(client.getLtp(['NSE:INFY'])))).toBe('KITE_PERMISSION_DENIED');
    expect(code(await failWith(client.getOhlc(['NSE:INFY'])))).toBe('KITE_ENDPOINT_CHANGED');
    expect(kite.seen).toHaveLength(3);
  });

  it('POST (token exchange) and DELETE (invalidate) are never retried, even on 503', async () => {
    kite.on('POST /session/token', kiteError(503, 'NetworkException'));
    kite.on('DELETE /session/token', kiteError(503, 'NetworkException'));
    const log = captureLogger();
    const session = createKiteClient({ http: testHttp(kite.baseUrl, log.logger) });
    // exchange carries no Authorization: the mock answers 403 Token for that - expected mapping
    expect(code(await failWith(session.exchangeToken(MARKET_API_KEY, 'req', 'sum')))).toBe(
      'KITE_TOKEN_REJECTED',
    );
    expect(code(await failWith(session.invalidateToken(MARKET_API_KEY, MARKET_TOKEN)))).toBe(
      'KITE_UPSTREAM_UNAVAILABLE',
    );
    expect(kite.count('POST /session/token')).toBe(1);
    expect(kite.count('DELETE /session/token')).toBe(1);
    expect(log.text()).not.toContain(MARKET_TOKEN); // the token sits in the DELETE query
  });

  it('backoff = full jitter within min(cap, base x 2^n)', async () => {
    kite.on('GET /user/profile', kiteError(503, 'NetworkException'));
    const rest = testRestConfig({ retry: { baseMs: 40, capMs: 60, maxAttempts: 4 } });
    const { client, log } = setup({ rest, random: () => 0.999 });
    await failWith(client.getProfile());
    const delays = log.records
      .filter((r) => r.message === 'kite: retrying')
      .map((r) => (r.data as { delayMs: number }).delayMs);
    expect(delays).toEqual([39, 59, 59]); // 0.999 x 40, then capped at 60
    const { client: c2, log: l2 } = setup({ rest, random: () => 0 });
    await failWith(c2.getProfile());
    expect(
      l2.records
        .filter((r) => r.message === 'kite: retrying')
        .map((r) => (r.data as { delayMs: number }).delayMs),
    ).toEqual([0, 0, 0]);
  });
});

describe('timeout and abort', () => {
  it('a slow answer -> KITE_TIMEOUT (each attempt aborted), retried for GET', async () => {
    kite.on('GET /user/profile', { ...ok(PROFILE), delayMs: 500 });
    const { client } = setup({ rest: testRestConfig({ timeouts: { defaultMs: 100 } }) });
    const started = Date.now();
    expect(code(await failWith(client.getProfile()))).toBe('KITE_TIMEOUT');
    expect(kite.count('GET /user/profile')).toBe(3);
    expect(Date.now() - started).toBeLessThan(1500); // aborted at ~100 ms, not 500 ms each
  });

  it('timeout on the first attempt, fast second -> success', async () => {
    kite.on('GET /user/profile', [{ ...ok(PROFILE), delayMs: 400 }, ok(PROFILE)]);
    const { client } = setup({ rest: testRestConfig({ timeouts: { defaultMs: 100 } }) });
    expect((await client.getProfile()).user_id).toBe('AB1234');
  });

  it('caller abort while waiting for Kite -> KITE_ABORTED, no retry, not reported as a fault', async () => {
    kite.on('GET /user/profile', { ...ok(PROFILE), delayMs: 500 });
    const { client, events } = setup();
    const ctl = new AbortController();
    const p = client.getProfile({ signal: ctl.signal });
    setTimeout(() => {
      ctl.abort();
    }, 50);
    expect(code(await failWith(p))).toBe('KITE_ABORTED');
    expect(kite.count('GET /user/profile')).toBe(1);
    expect(events).toEqual([]);
  });

  it('caller abort during the backoff wait -> KITE_ABORTED, no further attempt', async () => {
    kite.on('GET /user/profile', kiteError(503, 'NetworkException'));
    const rest = testRestConfig({ retry: { baseMs: 400, capMs: 400 } });
    const { client } = setup({ rest, random: () => 0.99 });
    const ctl = new AbortController();
    const p = client.getProfile({ signal: ctl.signal });
    setTimeout(() => {
      ctl.abort();
    }, 100);
    expect(code(await failWith(p))).toBe('KITE_ABORTED');
    expect(kite.count('GET /user/profile')).toBe(1);
  });

  it('dropped connection -> KITE_UNAVAILABLE after retries', async () => {
    kite.on('GET /user/profile', { destroy: true });
    const { client } = setup();
    expect(code(await failWith(client.getProfile()))).toBe('KITE_UNAVAILABLE');
    expect(kite.count('GET /user/profile')).toBe(3);
  });
});

describe('malformed JSON and schema drift -> AppError, never a crash', () => {
  it('malformed JSON (200) -> KITE_RESPONSE_INVALID, not retried', async () => {
    kite.on('GET /user/profile', {
      status: 200,
      text: '{"status":"success","data":{',
      headers: { 'Content-Type': 'application/json' },
    });
    const { client, events } = setup();
    const e = await failWith(client.getProfile());
    expect(code(e)).toBe('KITE_RESPONSE_INVALID');
    expect(kite.count('GET /user/profile')).toBe(1);
    expect(events).toEqual(['error:KITE_RESPONSE_INVALID']);
  });

  it('JSON without the Kite envelope -> KITE_RESPONSE_INVALID', async () => {
    kite.on('GET /user/profile', { status: 200, json: { user_id: 'AB1234' } });
    const { client } = setup();
    expect(code(await failWith(client.getProfile()))).toBe('KITE_RESPONSE_INVALID');
  });

  it('drift: a required field renamed -> KITE_RESPONSE_INVALID naming the FIELD, not the value', async () => {
    kite.on('GET /user/profile', ok({ userId: 'AB1234' }));
    const { client, log } = setup();
    const e = await failWith(client.getProfile());
    expect(code(e)).toBe('KITE_RESPONSE_INVALID');
    expect(e.safeDetails['fields']).toBe('user_id');
    expect(log.text()).not.toContain('AB1234');
  });

  it('drift: a quote price arrives as a string -> invalid, path names the instrument + field', async () => {
    kite.on(
      'GET /quote',
      ok({
        'NSE:INFY': {
          instrument_token: 408065,
          last_price: '1500.5',
          ohlc: { open: 1, high: 1, low: 1, close: 1 },
        },
      }),
    );
    const { client } = setup();
    const e = await failWith(client.getQuote(['NSE:INFY']));
    expect(code(e)).toBe('KITE_RESPONSE_INVALID');
    expect(e.safeDetails['fields']).toBe('NSE:INFY.last_price');
  });

  it('drift: new extra fields are accepted (and dropped)', async () => {
    kite.on(
      'GET /quote/ltp',
      ok({ 'NSE:INFY': { instrument_token: 408065, last_price: 1500, brand_new_field: { x: 1 } } }),
    );
    const { client } = setup();
    expect((await client.getLtp(['NSE:INFY']))['NSE:INFY']).toEqual({
      instrument_token: 408065,
      last_price: 1500,
    });
  });

  it('a historical candle with a bad timestamp -> invalid', async () => {
    kite.on(
      'GET /instruments/historical/256265/day',
      ok({ candles: [['2026/11/27', 1, 2, 0.5, 1.5, 10]] }),
    );
    const { client } = setup();
    expect(
      code(
        await failWith(
          client.getHistorical({
            instrumentToken: 256265,
            interval: 'day',
            from: '2026-11-01 00:00:00',
            to: '2026-11-28 00:00:00',
          }),
        ),
      ),
    ).toBe('KITE_RESPONSE_INVALID');
  });
});

describe('rate limiter on the wire', () => {
  it('quote/ltp/ohlc share the 1 req/s-style bucket: requests are QUEUED and spaced', async () => {
    kite.on('GET /quote/ltp', ok(LTP('NSE:INFY')));
    kite.on('GET /quote/ohlc', ok({}));
    const rest = testRestConfig({
      rateLimits: { buckets: { quote: { ratePerSecond: 5, burst: 1, maxQueue: 10 } } },
    });
    const { client } = setup({ rest });
    await Promise.all([
      client.getLtp(['NSE:INFY']),
      client.getOhlc(['NSE:INFY']),
      client.getLtp(['NSE:INFY']),
      client.getOhlc(['NSE:INFY']),
    ]);
    const at = kite.seen.map((r) => r.at);
    for (let i = 1; i < at.length; i++)
      expect((at[i] ?? 0) - (at[i - 1] ?? 0)).toBeGreaterThanOrEqual(185); // 200 ms minus timer jitter
  });

  it('a full queue REJECTS with KITE_CLIENT_BUSY (no request sent for those)', async () => {
    kite.on('GET /quote/ltp', ok(LTP('NSE:INFY')));
    const rest = testRestConfig({
      rateLimits: { buckets: { quote: { ratePerSecond: 5, burst: 1, maxQueue: 2 } } },
    });
    const { client } = setup({ rest });
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => client.getLtp(['NSE:INFY'])),
    );
    const busy = results.filter(
      (r) => r.status === 'rejected' && isAppError(r.reason, 'KITE_CLIENT_BUSY'),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3); // 1 now + 2 queued
    expect(busy).toHaveLength(2);
    expect(kite.count('GET /quote/ltp')).toBe(3);
  });

  it('historical has its own bucket: a queued quote does not hold up historical', async () => {
    kite.on('GET /quote/ltp', ok(LTP('NSE:INFY')));
    kite.on('GET /instruments/historical/256265/day', ok({ candles: [] }));
    const rest = testRestConfig({
      rateLimits: { buckets: { quote: { ratePerSecond: 2, burst: 1, maxQueue: 10 } } },
    });
    const { client } = setup({ rest });
    const started = Date.now();
    const ltps = [
      client.getLtp(['NSE:INFY']),
      client.getLtp(['NSE:INFY']),
      client.getLtp(['NSE:INFY']),
    ];
    await client.getHistorical({
      instrumentToken: 256265,
      interval: 'day',
      from: '2026-11-01 00:00:00',
      to: '2026-11-02 00:00:00',
    });
    expect(Date.now() - started).toBeLessThan(300); // not behind the ~1 s of queued quotes
    await Promise.all(ltps);
  });
});

describe('endpoint shapes', () => {
  it('quote: batches of 500 with repeated i=, merged; duplicates sent once; open_interest -> oi', async () => {
    kite.on('GET /quote', (req) => {
      const out: Record<string, unknown> = {};
      for (const k of req.query.getAll('i'))
        out[k] = {
          instrument_token: 1,
          last_price: 10,
          ohlc: { open: 1, high: 1, low: 1, close: 1 },
          open_interest: 7,
        };
      return ok(out);
    });
    const { client } = setup();
    const keys = Array.from({ length: 1201 }, (_, i) => `NFO:NIFTY26DEC${String(20000 + i)}CE`);
    const r = await client.getQuote([...keys, keys[0] ?? '']);
    expect(kite.seen.map((s) => s.query.getAll('i').length)).toEqual([500, 500, 201]);
    expect(Object.keys(r)).toHaveLength(1201);
    expect(r[keys[0] ?? '']?.oi).toBe(7);
  });

  it('quote: keys Kite does not know are simply absent (EF-A)', async () => {
    kite.on('GET /quote/ltp', ok(LTP('NSE:INFY')));
    const { client } = setup();
    const r = await client.getLtp(['NSE:INFY', 'NSE:GONE']);
    expect(r['NSE:GONE']).toBeUndefined();
  });

  it('invalid instrument key / exchange / interval -> refused before any request', async () => {
    const { client } = setup();
    expect(code(await failWith(client.getLtp(['nifty'])))).toBe('INVALID_MESSAGE');
    expect(code(await failWith(client.getInstruments('nfo')))).toBe('INVALID_MESSAGE');
    expect(
      code(
        await failWith(
          client.getHistorical({
            instrumentToken: 1,
            interval: '2minute',
            from: '2026-11-01 00:00:00',
            to: '2026-11-02 00:00:00',
          }),
        ),
      ),
    ).toBe('INVALID_MESSAGE');
    expect(
      code(
        await failWith(
          client.getHistorical({
            instrumentToken: 1,
            interval: 'day',
            from: '2026-11-02 00:00:00',
            to: '2026-11-01 00:00:00',
          }),
        ),
      ),
    ).toBe('INVALID_MESSAGE');
    expect(kite.seen).toHaveLength(0);
  });

  it('historical: from/to/continuous/oi in the query; candles with OI and +0530 times', async () => {
    kite.on(
      'GET /instruments/historical/256265/day',
      ok({
        candles: [
          ['2026-11-27T00:00:00+0530', 24000, 24200, 23900, 24100.5, 0, 1234500],
          ['2026-11-28T00:00:00+0530', 24100, 24300, 24050, 24250, 0, 1240000],
        ],
      }),
    );
    const { client } = setup();
    const c = await client.getHistorical({
      instrumentToken: 256265,
      interval: 'day',
      from: '2026-11-27 00:00:00',
      to: '2026-11-28 23:59:59',
      oi: true,
    });
    const q = kite.seen[0]?.query;
    expect(Object.fromEntries(q ?? [])).toEqual({
      from: '2026-11-27 00:00:00',
      to: '2026-11-28 23:59:59',
      continuous: '0',
      oi: '1',
    });
    expect(c[0]).toEqual({
      time: Date.parse('2026-11-26T18:30:00Z'),
      open: 24000,
      high: 24200,
      low: 23900,
      close: 24100.5,
      volume: 0,
      oi: 1234500,
    });
  });

  it('historical without oi: 6-value candles -> oi null', async () => {
    kite.on(
      'GET /instruments/historical/256265/5minute',
      ok({ candles: [['2026-11-27T09:15:00+0530', 1, 2, 0.5, 1.5, 100]] }),
    );
    const { client } = setup();
    const c = await client.getHistorical({
      instrumentToken: 256265,
      interval: '5minute',
      from: '2026-11-27 09:15:00',
      to: '2026-11-27 15:30:00',
    });
    expect(c[0]?.oi).toBeNull();
    expect(c[0]?.time).toBe(Date.parse('2026-11-27T03:45:00Z'));
  });
});

const HEADER =
  'instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange';
const CSV = [
  HEADER,
  '12345602,48225,NIFTY26DEC24000CE,"NIFTY",0,2026-12-29,24000,0.05,75,CE,NFO-OPT,NFO',
  '256265,1001,NIFTY 50,"NIFTY 50",24100.5,,0,0,0,EQ,INDICES,NSE',
  '999,1,ODD,"Name, with ""quotes"" and comma",1,,0,0.05,1,EQ,NSE,NSE',
  'not-a-number,1,BAD,x,1,,0,0.05,1,EQ,NSE,NSE',
  '1,2,SHORT,row',
].join('\r\n');

describe('instruments CSV', () => {
  it('plain CSV: typed rows, quoted names, empty expiry -> null, bad rows counted not fatal', async () => {
    kite.on('GET /instruments/NFO', { status: 200, text: CSV });
    const { client } = setup();
    const r = await client.getInstruments('NFO');
    expect(r.badRows).toBe(2);
    expect(r.rows).toHaveLength(3);
    expect(r.rows[0]).toEqual({
      instrumentToken: 12345602,
      exchangeToken: 48225,
      tradingsymbol: 'NIFTY26DEC24000CE',
      name: 'NIFTY',
      lastPrice: 0,
      expiry: '2026-12-29',
      strike: 24000,
      tickSize: 0.05,
      lotSize: 75,
      instrumentType: 'CE',
      segment: 'NFO-OPT',
      exchange: 'NFO',
    });
    expect(r.rows[1]?.expiry).toBeNull();
    expect(r.rows[2]?.name).toBe('Name, with "quotes" and comma');
  });

  it('a raw gzip body (O-2 not verified) is decompressed', async () => {
    kite.on('GET /instruments/NSE', {
      status: 200,
      bytes: new Uint8Array(gzipSync(CSV)),
      headers: { 'Content-Type': 'application/gzip' },
    });
    const { client } = setup();
    expect((await client.getInstruments('NSE')).rows).toHaveLength(3);
  });

  it('Content-Encoding gzip (transparent) works as well', async () => {
    kite.on('GET /instruments/BSE', {
      status: 200,
      bytes: new Uint8Array(gzipSync(CSV)),
      headers: { 'Content-Type': 'text/csv', 'Content-Encoding': 'gzip' },
    });
    const { client } = setup();
    expect((await client.getInstruments('BSE')).rows).toHaveLength(3);
  });

  it('a changed header -> KITE_DATA_FORMAT_CHANGED (caller keeps yesterday, MKT-01)', async () => {
    kite.on('GET /instruments/NFO', { status: 200, text: CSV.replace('tick_size', 'tick') });
    const { client } = setup();
    expect(code(await failWith(client.getInstruments('NFO')))).toBe('KITE_DATA_FORMAT_CHANGED');
  });
});

describe('logging and A3', () => {
  it('logs never contain the access token, api key, Authorization or query strings', async () => {
    kite.on('GET /quote/ltp', [kiteError(429, 'NetworkException'), ok(LTP('NSE:INFY'))]);
    kite.on(
      'GET /user/profile',
      kiteError(403, 'TokenException', `token ${MARKET_API_KEY}:${MARKET_TOKEN} rejected`),
    );
    const { client, log } = setup();
    await client.getLtp(['NSE:INFY']);
    await failWith(client.getProfile());
    const text = log.text();
    expect(text).not.toContain(MARKET_TOKEN);
    expect(text).not.toContain('i=NSE');
    expect(text).toContain('/quote/ltp');
  });

  it('no order / GTT / portfolio / margin path exists in the Kite client sources (A3)', () => {
    const dir = join(__dirname, '../../src/core/kite');
    const files = [
      ...readdirSync(join(dir, 'rest')).map((f) => join(dir, 'rest', f)),
      join(dir, 'kiteClient.ts'),
    ];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/\/orders|\/gtt|\/portfolio|\/margins|\/mf\//);
    }
  });
});
