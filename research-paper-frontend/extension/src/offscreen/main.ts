// Offscreen document (Step 2.2): an invisible page that lives longer than the service
// worker and can start Web Workers (ADR-005). Later it will hold the Kite WebSocket.
import {
  addHop,
  AppError,
  createLogger,
  MarketTickBatch,
  type InstrumentsJob,
  InstrumentsJobResult,
  marketMessages,
  OffscreenPingRequest,
  type OffscreenReady,
  PING_VERSION,
  PingReply,
  type WorkerPingRequest,
} from '@ocl/shared';
import { createBusClient } from '../core/bus/client';
import { chromeRuntime } from '../core/bus/runtime';
import { createBusServer } from '../core/bus/server';
import { isFromServiceWorker } from '../shared/sender';
import { withTimeout } from '../shared/withTimeout';
import { KITE_CONFIG } from '../config/kiteConfig';
import {
  browserWebSocketFactory,
  createKiteWebSocketManager,
  type WebSocketStatus,
} from '../core/market/kiteWebSocketManager';
import type { KiteTick } from '../core/market/kiteTicks';

const WORKER_TIMEOUT_MS = 2000;
const worker = new Worker(new URL('../workers/ping.worker.ts', import.meta.url), {
  type: 'module',
});

function askWorker(request: WorkerPingRequest): Promise<unknown> {
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent<unknown>): void => {
      worker.removeEventListener('message', onMessage);
      resolve(event.data);
    };
    worker.addEventListener('message', onMessage);
    worker.postMessage(request);
  });
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  const parsed = OffscreenPingRequest.safeParse(message);
  if (!parsed.success) return false;
  if (!isFromServiceWorker(sender)) return false;
  const request: WorkerPingRequest = {
    v: PING_VERSION,
    type: 'ping.worker',
    id: parsed.data.id,
    hops: addHop(parsed.data.hops, 'offscreen', Date.now()),
  };
  withTimeout(askWorker(request), WORKER_TIMEOUT_MS, 'worker ping')
    .then((raw) => {
      sendResponse(PingReply.parse(raw));
    })
    .catch((error: unknown) => {
      sendResponse({
        v: PING_VERSION,
        ok: false,
        id: parsed.data.id,
        error: {
          code: 'WORKER_FAILED',
          message: error instanceof Error ? error.message.slice(0, 300) : 'unknown',
        },
      } satisfies PingReply);
    });
  return true;
});

// Ready handshake: tell the service worker the listener above is registered.
const ready: OffscreenReady = { v: PING_VERSION, type: 'offscreen.ready' };
void chrome.runtime.sendMessage(ready);

// ---------------------------------------------------------------- instruments (Step 5.1)
// The service worker sends one exchange at a time; the parse runs in a dedicated Web Worker so this
// page's main thread - shared with the side panel and popup in the same renderer - stays free (F2).
const logger = createLogger({ scope: 'offscreen' });
const progressClient = createBusClient({
  registry: marketMessages,
  self: 'OFFSCREEN',
  runtime: chromeRuntime(),
  logger: logger.child('bus'),
});

// Chrome's offscreen document has no lifetime limit with WORKERS. It survives service-worker
// suspension; if Chrome closes it, the service worker's recovery alarm recreates it and replays
// the non-secret desired subscriptions from storage.session with the current live session.
const webSocket = createKiteWebSocketManager({
  config: KITE_CONFIG.websocket,
  socketFactory: browserWebSocketFactory,
  onTicks: (ticks: KiteTick[]) => {
    const batch = MarketTickBatch.parse({ type: 'market.ws.ticks', ticks });
    chrome.runtime.sendMessage(batch).catch((error: unknown) => {
      logger.warn('market ticks: delivery failed', { code: AppError.from(error).code });
    });
  },
  onStatus: (status: WebSocketStatus) => {
    void chrome.storage.session.set({ 'market.ws.status': status }).catch((error: unknown) => {
      logger.warn('market websocket: status persistence failed', {
        code: AppError.from(error).code,
      });
    });
    logger.info('market websocket: state', {
      state: status.state,
      desiredCount: status.desiredCount,
      error: status.error,
    });
  },
});
globalThis.addEventListener('offline', () => {
  webSocket.setOnline(false);
});
globalThis.addEventListener('online', () => {
  webSocket.setOnline(true);
});

let running: Promise<unknown> = Promise.resolve();

function runInWorker(job: InstrumentsJob): Promise<InstrumentsJobResult> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../workers/instruments.worker.ts', import.meta.url), {
      type: 'module',
      name: 'instruments',
    });
    const finish = (): void => {
      w.terminate(); // frees the worker's memory after every exchange
    };
    w.addEventListener('message', (event: MessageEvent<unknown>) => {
      const data = event.data as { type?: unknown; ok?: unknown; data?: unknown; error?: unknown };
      if (data.type === 'progress') {
        const p = event.data as {
          rows: number;
          badRows: number;
          bytes: number;
          totalBytes: number | null;
        };
        // Fire and forget: a lost progress event only delays the bar, never the job.
        progressClient
          .request('market.instruments.progress', {
            jobId: job.jobId,
            exchange: job.exchange,
            rows: p.rows,
            badRows: p.badRows,
            bytes: p.bytes,
            totalBytes: p.totalBytes,
          })
          .catch(() => undefined);
        return;
      }
      if (data.type !== 'result') return;
      finish();
      if (data.ok === true) resolve(InstrumentsJobResult.parse(data.data));
      else reject(AppError.fromWire(data.error));
    });
    w.addEventListener('error', () => {
      finish();
      reject(new AppError('INTERNAL', { safeDetails: { reason: 'instruments-worker-crashed' } }));
    });
    w.postMessage({ type: 'run', job });
  });
}

createBusServer({
  registry: marketMessages,
  self: 'OFFSCREEN',
  runtime: chromeRuntime(),
  handlers: {
    // One job at a time (the service worker also sends them one by one).
    'offscreen.instruments.run': (job) => {
      const next = running.then(
        () => runInWorker(job),
        () => runInWorker(job),
      );
      running = next.catch(() => undefined);
      return next;
    },
    'offscreen.ws.configure': ({ credentials, subscriptions }) => {
      return webSocket.applyConfiguration(credentials, subscriptions);
    },
  },
  logger: logger.child('bus'),
});
