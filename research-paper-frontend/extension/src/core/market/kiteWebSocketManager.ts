import { AppError } from '@ocl/shared';
import type { KiteTick } from './kiteTicks';
import { parseKiteTickFrame } from './kiteTicks';

export type LiveMode = 'ltp' | 'quote' | 'full';
export interface LiveSubscription {
  instrumentToken: number;
  mode: LiveMode;
}
export interface LiveCredentials {
  apiKey: string;
  accessToken: string;
}
export type WebSocketState = 'STOPPED' | 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'FAILED';
export interface WebSocketStatus {
  state: WebSocketState;
  desiredCount: number;
  lastMessageAt: number | null;
  error: string | null;
}

export interface WebSocketHandlers {
  open(): void;
  message(data: unknown): void;
  close(): void;
  error(): void;
}
export interface WebSocketConnection {
  send(data: string): void;
  close(): void;
}
export type WebSocketFactory = (url: string, handlers: WebSocketHandlers) => WebSocketConnection;

export interface WebSocketManagerConfig {
  url: string;
  maxInstrumentsPerConnection: number;
  connectTimeoutMs: number;
  reconnectBaseMs: number;
  reconnectCapMs: number;
  reconnectMaxAttempts: number;
  silenceTimeoutMs: number;
  tickBatchMs: number;
  staleAfterMs: number;
}

export interface WebSocketManagerDeps {
  config: WebSocketManagerConfig;
  socketFactory: WebSocketFactory;
  onTicks(ticks: KiteTick[]): void;
  onStatus(status: WebSocketStatus): void;
  now?: () => number;
  random?: () => number;
  schedule?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  cancel?: (timer: ReturnType<typeof setTimeout>) => void;
}

const modes = ['ltp', 'quote', 'full'] as const;
const UINT32_MAX = 0xffff_ffff;

export function createKiteWebSocketManager(deps: WebSocketManagerDeps) {
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const schedule = deps.schedule ?? ((fn, ms) => setTimeout(fn, ms));
  const cancel = deps.cancel ?? clearTimeout;
  const desired = new Map<number, LiveMode>();
  const lastTickAt = new Map<number, number>();
  const pendingTicks = new Map<number, KiteTick>();
  let credentials: LiveCredentials | null = null;
  let socket: WebSocketConnection | null = null;
  let state: WebSocketState = 'STOPPED';
  let error: string | null = null;
  let lastMessageAt: number | null = null;
  let retryAttempt = 0;
  let generation = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  let batchTimer: ReturnType<typeof setTimeout> | null = null;
  let online = true;

  const status = (): WebSocketStatus => ({
    state,
    desiredCount: desired.size,
    lastMessageAt,
    error,
  });
  const publishStatus = (): void => {
    deps.onStatus(status());
  };
  const clearTimer = (timer: ReturnType<typeof setTimeout> | null): null => {
    if (timer !== null) cancel(timer);
    return null;
  };
  const send = (payload: { a: string; v: unknown }): void => {
    if (socket !== null && state === 'CONNECTED') socket.send(JSON.stringify(payload));
  };
  const groupedTokens = (tokens: number[]): Map<LiveMode, number[]> => {
    const groups = new Map<LiveMode, number[]>(modes.map((mode) => [mode, []]));
    for (const token of tokens) {
      const mode = desired.get(token);
      if (mode !== undefined) groups.get(mode)?.push(token);
    }
    return groups;
  };
  const sendModeGroups = (tokens: number[]): void => {
    for (const [mode, group] of groupedTokens(tokens)) {
      if (group.length > 0) send({ a: 'mode', v: [mode, group] });
    }
  };
  const clearConnectionTimers = (): void => {
    retryTimer = clearTimer(retryTimer);
    watchdogTimer = clearTimer(watchdogTimer);
    connectTimer = clearTimer(connectTimer);
  };
  const disconnectSocket = (): void => {
    const current = socket;
    socket = null;
    if (current !== null) current.close();
  };

  function processBinary(buffer: ArrayBuffer): void {
    try {
      const frame = parseKiteTickFrame(buffer, { includeDepth: false, includeOhlc: false });
      if (frame.unknownPackets > 0) error = `unknown-packets:${String(frame.unknownPackets)}`;
      for (const tick of frame.ticks) {
        if (!desired.has(tick.instrumentToken)) continue;
        lastTickAt.set(tick.instrumentToken, now());
        pendingTicks.set(tick.instrumentToken, tick);
      }
      if (pendingTicks.size > 0) armBatch();
      if (frame.unknownPackets > 0) publishStatus();
    } catch (cause: unknown) {
      error = AppError.from(cause, 'WS_PACKET_INVALID').code;
      publishStatus();
    }
  }

  function armBatch(): void {
    if (batchTimer !== null) return;
    batchTimer = schedule(() => {
      batchTimer = null;
      const batch = [...pendingTicks.values()];
      pendingTicks.clear();
      if (batch.length > 0) deps.onTicks(batch);
    }, deps.config.tickBatchMs);
  }

  function armWatchdog(currentGeneration: number): void {
    watchdogTimer = schedule(
      () => {
        if (currentGeneration !== generation || state !== 'CONNECTED') return;
        const silentFor = lastMessageAt === null ? 0 : now() - lastMessageAt;
        if (silentFor >= deps.config.silenceTimeoutMs) {
          error = 'KITE_WS_SILENT';
          generation++;
          disconnectSocket();
          queueReconnect();
          return;
        }
        armWatchdog(currentGeneration);
      },
      Math.min(1000, Math.max(100, Math.floor(deps.config.silenceTimeoutMs / 4))),
    );
  }

  function queueReconnect(): void {
    if (credentials === null || desired.size === 0 || !online) {
      state = 'STOPPED';
      publishStatus();
      return;
    }
    if (retryAttempt >= deps.config.reconnectMaxAttempts) {
      state = 'FAILED';
      error = 'WS_RECONNECT_EXHAUSTED';
      publishStatus();
      return;
    }
    retryAttempt++;
    const ceiling = Math.min(
      deps.config.reconnectCapMs,
      deps.config.reconnectBaseMs * 2 ** (retryAttempt - 1),
    );
    retryTimer = schedule(
      () => {
        retryTimer = null;
        connect(true);
      },
      Math.floor(random() * ceiling),
    );
    state = 'RECONNECTING';
    publishStatus();
  }

  function connect(isReconnect: boolean): void {
    if (credentials === null || desired.size === 0) {
      state = 'STOPPED';
      publishStatus();
      return;
    }
    generation++;
    const currentGeneration = generation;
    const url = new URL(deps.config.url);
    url.searchParams.set('api_key', credentials.apiKey);
    url.searchParams.set('access_token', credentials.accessToken);
    state = isReconnect ? 'RECONNECTING' : 'CONNECTING';
    error = null;
    publishStatus();
    try {
      socket = deps.socketFactory(url.toString(), {
        open: () => {
          if (currentGeneration !== generation) return;
          connectTimer = clearTimer(connectTimer);
          retryAttempt = 0;
          state = 'CONNECTED';
          lastMessageAt = now();
          const all = [...desired.keys()];
          if (all.length > 0) send({ a: 'subscribe', v: all });
          sendModeGroups(all);
          publishStatus();
          armWatchdog(currentGeneration);
        },
        message: (data) => {
          if (currentGeneration !== generation) return;
          lastMessageAt = now();
          if (data instanceof ArrayBuffer) {
            processBinary(data);
            return;
          }
          if (data instanceof Blob) {
            void data.arrayBuffer().then(
              (buffer) => {
                if (currentGeneration === generation) {
                  lastMessageAt = now();
                  processBinary(buffer);
                }
              },
              () => {
                if (currentGeneration === generation) {
                  error = 'WS_PACKET_INVALID';
                  publishStatus();
                }
              },
            );
            return;
          }
          if (typeof data === 'string') {
            try {
              const parsed: unknown = JSON.parse(data);
              if (
                typeof parsed === 'object' &&
                parsed !== null &&
                'type' in parsed &&
                (parsed.type === 'error' || parsed.type === 'message')
              ) {
                error = parsed.type === 'error' ? 'KITE_WS_ERROR' : null;
                publishStatus();
              }
            } catch {
              error = 'WS_PACKET_INVALID';
              publishStatus();
            }
          }
        },
        close: () => {
          if (currentGeneration !== generation) return;
          socket = null;
          clearConnectionTimers();
          queueReconnect();
        },
        error: () => {
          if (currentGeneration !== generation) return;
          error = 'KITE_WS_ERROR';
          publishStatus();
        },
      });
    } catch (cause: unknown) {
      socket = null;
      error = AppError.from(cause, 'KITE_UNAVAILABLE').code;
      queueReconnect();
      return;
    }
    connectTimer = schedule(() => {
      if (currentGeneration !== generation || (state !== 'CONNECTING' && state !== 'RECONNECTING'))
        return;
      error = 'KITE_TIMEOUT';
      generation++;
      disconnectSocket();
      queueReconnect();
    }, deps.config.connectTimeoutMs);
  }

  function validateDesired(next: readonly LiveSubscription[]): Map<number, LiveMode> {
    if (next.length > deps.config.maxInstrumentsPerConnection)
      throw new AppError('WS_SUBSCRIPTION_LIMIT', {
        safeDetails: { requested: next.length, limit: deps.config.maxInstrumentsPerConnection },
      });
    const result = new Map<number, LiveMode>();
    for (const item of next) {
      if (
        !Number.isInteger(item.instrumentToken) ||
        item.instrumentToken < 0 ||
        item.instrumentToken > UINT32_MAX ||
        !modes.includes(item.mode)
      )
        throw new AppError('INVALID_MESSAGE');
      result.set(item.instrumentToken, item.mode);
    }
    if (result.size > deps.config.maxInstrumentsPerConnection)
      throw new AppError('WS_SUBSCRIPTION_LIMIT', {
        safeDetails: { requested: result.size, limit: deps.config.maxInstrumentsPerConnection },
      });
    return result;
  }

  function updateSubscriptions(next: readonly LiveSubscription[]): WebSocketStatus {
    const updated = validateDesired(next);
    const hadConnection = socket !== null || state === 'CONNECTING' || state === 'RECONNECTING';
    const removed = [...desired.keys()].filter((token) => !updated.has(token));
    const added = [...updated.keys()].filter((token) => !desired.has(token));
    const changed = [...updated.keys()].filter(
      (token) => desired.has(token) && desired.get(token) !== updated.get(token),
    );
    desired.clear();
    for (const [token, mode] of updated) desired.set(token, mode);
    for (const token of [...removed, ...changed]) {
      lastTickAt.delete(token);
      pendingTicks.delete(token);
    }
    if (removed.length > 0) send({ a: 'unsubscribe', v: removed });
    if (added.length > 0) {
      send({ a: 'subscribe', v: added });
      sendModeGroups(added);
    }
    sendModeGroups(changed);

    if (desired.size === 0) {
      generation++;
      clearConnectionTimers();
      disconnectSocket();
      pendingTicks.clear();
      state = 'STOPPED';
      publishStatus();
    } else if (socket === null && credentials !== null && !hadConnection) {
      retryAttempt = 0;
      connect(false);
    }
    publishStatus();
    return status();
  }

  return {
    configure(nextCredentials: LiveCredentials | null): WebSocketStatus {
      const changed =
        credentials?.apiKey !== nextCredentials?.apiKey ||
        credentials?.accessToken !== nextCredentials?.accessToken;
      credentials = nextCredentials;
      if (nextCredentials === null) {
        generation++;
        clearConnectionTimers();
        disconnectSocket();
        state = 'STOPPED';
        error = null;
        lastMessageAt = null;
        publishStatus();
      } else if (changed && desired.size > 0) {
        generation++;
        clearConnectionTimers();
        disconnectSocket();
        retryAttempt = 0;
        connect(false);
      } else if (socket === null && desired.size > 0 && state !== 'FAILED') {
        retryAttempt = 0;
        connect(false);
      }
      return status();
    },
    applyConfiguration(
      nextCredentials: LiveCredentials | null,
      nextSubscriptions: readonly LiveSubscription[],
    ): WebSocketStatus {
      const updated = validateDesired(nextSubscriptions);
      const credentialsChanged =
        credentials?.apiKey !== nextCredentials?.apiKey ||
        credentials?.accessToken !== nextCredentials?.accessToken;
      if (!credentialsChanged) {
        credentials = nextCredentials;
        return updateSubscriptions(nextSubscriptions);
      }

      for (const [token, mode] of desired) {
        if (updated.get(token) !== mode) {
          lastTickAt.delete(token);
          pendingTicks.delete(token);
        }
      }
      desired.clear();
      for (const [token, mode] of updated) desired.set(token, mode);
      credentials = nextCredentials;
      generation++;
      clearConnectionTimers();
      batchTimer = clearTimer(batchTimer);
      disconnectSocket();
      pendingTicks.clear();
      lastTickAt.clear();
      retryAttempt = 0;
      error = null;
      lastMessageAt = null;
      if (credentials !== null && desired.size > 0) connect(false);
      else {
        state = 'STOPPED';
        publishStatus();
      }
      return status();
    },
    setSubscriptions: updateSubscriptions,
    getStatus: status,
    getLastTickAt: (token: number): number | undefined => lastTickAt.get(token),
    getStaleTokens(at = now()): number[] {
      return [...desired.keys()].filter((token) => {
        const tickAt = lastTickAt.get(token);
        return tickAt === undefined || at - tickAt > deps.config.staleAfterMs;
      });
    },
    setOnline(value: boolean): void {
      if (online === value) return;
      online = value;
      if (!online) {
        generation++;
        clearConnectionTimers();
        disconnectSocket();
        state = 'STOPPED';
        publishStatus();
      } else if (credentials !== null && desired.size > 0) {
        retryAttempt = 0;
        connect(false);
      }
    },
    dispose(): void {
      generation++;
      clearConnectionTimers();
      batchTimer = clearTimer(batchTimer);
      disconnectSocket();
      state = 'STOPPED';
      pendingTicks.clear();
      publishStatus();
    },
  };
}

export function browserWebSocketFactory(
  url: string,
  handlers: WebSocketHandlers,
): WebSocketConnection {
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => {
    handlers.open();
  };
  ws.onmessage = (event: MessageEvent) => {
    handlers.message(event.data);
  };
  ws.onclose = () => {
    handlers.close();
  };
  ws.onerror = () => {
    handlers.error();
  };
  return {
    send: (data) => {
      ws.send(data);
    },
    close: () => {
      ws.close();
    },
  };
}
