// Backend API client (Step 3.8). Runs in the service worker only (one place refreshes, so two
// contexts can never present the same refresh token twice and trip reuse detection).
// - base URL from build config, JSON only, credentials omitted, timeout per request
// - Authorization: Bearer <access token>; missing/expiring token -> refresh first
// - 401 -> ONE shared refresh for all concurrent calls (single flight), then one retry
// - refresh refused (401/400) -> clean logout (tokens cleared) + SESSION_EXPIRED
// - responses validated with zod; problem+json -> AppError (never the server's raw text)
// - logs method, path and status only - never bodies, tokens or passwords
import {
  AppError,
  appErrorFromProblem,
  type Logger,
  problemSlug,
  TokenResponse,
} from '@ocl/shared';
import type { z } from 'zod';
import type { TokenStore } from './tokenStore';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  baseUrl: string;
  tokens: TokenStore;
  logger: Logger;
  fetch?: FetchLike;
  timeoutMs?: number;
  /** Called after a clean logout caused by a failed refresh. */
  onSessionEnded?: () => void;
}

export interface CallSpec<S extends z.ZodType> {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  /** Needs the access token (default true). */
  auth?: boolean;
  /** Response schema; omit for 202/204 answers whose body is not needed. */
  schema?: S;
}

export interface ApiClient {
  call<S extends z.ZodType = z.ZodType<Record<string, never>>>(
    spec: CallSpec<S>,
  ): Promise<z.output<S>>;
  /** Single-flight refresh (exposed for tests and for proactive refresh). */
  refresh(): Promise<void>;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const { tokens, logger } = options;
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? 15_000;
  let inflight: Promise<void> | null = null;

  async function send(
    method: string,
    path: string,
    body: unknown,
    bearer?: string,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: 'application/json, application/problem+json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (bearer !== undefined) headers['Authorization'] = `Bearer ${bearer}`;
    try {
      const response = await doFetch(`${baseUrl}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
      });
      logger.debug('api: response', { method, path: pathOnly(path), status: response.status });
      return response;
    } catch (error: unknown) {
      logger.warn('api: request failed', { method, path: pathOnly(path) });
      throw new AppError('API_UNAVAILABLE', { cause: error });
    }
  }

  async function readJson(response: Response): Promise<unknown> {
    const text = await response.text();
    if (text === '') return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }

  async function failure(response: Response): Promise<AppError> {
    return appErrorFromProblem(
      response.status,
      await readJson(response),
      response.headers.get('Retry-After'),
    );
  }

  async function doRefresh(): Promise<void> {
    const refreshToken = await tokens.getRefresh();
    if (refreshToken === undefined) {
      await tokens.clear();
      throw new AppError('NOT_SIGNED_IN');
    }
    const startedIn = tokens.generation();
    const response = await send('POST', '/api/v1/auth/refresh', { refreshToken });
    if (response.ok) {
      const parsed = TokenResponse.safeParse(await readJson(response));
      if (!parsed.success)
        throw new AppError('API_UNEXPECTED', { safeDetails: { path: 'refresh' } });
      // Step 3.9 (F4): signed out while this refresh was in flight -> do not bring tokens back.
      if (tokens.generation() !== startedIn) throw new AppError('NOT_SIGNED_IN');
      await tokens.save(parsed.data);
      return;
    }
    const error = await failure(response);
    if (response.status === 401 || response.status === 400) {
      // Refresh token unknown, expired, revoked or reused: the session is over. Clean logout.
      await tokens.clear();
      logger.info('api: session ended (refresh refused)', {
        problem: error.safeDetails['problem'] ?? null,
      });
      options.onSessionEnded?.();
      throw new AppError('SESSION_EXPIRED', { safeDetails: error.safeDetails });
    }
    throw error; // 429 / 5xx: keep the tokens, the user may retry
  }

  function refresh(): Promise<void> {
    inflight ??= doRefresh().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  async function accessToken(): Promise<string> {
    const current = await tokens.getAccess();
    if (current !== undefined) return current;
    await refresh();
    const fresh = await tokens.getAccess();
    if (fresh === undefined) throw new AppError('SESSION_EXPIRED');
    return fresh;
  }

  async function call<S extends z.ZodType>(spec: CallSpec<S>): Promise<z.output<S>> {
    const auth = spec.auth ?? true;
    let response: Response;
    if (!auth) {
      response = await send(spec.method, spec.path, spec.body);
    } else {
      const used = await accessToken();
      response = await send(spec.method, spec.path, spec.body, used);
      if (response.status === 401 && (await isUnauthorized(response.clone()))) {
        // Another call may already have refreshed while this one was in flight.
        const now = await tokens.getAccess();
        if (now === undefined || now === used) await refresh();
        response = await send(spec.method, spec.path, spec.body, await accessToken());
        if (response.status === 401 && (await isUnauthorized(response.clone()))) {
          await tokens.clear();
          options.onSessionEnded?.();
          throw new AppError('SESSION_EXPIRED');
        }
      }
    }
    if (!response.ok) throw await failure(response);
    if (spec.schema === undefined) {
      await response.text(); // drain
      return {} as z.output<S>;
    }
    const parsed = spec.schema.safeParse(await readJson(response));
    if (!parsed.success) {
      logger.warn('api: response fails schema', { path: pathOnly(spec.path) });
      throw new AppError('API_UNEXPECTED', { safeDetails: { path: pathOnly(spec.path) } });
    }
    return parsed.data;
  }

  async function isUnauthorized(response: Response): Promise<boolean> {
    const body = await readJson(response);
    const type = (body as { type?: unknown } | undefined)?.type;
    return typeof type === 'string' && problemSlug(type) === 'unauthorized';
  }

  return { call, refresh };
}

/** Path without query (cursors stay out of logs). */
function pathOnly(path: string): string {
  const q = path.indexOf('?');
  return (q < 0 ? path : path.slice(0, q)).slice(0, 120);
}
