// A local MOCK of the Kite Connect endpoints used in Steps 4.2-4.3 (CLAUDE.md: never call real Kite).
// Behaviour follows the verified facts (EF-A; pykiteconnect 2f67c46): form POST /session/token with
// a SHA-256 checksum, GET /user/profile with "Authorization: token key:access", X-Kite-Version: 3,
// {status, data} / {status:"error", message, error_type} envelopes. Step 4.3: DELETE /session/token
// with api_key + access_token query parameters (EF-A "Logout / invalidation"; pykiteconnect
// invalidate_access_token), and a 403 TokenException once the token is flushed or invalidated.
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export const __TEST_ONLY__ = 'OCL_TEST_ONLY_7f3c';

export interface SeenRequest {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: string;
}

export interface MockKite {
  baseUrl: string;
  seen: SeenRequest[];
  /** request_tokens the "login" handed out (single use). */
  issueRequestToken(): string;
  /** Simulates the daily 6 AM flush / logout elsewhere: the access token stops working. */
  flushSessions(): void;
  /** The next GET /user/profile answers with this error instead. */
  failNextProfile(status: number, errorType: string): void;
  /** Requests are answered with a dropped connection (network failure). */
  setOffline(offline: boolean): void;
  close(): Promise<void>;
}

export const MOCK_USER_ID = 'AB1234';
export const MOCK_ACCESS_TOKEN = 'mockaccesstoken0123456789abcdef';

export interface MockKiteOptions {
  /** Fixed port (the instruments e2e build bakes the mock origin in). */
  port?: number;
  /** Extra routes (Step 5.1 e2e: instruments dumps). Return undefined to fall through. */
  extra?: (
    method: string,
    path: string,
  ) => { status: number; body: string | Buffer; headers?: Record<string, string> } | undefined;
}

export async function startMockKite(
  apiKey: string,
  apiSecret: string,
  options: MockKiteOptions = {},
): Promise<MockKite> {
  const seen: SeenRequest[] = [];
  const openTokens = new Set<string>();
  let counter = 0;
  let accessTokenValid = false;
  let profileFailure: { status: number; type: string } | null = null;
  let offline = false;
  const server: Server = createServer((req, res) => {
    if (offline) {
      req.socket.destroy();
      return;
    }
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      seen.push({ method: req.method ?? '', path, headers: req.headers, body });
      const send = (status: number, payload: unknown): void => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      const error = (status: number, type: string, message: string): void => {
        send(status, { status: 'error', message, data: null, error_type: type });
      };
      if (req.headers['x-kite-version'] !== '3') {
        error(400, 'InputException', 'Missing X-Kite-Version');
        return;
      }
      if (req.method === 'POST' && path === '/session/token') {
        if (!String(req.headers['content-type']).startsWith('application/x-www-form-urlencoded')) {
          error(400, 'InputException', 'Expected a form');
          return;
        }
        const form = new URLSearchParams(body);
        const key = form.get('api_key') ?? '';
        const token = form.get('request_token') ?? '';
        const checksum = form.get('checksum') ?? '';
        if (key !== apiKey || !openTokens.has(token)) {
          error(403, 'TokenException', 'Token is invalid or has expired.');
          return;
        }
        openTokens.delete(token); // single use
        const expected = createHash('sha256')
          .update(key + token + apiSecret)
          .digest('hex');
        if (checksum !== expected) {
          error(403, 'TokenException', 'Invalid `checksum`.');
          return;
        }
        accessTokenValid = true;
        send(200, {
          status: 'success',
          data: {
            user_id: MOCK_USER_ID,
            user_name: 'Asha Example',
            user_shortname: 'Asha',
            email: 'asha@example.test',
            broker: 'ZERODHA',
            access_token: MOCK_ACCESS_TOKEN,
            public_token: 'mockpublictoken',
            enctoken: 'mockenctoken-must-never-be-stored',
            refresh_token: '',
            login_time: '2026-11-29 10:00:00',
          },
        });
        return;
      }
      if (req.method === 'DELETE' && path === '/session/token') {
        const query = new URL(req.url ?? '/', 'http://x').searchParams;
        if (query.get('api_key') !== apiKey || query.get('access_token') !== MOCK_ACCESS_TOKEN) {
          error(400, 'InputException', 'Invalid `api_key` or `access_token`.');
          return;
        }
        accessTokenValid = false;
        send(200, { status: 'success', data: true });
        return;
      }
      if (req.method === 'GET' && path === '/user/profile') {
        if (profileFailure !== null) {
          const f = profileFailure;
          profileFailure = null;
          error(f.status, f.type, 'Injected failure.');
          return;
        }
        if (
          !accessTokenValid ||
          req.headers.authorization !== `token ${apiKey}:${MOCK_ACCESS_TOKEN}`
        ) {
          error(403, 'TokenException', 'Incorrect `api_key` or `access_token`.');
          return;
        }
        send(200, {
          status: 'success',
          data: { user_id: MOCK_USER_ID, user_name: 'Asha Example', email: 'asha@example.test' },
        });
        return;
      }
      if (
        req.headers.authorization === `token ${apiKey}:${MOCK_ACCESS_TOKEN}` &&
        accessTokenValid
      ) {
        const extra = options.extra?.(req.method ?? '', path);
        if (extra !== undefined) {
          res.writeHead(extra.status, { 'Content-Type': 'text/csv', ...extra.headers });
          res.end(extra.body);
          return;
        }
      }
      error(404, 'GeneralException', 'Route not found');
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${String(port)}`,
    seen,
    issueRequestToken() {
      counter++;
      const token = `mockrequesttoken${String(counter).padStart(8, '0')}`;
      openTokens.add(token);
      return token;
    },
    flushSessions() {
      accessTokenValid = false;
    },
    failNextProfile(status, errorType) {
      profileFailure = { status, type: errorType };
    },
    setOffline(value) {
      offline = value;
    },
    close: () =>
      new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      ),
  };
}
