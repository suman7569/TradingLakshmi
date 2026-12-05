// Background service worker (Step 2.2). Short-lived: Chrome stops it when idle,
// so it keeps no state in memory that matters (CLAUDE.md F2).
import {
  AppError,
  addHop,
  type OffscreenPingRequest,
  OffscreenReady,
  type WebSocketStatus,
  PING_VERSION,
  PingReply,
  PingRequest,
} from '@ocl/shared';
import { accountMessages, aiMessages, createLogger, kiteMessages, marketMessages } from '@ocl/shared';
import { createAccountHandlers, createApiClient, createTokenStore } from '../core/api';
import { chromeRuntime, createBusServer } from '../core/bus';
import { createBusClient } from '../core/bus/client';
import { openAppDb } from '../core/idb/appDb';
import { ACTIVE_DATE_KEY, createInstrumentsLoader } from '../core/market/instrumentsLoader';
import { WEBSOCKET_SUBSCRIPTIONS_KEY } from '../core/market/webSocketStorage';
import { deriveUniverse } from '../core/market/universe';
import { KITE_CONFIG } from '../config/kiteConfig';
import { createKiteClient } from '../core/kite/kiteClient';
import { createKiteHttp } from '../core/kite/rest/kiteHttp';
import { createKiteRestClient } from '../core/kite/rest/kiteRestClient';
import { createKiteConnectionService } from '../core/kite/kiteConnection';
import { createKiteLoginService } from '../core/kite/kiteLogin';
import { badgeFor } from '../core/kite/statusBadge';
import { createKiteSetupHandlers } from '../core/kite/kiteSetupHandlers';
import { createAiSetupHandlers } from '../core/ai/aiSetupHandlers';
import { chromeStorageAreas, createTypedStorage } from '../core/storage/chromeStorage';
import { DEFAULT_VAULT_CONFIG } from '../core/vault/config';
import { createVaultService } from '../core/vault/vault';
import { isFromPage } from '../shared/sender';
import { withTimeout } from '../shared/withTimeout';

const OFFSCREEN_PATH = 'src/offscreen/index.html';
const SIDEPANEL_PAGE = '/src/sidepanel/index.html';
const OFFSCREEN_PAGE = '/src/offscreen/index.html';
const OFFSCREEN_READY_TIMEOUT_MS = 5000;
const OFFSCREEN_TIMEOUT_MS = 3000;

let creatingOffscreen: Promise<void> | null = null;
let resolveOffscreenReady: (() => void) | null = null;

/** Resolves when the offscreen page reports that its listener is registered (ready handshake). */
function waitForOffscreenReady(): Promise<void> {
  return withTimeout(
    new Promise<void>((resolve) => {
      resolveOffscreenReady = resolve;
    }),
    OFFSCREEN_READY_TIMEOUT_MS,
    'offscreen ready',
  );
}

/** Creates the single offscreen document if it does not exist yet (ADR-005, reason WORKERS). */
async function ensureOffscreen(): Promise<void> {
  // Step 2.7 review: a creation already in progress must be awaited BEFORE asking getContexts,
  // which may already list the document while its listener is not registered yet.
  if (creatingOffscreen !== null) {
    await creatingOffscreen;
    return;
  }
  const url = chrome.runtime.getURL(OFFSCREEN_PATH);
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  if (existing.length > 0) return;
  creatingOffscreen ??= Promise.all([
    waitForOffscreenReady(),
    chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification:
        'Hosts Web Workers that decode market data and run analytics, and the Kite WebSocket.',
    }),
  ])
    .then(() => undefined)
    .finally(() => {
      creatingOffscreen = null;
    });
  await creatingOffscreen;
}

async function handlePing(request: PingRequest): Promise<PingReply> {
  await ensureOffscreen();
  const forward: OffscreenPingRequest = {
    v: PING_VERSION,
    type: 'ping.offscreen',
    target: 'offscreen',
    id: request.id,
    hops: addHop(request.hops, 'service-worker', Date.now()),
  };
  const raw: unknown = await withTimeout(
    chrome.runtime.sendMessage(forward),
    OFFSCREEN_TIMEOUT_MS,
    'offscreen ping',
  );
  return PingReply.parse(raw);
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (OffscreenReady.safeParse(message).success) {
    if (isFromPage(sender, OFFSCREEN_PAGE)) resolveOffscreenReady?.();
    return false;
  }
  const parsed = PingRequest.safeParse(message);
  if (!parsed.success) return false; // not ours (e.g. messages meant for the offscreen document)
  if (!isFromPage(sender, SIDEPANEL_PAGE)) {
    sendResponse({
      v: PING_VERSION,
      ok: false,
      id: parsed.data.id,
      error: { code: 'FORBIDDEN_SENDER', message: 'ping is only accepted from the side panel' },
    } satisfies PingReply);
    return false;
  }
  handlePing(parsed.data).then(sendResponse, (error: unknown) => {
    sendResponse({
      v: PING_VERSION,
      ok: false,
      id: parsed.data.id,
      error: {
        code: 'PING_FAILED',
        message: error instanceof Error ? error.message.slice(0, 300) : 'unknown',
      },
    } satisfies PingReply);
  });
  return true; // keep the channel open for the async reply
});

// ---------------------------------------------------------------- account (Step 3.8)
// The worker owns the backend API client and the tokens (AUTH_DESIGN 6): UI pages send typed
// account.* bus messages; tokens never leave this context.
const logger = createLogger({ scope: 'sw' });
const tokens = createTokenStore(createTypedStorage(chromeStorageAreas(), logger.child('storage')));
const api = createApiClient({
  baseUrl: __OCL_API_BASE_URL__,
  tokens,
  logger: logger.child('api'),
  onSessionEnded: () => {
    logger.info('session ended; signed out locally');
  },
});
createBusServer({
  registry: accountMessages,
  self: 'SERVICE_WORKER',
  runtime: chromeRuntime(),
  handlers: createAccountHandlers({
    api,
    tokens,
    logger: logger.child('account'),
    userAgent: navigator.userAgent,
  }),
  logger: logger.child('bus'),
});

// ---------------------------------------------------------------- Kite setup (Step 4.1)
// The vault lives here (one instance, operations serialised). The wizard's keys are sealed into it
// locally; nothing is sent over the network.
const storage = createTypedStorage(chromeStorageAreas(), logger.child('storage'));
const vault = createVaultService({
  storage,
  config: DEFAULT_VAULT_CONFIG,
  logger: logger.child('vault'),
});
const offscreenClient = createBusClient({
  registry: marketMessages,
  self: 'SERVICE_WORKER',
  runtime: chromeRuntime(),
  logger: logger.child('bus'),
});
const WS_RECOVERY_ALARM = 'market.ws.recovery';

async function offscreenExists(): Promise<boolean> {
  const url = chrome.runtime.getURL(OFFSCREEN_PATH);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  return contexts.length > 0;
}

async function syncWebSocket(
  credentials: { apiKey: string; accessToken: string } | null,
): Promise<WebSocketStatus> {
  const subscriptions = (await storage.get(WEBSOCKET_SUBSCRIPTIONS_KEY)) ?? [];
  if (subscriptions.length > 0) {
    await chrome.alarms.create(WS_RECOVERY_ALARM, {
      periodInMinutes: KITE_CONFIG.websocket.recoveryIntervalSeconds / 60,
    });
  } else {
    await chrome.alarms.clear(WS_RECOVERY_ALARM);
  }
  const exists = await offscreenExists();
  if (credentials !== null && subscriptions.length > 0) await ensureOffscreen();
  else if (!exists) {
    return {
      state: 'STOPPED',
      desiredCount: subscriptions.length,
      lastMessageAt: null,
      error: null,
    };
  }
  return offscreenClient.request('offscreen.ws.configure', { credentials, subscriptions });
}

async function syncCurrentWebSocket(): Promise<WebSocketStatus> {
  const status = await kiteConnection.status();
  const session = status.state === 'CONNECTED' ? await kiteConnection.activeSession() : null;
  return syncWebSocket(
    session === null ? null : { apiKey: session.apiKey, accessToken: session.accessToken },
  );
}

async function saveWebSocketSubscriptions(
  subscriptions: { instrumentToken: number; mode: 'ltp' | 'quote' | 'full' }[],
): Promise<void> {
  await storage.set(WEBSOCKET_SUBSCRIPTIONS_KEY, subscriptions);
}
// Step 4.4: ONE HTTP core per browser profile = one set of rate-limit buckets (KITE 5.2) for the
// session calls (login, check, disconnect) and the market-data client.
// Kite origin: always https://api.kite.trade in production builds (test builds may point at a
// local mock - manifest.config.ts resolveKiteApiBaseUrl).
const KITE_BASE_URL = __OCL_KITE_API_BASE_URL__;
const kiteHttp = createKiteHttp({
  baseUrl: KITE_BASE_URL,
  version: KITE_CONFIG.api.version,
  rest: KITE_CONFIG.rest,
  logger: logger.child('kite-api'),
});
const kiteClient = createKiteClient({ http: kiteHttp });
const KITE_EXPIRY_ALARM = 'kite.sessionExpiry';
// Step 4.3: connection state machine, daily expiry, disconnect/forget, badge.
const kiteConnection = createKiteConnectionService({
  vault,
  storage,
  client: kiteClient,
  config: {
    expiresAtLocal: KITE_CONFIG.session.expiresAtLocal,
    timeZone: KITE_CONFIG.session.timeZone,
    loginStateTtlSeconds: KITE_CONFIG.login.stateTtlSeconds,
  },
  logger: logger.child('kite-connection'),
  liveData: {
    stop: async () => {
      await syncWebSocket(null);
    },
  },
  indicator: {
    show: async (status) => {
      const badge = badgeFor(status);
      await chrome.action.setBadgeText({ text: badge.text });
      await chrome.action.setBadgeBackgroundColor({ color: badge.color });
      await chrome.action.setBadgeTextColor({ color: '#FFFFFF' });
      await chrome.action.setTitle({ title: badge.title });
    },
  },
  alarm: {
    // chrome.alarms wakes the worker even if no page is open (PERMISSIONS_JUSTIFICATION).
    schedule: (at) => chrome.alarms.create(KITE_EXPIRY_ALARM, { when: at }),
    clear: async () => {
      await chrome.alarms.clear(KITE_EXPIRY_ALARM);
    },
  },
});
// Market-data client (K4-K9). Callers arrive with Phase 5 (instruments, chain); every result
// feeds the connection state machine: 403 TokenException -> EXPIRED, Kite faults -> ERROR.
export const kiteRest = createKiteRestClient({
  http: kiteHttp,
  rest: KITE_CONFIG.rest,
  // Review K-1: credentials only while the state machine says a session exists.
  session: () => kiteConnection.activeSession(),
  observer: {
    onError: (error) => {
      kiteConnection.reportKiteError(error).catch((e: unknown) => {
        logger.warn('kite: state update failed', { error: e });
      });
    },
    onSuccess: () => {
      kiteConnection.reportKiteOk().catch((e: unknown) => {
        logger.warn('kite: state update failed', { error: e });
      });
    },
  },
});

// Step 4.5: background auto-lock. The vault also checks its deadlines on every use, but without
// this alarm an idle browser would keep the key in storage.session until the next access.
const VAULT_AUTOLOCK_ALARM = 'vault.autoLock';
void chrome.alarms.create(VAULT_AUTOLOCK_ALARM, { periodInMinutes: 1 });

// ---------------------------------------------------------------- instruments (Step 5.1)
const instruments = createInstrumentsLoader({
  storage,
  openDb: () => openAppDb(logger.child('idb')),
  session: () => kiteConnection.activeSession(),
  reportKiteError: (error) => kiteConnection.reportKiteError(error),
  acquireToken: async () => {
    const bucket = kiteHttp.buckets[KITE_CONFIG.rest.rateLimits.endpoints.instruments];
    await bucket?.acquire();
  },
  runExchange: async (job) => {
    await ensureOffscreen();
    return offscreenClient.request('offscreen.instruments.run', job);
  },
  alarms: {
    schedule: (name, at) => chrome.alarms.create(name, { when: at }),
    clear: async (name) => {
      await chrome.alarms.clear(name);
    },
  },
  config: {
    baseUrl: KITE_BASE_URL,
    exchanges: KITE_CONFIG.instruments.exchanges,
    fetchAfterLocal: KITE_CONFIG.instruments.fetchAfterLocal,
    timeZone: KITE_CONFIG.session.timeZone,
    keepDays: KITE_CONFIG.instruments.keepDays,
    maxDownloadBytes: KITE_CONFIG.instruments.maxDownloadBytes,
    maxCsvBytes: KITE_CONFIG.instruments.maxCsvBytes,
    batchRows: KITE_CONFIG.instruments.batchRows,
    retryMinutes: KITE_CONFIG.instruments.retryMinutes,
    stallSeconds: KITE_CONFIG.instruments.stallSeconds,
    timeoutMs: KITE_CONFIG.rest.timeouts.instrumentsMs,
    columns: KITE_CONFIG.rest.instruments.columns,
    retry: KITE_CONFIG.rest.retry,
  },
  logger: logger.child('instruments'),
});
createBusServer({
  registry: marketMessages,
  self: 'SERVICE_WORKER',
  runtime: chromeRuntime(),
  handlers: {
    'market.ws.subscriptions': async ({ subscriptions }) => {
      await saveWebSocketSubscriptions(subscriptions);
      return syncCurrentWebSocket();
    },
    'market.quote': ({ keys }) => kiteRest.getQuote(keys),
    'market.underlyings': async () => {
      const db = await openAppDb(logger.child('idb'));
      try {
        const active = await db.get('meta', ACTIVE_DATE_KEY);
        const tradingDate = typeof active?.value === 'string' ? active.value : undefined;
        const records =
          tradingDate === undefined
            ? []
            : await db
                .getAllFromIndex('instruments', 'by_segment', IDBKeyRange.only(['NFO-OPT']))
                .catch(async () => {
                  const all = await db.getAll('instruments');
                  return all.filter((r) => r.tradingDate === tradingDate);
                })
                .then((rows) => rows.filter((r) => r.tradingDate === tradingDate));
        // BFO options are separate from NFO-OPT.
        const bfo =
          tradingDate === undefined
            ? []
            : await db
                .getAll('instruments')
                .then((all) =>
                  all.filter((r) => r.tradingDate === tradingDate && r.segment === 'BFO-OPT'),
                );
        return deriveUniverse([...records, ...bfo], undefined, tradingDate);
      } finally {
        db.close();
      }
    },
    'market.instruments.status': () => instruments.status(),
    'market.instruments.load': ({ force }) =>
      instruments.maybeRun({ force: force === true, reason: 'user' }),
    'market.instruments.progress': async (p) => {
      await instruments.onProgress(p);
      return {};
    },
  },
  logger: logger.child('bus'),
});
// Kite just connected -> a pending load ("connect Kite first") starts by itself.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'session' || !('kite.status' in changes)) return;
  const next = changes['kite.status'].newValue as { state?: unknown } | undefined;
  if (next?.state === 'CONNECTED') {
    instruments.onKiteConnected().catch((error: unknown) => {
      logger.warn('instruments: start after connect failed', { error });
    });
  }
  syncCurrentWebSocket().catch((error: unknown) => {
    logger.warn('market websocket: session sync failed', { code: AppError.from(error).code });
  });
});
// Worker start: load if due (covers browser restarts and missed alarms).
instruments.maybeRun({ reason: 'startup' }).catch((error: unknown) => {
  logger.warn('instruments: startup check failed', { error });
});

chrome.alarms.onAlarm.addListener((fired) => {
  if (fired.name === WS_RECOVERY_ALARM) {
    syncCurrentWebSocket().catch((error: unknown) => {
      logger.warn('market websocket: recovery failed', { code: AppError.from(error).code });
    });
    return;
  }
  if (fired.name.startsWith('instruments.')) {
    instruments.onAlarm(fired.name).catch((error: unknown) => {
      logger.error('instruments: alarm failed', { error });
    });
    return;
  }
  if (fired.name === VAULT_AUTOLOCK_ALARM) {
    vault
      .autoLock()
      .then(async (locked) => {
        if (locked) await kiteConnection.status(); // badge + status bar follow the lock
      })
      .catch((error: unknown) => {
        logger.error('vault: auto-lock alarm failed', { error });
      });
    return;
  }
  if (fired.name !== KITE_EXPIRY_ALARM) return;
  kiteConnection.onExpiryAlarm().catch((error: unknown) => {
    logger.error('kite: expiry alarm failed', { error });
  });
});
// Worker start (browser start, update, wake-up): reconcile once so the badge is right.
kiteConnection.status().catch((error: unknown) => {
  logger.warn('kite: initial status failed', { error });
});
syncCurrentWebSocket().catch((error: unknown) => {
  logger.warn('market websocket: initial sync failed', { code: AppError.from(error).code });
});

createBusServer({
  registry: kiteMessages,
  self: 'SERVICE_WORKER',
  runtime: chromeRuntime(),
  handlers: createKiteSetupHandlers({
    vault,
    // Step 4.2: login + token exchange with the official Kite endpoints (KITE_CONFIG).
    login: createKiteLoginService({
      vault,
      storage,
      client: kiteClient,
      config: {
        loginUrl: KITE_CONFIG.login.url,
        stateTtlSeconds: KITE_CONFIG.login.stateTtlSeconds,
        redirectUrl: chrome.identity.getRedirectURL(),
      },
      logger: logger.child('kite-login'),
    }),
    connection: kiteConnection,
    logger: logger.child('kite'),
  }),
  logger: logger.child('bus'),
});

createBusServer({
  registry: aiMessages,
  self: 'SERVICE_WORKER',
  runtime: chromeRuntime(),
  handlers: createAiSetupHandlers({
    storage,
    vault,
    logger: logger.child('ai-setup'),
  }),
  logger: logger.child('bus'),
});
