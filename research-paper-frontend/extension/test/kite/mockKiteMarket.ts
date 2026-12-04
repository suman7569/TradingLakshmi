// A scriptable local MOCK of the Kite market-data endpoints (Step 4.4; CLAUDE.md: never call real
// Kite). Each test scripts the answers per "METHOD /path" (status, JSON / CSV / raw bytes,
// headers, delay, dropped connection) and gets every request back with its arrival time.
// Default answers follow the verified shapes (EF-A; gokiteconnect/kiteconnectjs re-checked
// 2026-11-29). Requests without X-Kite-Version: 3 or without the expected Authorization fail.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export const __TEST_ONLY__ = 'OCL_TEST_ONLY_7f3c';

export const MARKET_API_KEY = 'kitetestkey1234';
export const MARKET_TOKEN = 'mockmarkettoken0123456789abcdef';

export interface SeenMarketRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage['headers'];
  at: number;
}

export interface Reply {
  status?: number;
  json?: unknown;
  text?: string;
  bytes?: Uint8Array;
  headers?: Record<string, string>;
  delayMs?: number;
  /** Drop the connection without an answer (network failure). */
  destroy?: boolean;
  /** Step 5.1: send the body in pieces of this many bytes (streaming tests). */
  chunkSize?: number;
  /** Drop the connection after sending this many body bytes (mid-stream failure). */
  dropAfterBytes?: number;
}

export type Responder = (req: SeenMarketRequest) => Reply;

export interface MockMarket {
  baseUrl: string;
  seen: SeenMarketRequest[];
  /** Script one route; a list is consumed in order, the last entry repeats. */
  on(route: string, replies: Reply | Reply[] | Responder): void;
  count(route: string): number;
  close(): Promise<void>;
}

export const ok = (data: unknown): Reply => ({ status: 200, json: { status: 'success', data } });
export const kiteError = (status: number, errorType: string, message = 'Mock error.'): Reply => ({
  status,
  json: { status: 'error', message, data: null, error_type: errorType },
});

export async function startMockMarket(): Promise<MockMarket> {
  const seen: SeenMarketRequest[] = [];
  const scripts = new Map<string, Reply[] | Responder>();
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const record: SeenMarketRequest = {
      method: req.method ?? '',
      path: url.pathname,
      query: url.searchParams,
      headers: req.headers,
      at: Date.now(),
    };
    seen.push(record);
    const route = `${record.method} ${record.path}`;
    let reply: Reply;
    if (req.headers['x-kite-version'] !== '3') reply = kiteError(400, 'InputException');
    else if (req.headers.authorization !== `token ${MARKET_API_KEY}:${MARKET_TOKEN}`)
      reply = kiteError(403, 'TokenException', 'Incorrect `api_key` or `access_token`.');
    else {
      const script = scripts.get(route);
      if (script === undefined) reply = kiteError(404, 'GeneralException', 'Route not found');
      else if (typeof script === 'function') reply = script(record);
      else
        reply =
          (script.length > 1 ? script.shift() : script[0]) ?? kiteError(500, 'GeneralException');
    }
    const send = (): void => {
      if (reply.destroy === true) {
        req.socket.destroy();
        return;
      }
      const headers: Record<string, string> = { ...reply.headers };
      let body: string | Uint8Array = '';
      if (reply.json !== undefined) {
        headers['Content-Type'] ??= 'application/json';
        body = JSON.stringify(reply.json);
      } else if (reply.text !== undefined) {
        headers['Content-Type'] ??= 'text/csv';
        body = reply.text;
      } else if (reply.bytes !== undefined) body = reply.bytes;
      res.writeHead(reply.status ?? 200, headers);
      const bytes = typeof body === 'string' ? Buffer.from(body) : Buffer.from(body);
      if (reply.chunkSize === undefined && reply.dropAfterBytes === undefined) {
        res.end(bytes);
        return;
      }
      const size = reply.chunkSize ?? 65_536;
      let at = 0;
      const next = (): void => {
        if (reply.dropAfterBytes !== undefined && at >= reply.dropAfterBytes) {
          req.socket.destroy();
          return;
        }
        if (at >= bytes.length) {
          res.end();
          return;
        }
        res.write(bytes.subarray(at, at + size));
        at += size;
        setImmediate(next);
      };
      next();
    };
    if (reply.delayMs === undefined) send();
    else setTimeout(send, reply.delayMs);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${String(port)}`,
    seen,
    on(route, replies) {
      scripts.set(
        route,
        typeof replies === 'function' ? replies : Array.isArray(replies) ? [...replies] : [replies],
      );
    },
    count: (route) => seen.filter((r) => `${r.method} ${r.path}` === route).length,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
