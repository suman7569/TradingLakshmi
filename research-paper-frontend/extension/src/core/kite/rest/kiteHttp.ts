// Kite Connect HTTP core (Step 4.4; KITE_INTEGRATION_DESIGN 5.1-5.4). Every Kite REST call goes
// through `send`: per-endpoint token bucket -> fetch with a per-attempt timeout and the caller's
// AbortSignal -> body read (JSON envelope or CSV, gzip-aware) -> zod validation -> error map.
// Retries: idempotent GETs only, on network error / timeout / configured statuses (429, 502, 503,
// 504), exponential backoff with FULL jitter, Retry-After honoured (capped). Never throws anything
// but AppError; never logs URLs with queries, headers or bodies (tokens live there).
import { AppError, type Logger, redactString } from '@ocl/shared';
import type { z } from 'zod';
import type { KiteConfig } from '../../../config/kiteConfig';
import { mapKiteError } from './errorMap';
import { createTokenBucket, REAL_TIME, type TimeSource, type TokenBucket } from './tokenBucket';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
export type KiteEndpoint = keyof KiteConfig['rest']['rateLimits']['endpoints'];
export type KiteRestConfig = KiteConfig['rest'];

export interface KiteAuth {
  apiKey: string;
  accessToken: string;
}

export interface KiteHttpOptions {
  baseUrl: string;
  version: '3';
  rest: KiteRestConfig;
  logger: Logger;
  fetch?: FetchLike;
  time?: TimeSource;
  /** 0 <= r < 1; injectable for deterministic jitter in tests. */
  random?: () => number;
}

interface BaseRequest {
  endpoint: KiteEndpoint;
  method: 'GET' | 'POST' | 'DELETE';
  /** Path WITHOUT query: this is what gets logged. */
  route: string;
  query?: URLSearchParams;
  auth?: KiteAuth;
  form?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface KiteHttp {
  json<S extends z.ZodType>(req: BaseRequest, schema: S): Promise<z.output<S>>;
  /** CSV endpoints (instruments): the decoded text, gzip handled. */
  text(req: BaseRequest): Promise<string>;
  /** Buckets by name, for diagnostics/tests. */
  readonly buckets: Readonly<Record<string, TokenBucket>>;
}

const Envelope = {
  parse(
    raw: unknown,
  ):
    | { ok: true; data: unknown }
    | { ok: false; errorType: string | undefined; message: string | undefined }
    | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const o = raw as Record<string, unknown>;
    if (o['status'] === 'success' && 'data' in o) return { ok: true, data: o['data'] };
    if (o['status'] === 'error')
      return {
        ok: false,
        errorType: typeof o['error_type'] === 'string' ? o['error_type'].slice(0, 64) : undefined,
        message: typeof o['message'] === 'string' ? o['message'] : undefined,
      };
    return null;
  },
};

/** Internal: retry hints travel with the error without becoming part of its public shape. */
const retryInfo = new WeakMap<
  AppError,
  { transport: boolean; status: number; retryAfterMs?: number }
>();

const GZIP_MAGIC = [0x1f, 0x8b];

async function gunzipIfNeeded(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes[0] !== GZIP_MAGIC[0] || bytes[1] !== GZIP_MAGIC[1]) return bytes;
  // A raw .gz body (not transparently decoded via Content-Encoding) - EF-A O-2 NOT VERIFIED.
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function parseRetryAfter(value: string | null, now: number): number | undefined {
  if (value === null) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

export function createKiteHttp(options: KiteHttpOptions): KiteHttp {
  const { rest, logger } = options;
  const base = options.baseUrl.replace(/\/+$/, '');
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const time = options.time ?? REAL_TIME;
  const random = options.random ?? Math.random;

  const buckets: Record<string, TokenBucket> = {};
  for (const [name, b] of Object.entries(rest.rateLimits.buckets))
    buckets[name] = createTokenBucket(name, b, time);
  const bucketFor = (endpoint: KiteEndpoint): TokenBucket => {
    const name = rest.rateLimits.endpoints[endpoint];
    const bucket = buckets[name];
    if (bucket === undefined) throw new AppError('INTERNAL', { safeDetails: { endpoint } });
    return bucket;
  };

  const fail = (
    code: AppError['code'],
    req: BaseRequest,
    status: number,
    extra: { errorType?: string; transport?: boolean; retryAfterMs?: number; cause?: unknown } = {},
  ): AppError => {
    const error = new AppError(code, {
      safeDetails: {
        path: req.route,
        status,
        ...(extra.errorType === undefined ? {} : { errorType: extra.errorType }),
      },
      ...(extra.cause === undefined ? {} : { cause: extra.cause }),
    });
    retryInfo.set(error, {
      transport: extra.transport ?? false,
      status,
      ...(extra.retryAfterMs === undefined ? {} : { retryAfterMs: extra.retryAfterMs }),
    });
    return error;
  };

  const sleep = (ms: number, req: BaseRequest): Promise<void> =>
    new Promise((resolve, reject) => {
      if (req.signal?.aborted === true) {
        reject(fail('KITE_ABORTED', req, 0));
        return;
      }
      const onAbort = (): void => {
        time.clearTimeout(handle);
        reject(fail('KITE_ABORTED', req, 0));
      };
      const handle = time.setTimeout(() => {
        req.signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      req.signal?.addEventListener('abort', onAbort, { once: true });
    });

  /** One attempt: bucket token, fetch with timeout, body bytes + status. */
  async function attempt(
    req: BaseRequest,
  ): Promise<{ status: number; headers: Headers; bytes: Uint8Array }> {
    await bucketFor(req.endpoint).acquire(req.signal);
    const ctl = new AbortController();
    const flags = { timedOut: false }; // set from the timer callback
    const timeoutMs = req.timeoutMs ?? rest.timeouts.defaultMs;
    const timer = time.setTimeout(() => {
      flags.timedOut = true;
      ctl.abort();
    }, timeoutMs);
    const onCallerAbort = (): void => {
      ctl.abort();
    };
    req.signal?.addEventListener('abort', onCallerAbort, { once: true });
    if (req.signal?.aborted === true) ctl.abort();

    const headers: Record<string, string> = { 'X-Kite-Version': options.version };
    if (req.auth !== undefined)
      headers['Authorization'] = `token ${req.auth.apiKey}:${req.auth.accessToken}`;
    let body: string | undefined;
    if (req.form !== undefined) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(req.form).toString();
    }
    const qs =
      req.query === undefined || [...req.query].length === 0 ? '' : `?${req.query.toString()}`;
    try {
      const response = await doFetch(`${base}${req.route}${qs}`, {
        method: req.method,
        headers,
        ...(body === undefined ? {} : { body }),
        credentials: 'omit',
        cache: 'no-store',
        // Review K-8: Kite REST does not redirect; never carry the Authorization header (or the
        // DELETE query with the token) to another host.
        redirect: 'error',
        signal: ctl.signal,
      });
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { status: response.status, headers: response.headers, bytes };
    } catch (error: unknown) {
      if (flags.timedOut) throw fail('KITE_TIMEOUT', req, 0, { transport: true, cause: error });
      if (req.signal?.aborted === true) throw fail('KITE_ABORTED', req, 0, { cause: error });
      throw fail('KITE_UNAVAILABLE', req, 0, { transport: true, cause: error });
    } finally {
      time.clearTimeout(timer);
      req.signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  /** Turns a non-2xx (or a 2xx error envelope) into the mapped AppError. */
  function httpError(
    req: BaseRequest,
    status: number,
    headers: Headers,
    parsed: unknown,
  ): AppError {
    const env = Envelope.parse(parsed);
    const errorType = env !== null && !env.ok ? env.errorType : undefined;
    const code = mapKiteError({ method: req.method, route: req.route, status, errorType });
    const message = env !== null && !env.ok ? env.message : undefined;
    logger.warn('kite: error response', {
      path: req.route,
      status,
      errorType: errorType ?? null,
      code,
      // Kite's text only in logs, length-capped and pattern-redacted (never shown to users).
      kiteMessage: message === undefined ? null : redactString(message.slice(0, 200)),
    });
    const retryAfterMs = parseRetryAfter(headers.get('Retry-After'), time.now());
    return fail(code, req, status, {
      ...(errorType === undefined ? {} : { errorType }),
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    });
  }

  const tryJson = (bytes: Uint8Array): unknown => {
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    } catch {
      return undefined;
    }
  };

  async function withRetries<T>(req: BaseRequest, once: () => Promise<T>): Promise<T> {
    const idempotent = req.method === 'GET';
    const max = idempotent ? rest.retry.maxAttempts : 1;
    for (let n = 1; ; n++) {
      const started = time.now();
      try {
        const result = await once();
        logger.debug('kite: ok', { path: req.route, attempt: n, ms: time.now() - started });
        return result;
      } catch (raw: unknown) {
        const error = AppError.from(raw);
        const info = retryInfo.get(error);
        const retryable =
          info !== undefined &&
          (info.transport || rest.retry.statuses.includes(info.status)) &&
          error.code !== 'KITE_ABORTED';
        if (!retryable || n >= max) {
          if (n > 1)
            logger.warn('kite: giving up', { path: req.route, attempts: n, code: error.code });
          throw error;
        }
        const exp = Math.min(rest.retry.capMs, rest.retry.baseMs * 2 ** (n - 1));
        let delay = Math.floor(random() * exp); // full jitter
        if (info.retryAfterMs !== undefined)
          delay = Math.max(delay, Math.min(info.retryAfterMs, rest.retry.maxRetryAfterMs));
        logger.info('kite: retrying', {
          path: req.route,
          attempt: n,
          code: error.code,
          delayMs: delay,
        });
        await sleep(delay, req);
      }
    }
  }

  return {
    buckets,
    json: (req, schema) =>
      withRetries(req, async () => {
        const { status, headers, bytes } = await attempt(req);
        const parsed = tryJson(bytes);
        if (status < 200 || status >= 300) throw httpError(req, status, headers, parsed);
        const env = Envelope.parse(parsed);
        if (env === null) {
          logger.warn('kite: unreadable body', {
            path: req.route,
            status,
            json: parsed !== undefined,
          });
          throw fail('KITE_RESPONSE_INVALID', req, status);
        }
        if (!env.ok) throw httpError(req, status, headers, parsed);
        const data = schema.safeParse(env.data);
        if (!data.success) {
          // Schema drift: report WHERE it differs (paths), never the values.
          const where = data.error.issues
            .slice(0, 5)
            .map((i) => i.path.map(String).join('.') || '(root)')
            .join(', ');
          logger.warn('kite: response schema mismatch', { path: req.route, fields: where });
          throw new AppError('KITE_RESPONSE_INVALID', {
            safeDetails: { path: req.route, status, fields: where.slice(0, 300) },
          });
        }
        return data.data;
      }),
    text: (req) =>
      withRetries(req, async () => {
        const { status, headers, bytes } = await attempt(req);
        if (status < 200 || status >= 300) throw httpError(req, status, headers, tryJson(bytes));
        // A 200 JSON error envelope instead of CSV.
        if (bytes[0] === 0x7b) {
          const env = Envelope.parse(tryJson(bytes));
          if (env !== null && !env.ok) throw httpError(req, status, headers, tryJson(bytes));
        }
        let plain: Uint8Array;
        try {
          plain = await gunzipIfNeeded(bytes);
        } catch (error: unknown) {
          throw fail('KITE_RESPONSE_INVALID', req, status, { cause: error });
        }
        return new TextDecoder('utf-8', { fatal: false }).decode(plain);
      }),
  };
}
