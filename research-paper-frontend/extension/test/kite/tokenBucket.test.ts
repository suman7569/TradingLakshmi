// Step 4.4: token bucket (queue, order, refill, overflow, abort) with a controllable clock, and the
// KITE 5.4 error map row by row. Pure - no network.
import { isAppError } from '@ocl/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KITE_CONFIG } from '../../src/config/kiteConfig';
import { ERROR_MAP_ROWS, mapKiteError } from '../../src/core/kite/rest/errorMap';
import { createTokenBucket, REAL_TIME } from '../../src/core/kite/rest/tokenBucket';

describe('token bucket', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Resolution times (fake ms since start) of n acquires issued at once. */
  async function grantTimes(
    n: number,
    opts: { ratePerSecond: number; burst: number; maxQueue: number },
  ): Promise<number[]> {
    const bucket = createTokenBucket('t', opts, REAL_TIME);
    const start = Date.now();
    const times: number[] = [];
    const all = Array.from({ length: n }, () =>
      bucket.acquire().then(() => times.push(Date.now() - start)),
    );
    await vi.runAllTimersAsync();
    await Promise.all(all);
    return times;
  }

  it('1 req/s (the quote limit): requests are QUEUED and released one per second', async () => {
    expect(await grantTimes(4, { ratePerSecond: 1, burst: 1, maxQueue: 10 })).toEqual([
      0, 1000, 2000, 3000,
    ]);
  });

  it('3 req/s (historical): never faster than 1/3 s apart (rounding only ever waits longer)', async () => {
    const t = await grantTimes(4, { ratePerSecond: 3, burst: 1, maxQueue: 10 });
    for (let i = 1; i < t.length; i++) {
      const gap = (t[i] ?? 0) - (t[i - 1] ?? 0);
      expect(gap).toBeGreaterThanOrEqual(1000 / 3);
      expect(gap).toBeLessThanOrEqual(335);
    }
  });

  it('burst tokens are spent at once, then the rate applies', async () => {
    expect(await grantTimes(4, { ratePerSecond: 10, burst: 3, maxQueue: 10 })).toEqual([
      0, 0, 0, 100,
    ]);
  });

  it('a full queue REJECTS new requests at once with KITE_CLIENT_BUSY', async () => {
    const bucket = createTokenBucket(
      'quote',
      { ratePerSecond: 1, burst: 1, maxQueue: 2 },
      REAL_TIME,
    );
    const first = bucket.acquire(); // takes the token
    const q1 = bucket.acquire(); // queued
    const q2 = bucket.acquire(); // queued
    await expect(bucket.acquire()).rejects.toSatisfy(
      (e) => isAppError(e, 'KITE_CLIENT_BUSY') && e.safeDetails['bucket'] === 'quote',
    );
    expect(bucket.waiting).toBe(2);
    await vi.runAllTimersAsync();
    await Promise.all([first, q1, q2]);
    expect(bucket.waiting).toBe(0);
  });

  it('FIFO order is kept, and an aborted waiter leaves the queue (KITE_ABORTED)', async () => {
    const bucket = createTokenBucket('t', { ratePerSecond: 1, burst: 1, maxQueue: 10 }, REAL_TIME);
    const order: string[] = [];
    await bucket.acquire();
    const ctl = new AbortController();
    const a = bucket.acquire().then(() => order.push('a'));
    const b = bucket.acquire(ctl.signal).then(
      () => order.push('b'),
      (e: unknown) => order.push(isAppError(e, 'KITE_ABORTED') ? 'b-aborted' : 'b-other'),
    );
    const c = bucket.acquire().then(() => order.push('c'));
    ctl.abort();
    await vi.runAllTimersAsync();
    await Promise.all([a, b, c]);
    expect(order).toEqual(['b-aborted', 'a', 'c']);
    // c got the slot b would have had: 2 releases after the first token, not 3
    expect(Date.now() - 1_000_000).toBe(2000);
  });

  it('an already aborted signal is refused without queueing', async () => {
    const bucket = createTokenBucket('t', { ratePerSecond: 1, burst: 1, maxQueue: 10 }, REAL_TIME);
    const ctl = new AbortController();
    ctl.abort();
    await expect(bucket.acquire(ctl.signal)).rejects.toSatisfy((e) =>
      isAppError(e, 'KITE_ABORTED'),
    );
    await bucket.acquire(); // token still available
  });

  it('tokens refill over idle time (capped at burst)', async () => {
    const bucket = createTokenBucket('t', { ratePerSecond: 2, burst: 2, maxQueue: 10 }, REAL_TIME);
    await bucket.acquire();
    await bucket.acquire();
    vi.advanceTimersByTime(10_000); // long idle: still only 2 stored
    const start = Date.now();
    const t: number[] = [];
    const all = [1, 2, 3].map(() => bucket.acquire().then(() => t.push(Date.now() - start)));
    await vi.runAllTimersAsync();
    await Promise.all(all);
    expect(t).toEqual([0, 0, 500]);
  });
});

describe('rate limits come from config with source + date (re-verify rule)', () => {
  it('values and provenance', () => {
    const r = KITE_CONFIG.rest.rateLimits;
    expect(r.buckets.quote.ratePerSecond).toBe(1);
    expect(r.buckets.historical.ratePerSecond).toBe(3);
    expect(r.buckets.other.ratePerSecond).toBe(10);
    expect(r.source).toContain('kite.trade/docs/connect/v3/exceptions');
    expect(r.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // quote, ltp and ohlc share ONE bucket until the scope is verified (EF-A NOT VERIFIED)
    expect([r.endpoints.quote, r.endpoints.ltp, r.endpoints.ohlc]).toEqual([
      'quote',
      'quote',
      'quote',
    ]);
    expect(r.endpoints.historical).toBe('historical');
    expect(KITE_CONFIG.rest.batch).toMatchObject({ quote: 500, ltp: 1000, ohlc: 1000 });
    expect(KITE_CONFIG.rest.batch.source).toContain('market-quotes');
  });
});

describe('error map (KITE_INTEGRATION_DESIGN 5.4)', () => {
  const G = (status: number, errorType?: string, route = '/quote') =>
    mapKiteError({ method: 'GET', route, status, errorType });
  const cases: [string, ReturnType<typeof G>][] = [
    [
      'POST /session/token 403 TokenException',
      mapKiteError({
        method: 'POST',
        route: '/session/token',
        status: 403,
        errorType: 'TokenException',
      }),
    ],
    [
      'POST /session/token 400 InputException',
      mapKiteError({
        method: 'POST',
        route: '/session/token',
        status: 400,
        errorType: 'InputException',
      }),
    ],
  ];
  it('login exchange rejections', () => {
    expect(cases.map((c) => c[1])).toEqual(['KITE_TOKEN_REJECTED', 'KITE_TOKEN_REJECTED']);
  });
  it.each([
    [403, 'TokenException', 'KITE_SESSION_EXPIRED'],
    [400, 'OrderException', 'KITE_UNEXPECTED_ORDER_ERROR'],
    [400, 'MarginException', 'KITE_UNEXPECTED_ORDER_ERROR'],
    [400, 'HoldingException', 'KITE_UNEXPECTED_ORDER_ERROR'],
    [429, undefined, 'KITE_RATE_LIMITED'],
    [429, 'NetworkException', 'KITE_RATE_LIMITED'],
    [404, 'GeneralException', 'KITE_ENDPOINT_CHANGED'],
    [405, undefined, 'KITE_ENDPOINT_CHANGED'],
    [410, undefined, 'KITE_ENDPOINT_CHANGED'],
    [403, 'UserException', 'KITE_ACCOUNT_PROBLEM'],
    [400, 'UserException', 'KITE_ACCOUNT_PROBLEM'],
    [403, 'PermissionException', 'KITE_PERMISSION_DENIED'],
    [403, undefined, 'KITE_PERMISSION_DENIED'],
    [400, 'InputException', 'KITE_BAD_REQUEST'],
    [502, 'NetworkException', 'KITE_UPSTREAM_UNAVAILABLE'],
    [503, undefined, 'KITE_UPSTREAM_UNAVAILABLE'],
    [502, undefined, 'KITE_UPSTREAM_UNAVAILABLE'],
    [504, undefined, 'KITE_DATA_ERROR'],
    [502, 'DataException', 'KITE_UPSTREAM_UNAVAILABLE'],
    [200, 'DataException', 'KITE_DATA_ERROR'],
    [500, 'GeneralException', 'KITE_SERVER_ERROR'],
    [400, 'GeneralException', 'KITE_UNKNOWN_ERROR'],
    [418, undefined, 'KITE_UNKNOWN_ERROR'],
    [400, 'TokenException', 'KITE_SESSION_EXPIRED'], // review K-7: any status
  ] as const)('GET %i %s -> %s', (status, errorType, code) => {
    expect(G(status, errorType)).toBe(code);
  });
  it('every documented row is reachable', () => {
    const reached = new Set([
      'KITE_TOKEN_REJECTED',
      ...[
        [403, 'TokenException'],
        [400, 'OrderException'],
        [429, undefined],
        [404, undefined],
        [400, 'UserException'],
        [403, undefined],
        [400, 'InputException'],
        [503, undefined],
        [504, undefined],
        [500, undefined],
        [400, 'GeneralException'],
      ].map(([s, t]) => G(s as number, t as string | undefined)),
    ]);
    expect([...reached].sort()).toEqual(ERROR_MAP_ROWS.map((r) => r.code).sort());
  });
});
