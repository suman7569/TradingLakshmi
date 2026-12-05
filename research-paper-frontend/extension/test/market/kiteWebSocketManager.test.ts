import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createKiteWebSocketManager,
  type WebSocketConnection,
  type WebSocketFactory,
  type WebSocketHandlers,
} from '../../src/core/market/kiteWebSocketManager';
import type { KiteTick } from '../../src/core/market/kiteTicks';

class MockKiteWebSocketServer implements WebSocketConnection {
  readonly sent: string[] = [];
  closed = false;

  constructor(
    readonly url: string,
    private readonly handlers: WebSocketHandlers,
  ) {}

  open(): void {
    this.handlers.open();
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.handlers.close();
  }

  disconnect(): void {
    this.handlers.close();
  }

  sendBinary(data: ArrayBuffer): void {
    this.handlers.message(data);
  }

  sendMessage(data: unknown): void {
    this.handlers.message(data);
  }

  requests(): { a: string; v: unknown }[] {
    return this.sent.map((data) => JSON.parse(data) as { a: string; v: unknown });
  }
}

const config = {
  url: 'wss://ws.kite.trade',
  maxInstrumentsPerConnection: 2,
  connectTimeoutMs: 2000,
  reconnectBaseMs: 200,
  reconnectCapMs: 1000,
  reconnectMaxAttempts: 4,
  silenceTimeoutMs: 4000,
  tickBatchMs: 50,
  staleAfterMs: 500,
};

function makeManager(overrides: Partial<typeof config> = {}, random: () => number = () => 0) {
  const sockets: MockKiteWebSocketServer[] = [];
  const batches: KiteTick[][] = [];
  const statuses: string[] = [];
  const managerConfig = { ...config, ...overrides };
  const socketFactory: WebSocketFactory = (url, handlers) => {
    const server = new MockKiteWebSocketServer(url, handlers);
    sockets.push(server);
    return server;
  };
  const manager = createKiteWebSocketManager({
    config: managerConfig,
    socketFactory,
    onTicks: (ticks) => batches.push(ticks),
    onStatus: (status) => statuses.push(status.state),
    random,
  });
  return { manager, sockets, batches, statuses };
}

function ltpFrame(token: number, lastPrice: number): ArrayBuffer {
  const buffer = new ArrayBuffer(12);
  const view = new DataView(buffer);
  view.setUint16(0, 1);
  view.setUint16(2, 8);
  view.setUint32(4, token);
  view.setUint32(8, lastPrice);
  return buffer;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('offscreen Kite WebSocket manager', () => {
  it('uses the verified auth query and applies subscribe/unsubscribe/mode diffs', () => {
    const { manager, sockets } = makeManager();
    manager.configure({ apiKey: 'key', accessToken: 'access-token-123456' });
    manager.setSubscriptions([
      { instrumentToken: 101, mode: 'full' },
      { instrumentToken: 202, mode: 'ltp' },
    ]);
    const ws = sockets[0];
    expect(ws).toBeDefined();
    expect(new URL(ws?.url ?? '').searchParams.get('api_key')).toBe('key');
    expect(new URL(ws?.url ?? '').searchParams.get('access_token')).toBe('access-token-123456');
    ws?.open();
    expect(ws?.requests()).toEqual([
      { a: 'subscribe', v: [101, 202] },
      { a: 'mode', v: ['ltp', [202]] },
      { a: 'mode', v: ['full', [101]] },
    ]);

    manager.setSubscriptions([
      { instrumentToken: 101, mode: 'quote' },
      { instrumentToken: 303, mode: 'full' },
    ]);
    expect(ws?.requests().slice(-4)).toEqual([
      { a: 'unsubscribe', v: [202] },
      { a: 'subscribe', v: [303] },
      { a: 'mode', v: ['full', [303]] },
      { a: 'mode', v: ['quote', [101]] },
    ]);
    manager.dispose();
  });

  it('reconnects with jitter and replays subscriptions and mode after disconnect', async () => {
    vi.useFakeTimers();
    const { manager, sockets } = makeManager();
    manager.configure({ apiKey: 'key', accessToken: 'access-token-123456' });
    manager.setSubscriptions([{ instrumentToken: 77, mode: 'full' }]);
    sockets[0]?.open();
    sockets[0]?.disconnect();
    expect(manager.getStatus().state).toBe('RECONNECTING');
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets).toHaveLength(2);
    sockets[1]?.open();
    expect(sockets[1]?.requests()).toEqual([
      { a: 'subscribe', v: [77] },
      { a: 'mode', v: ['full', [77]] },
    ]);
    manager.dispose();
  });

  it('refreshes credentials and subscriptions atomically without replaying the old set', () => {
    const { manager, sockets } = makeManager();
    manager.configure({ apiKey: 'key', accessToken: 'access-token-123456' });
    manager.setSubscriptions([{ instrumentToken: 11, mode: 'quote' }]);
    sockets[0]?.open();

    manager.applyConfiguration({ apiKey: 'key', accessToken: 'replacement-token-123456' }, [
      { instrumentToken: 22, mode: 'full' },
    ]);
    expect(sockets[0]?.closed).toBe(true);
    expect(sockets).toHaveLength(2);
    sockets[1]?.open();
    expect(sockets[1]?.requests()).toEqual([
      { a: 'subscribe', v: [22] },
      { a: 'mode', v: ['full', [22]] },
    ]);
    manager.dispose();
  });

  it('guards the configured cap and leaves the existing subscription set unchanged', () => {
    const { manager, sockets } = makeManager();
    manager.configure({ apiKey: 'key', accessToken: 'access-token-123456' });
    manager.setSubscriptions([{ instrumentToken: 1, mode: 'quote' }]);
    expect(() =>
      manager.setSubscriptions([
        { instrumentToken: 1, mode: 'quote' },
        { instrumentToken: 2, mode: 'quote' },
        { instrumentToken: 3, mode: 'quote' },
      ]),
    ).toThrow(expect.objectContaining({ code: 'WS_SUBSCRIPTION_LIMIT' }));
    expect(manager.getStatus().desiredCount).toBe(1);
    expect(sockets[0]?.sent).toEqual([]);
    manager.dispose();
  });

  it('batches frames, records per-token tick time, and detects stale subscriptions', async () => {
    vi.useFakeTimers();
    const { sockets, batches } = makeManager();
    let now = 1000;
    const timedManager = createKiteWebSocketManager({
      config,
      socketFactory: (url, handlers) => {
        const ws = new MockKiteWebSocketServer(url, handlers);
        sockets.push(ws);
        return ws;
      },
      onTicks: (ticks) => batches.push(ticks),
      onStatus: () => undefined,
      now: () => now,
    });
    timedManager.configure({ apiKey: 'key', accessToken: 'access-token-123456' });
    timedManager.setSubscriptions([{ instrumentToken: 9, mode: 'ltp' }]);
    sockets[0]?.open();
    sockets[0]?.sendBinary(ltpFrame(9, 100));
    sockets[0]?.sendBinary(ltpFrame(9, 200));
    expect(batches).toHaveLength(0);
    expect(timedManager.getLastTickAt(9)).toBe(1000);
    now += 600;
    expect(timedManager.getStaleTokens()).toEqual([9]);
    await vi.advanceTimersByTimeAsync(50);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject([{ instrumentToken: 9, lastPrice: 2 }]);
    timedManager.dispose();
  });

  it('stops cleanly when credentials are removed', () => {
    const { manager, sockets } = makeManager();
    manager.configure({ apiKey: 'key', accessToken: 'access-token-123456' });
    manager.setSubscriptions([{ instrumentToken: 1, mode: 'ltp' }]);
    manager.configure(null);
    expect(sockets[0]?.closed).toBe(true);
    expect(manager.getStatus().state).toBe('STOPPED');
    manager.dispose();
  });

  it('treats the server heartbeat as activity and reconnects after silence', async () => {
    vi.useFakeTimers();
    const { manager, sockets } = makeManager();
    manager.configure({ apiKey: 'key', accessToken: 'access-token-123456' });
    manager.setSubscriptions([{ instrumentToken: 5, mode: 'ltp' }]);
    sockets[0]?.open();
    await vi.advanceTimersByTimeAsync(1500);
    sockets[0]?.sendBinary(new ArrayBuffer(1));
    await vi.advanceTimersByTimeAsync(3000);
    expect(manager.getStatus().state).toBe('CONNECTED');
    await vi.advanceTimersByTimeAsync(1500);
    expect(manager.getStatus().state).toBe('RECONNECTING');
    manager.dispose();
  });

  it('times out a pending connection and fails after the configured retry limit', async () => {
    vi.useFakeTimers();
    const { manager, sockets } = makeManager(
      { connectTimeoutMs: 100, reconnectBaseMs: 100, reconnectCapMs: 100, reconnectMaxAttempts: 1 },
      () => 0.5,
    );
    manager.configure({ apiKey: 'key', accessToken: 'access-token-123456' });
    manager.setSubscriptions([{ instrumentToken: 1, mode: 'ltp' }]);

    await vi.advanceTimersByTimeAsync(100);
    expect(manager.getStatus()).toMatchObject({ state: 'RECONNECTING', error: 'KITE_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(50);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(manager.getStatus()).toMatchObject({
      state: 'FAILED',
      error: 'WS_RECONNECT_EXHAUSTED',
    });
    manager.dispose();
  });

  it('disconnects while offline and reconnects when the browser returns online', () => {
    const { manager, sockets } = makeManager();
    manager.configure({ apiKey: 'key', accessToken: 'access-token-123456' });
    manager.setSubscriptions([{ instrumentToken: 1, mode: 'ltp' }]);
    sockets[0]?.open();

    manager.setOnline(false);
    expect(sockets[0]?.closed).toBe(true);
    expect(manager.getStatus().state).toBe('STOPPED');
    manager.setOnline(true);
    expect(sockets).toHaveLength(2);
    sockets[1]?.open();
    expect(manager.getStatus().state).toBe('CONNECTED');
    manager.dispose();
  });

  it('maps malformed text and binary frames to a safe packet error', () => {
    const { manager, sockets } = makeManager();
    manager.configure({ apiKey: 'key', accessToken: 'access-token-123456' });
    manager.setSubscriptions([{ instrumentToken: 1, mode: 'ltp' }]);
    sockets[0]?.open();

    sockets[0]?.sendMessage('not-json');
    expect(manager.getStatus().error).toBe('WS_PACKET_INVALID');
    sockets[0]?.sendMessage(JSON.stringify({ type: 'error' }));
    expect(manager.getStatus().error).toBe('KITE_WS_ERROR');
    sockets[0]?.sendMessage(JSON.stringify({ type: 'message' }));
    expect(manager.getStatus().error).toBeNull();
    const invalidFrame = new ArrayBuffer(4);
    new DataView(invalidFrame).setUint16(0, 1);
    sockets[0]?.sendBinary(invalidFrame);
    expect(manager.getStatus().error).toBe('WS_PACKET_INVALID');
    manager.dispose();
  });

  it('accepts streamed Blob frames and reports rejected Blob reads', async () => {
    const { manager, sockets } = makeManager();
    manager.configure({ apiKey: 'key', accessToken: 'access-token-123456' });
    manager.setSubscriptions([{ instrumentToken: 4, mode: 'ltp' }]);
    sockets[0]?.open();
    const validBlob = new Blob([ltpFrame(4, 100)]);
    sockets[0]?.sendMessage(validBlob);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(manager.getLastTickAt(4)).toBeDefined();

    const rejectedBlob = new Blob(['bad']);
    vi.spyOn(rejectedBlob, 'arrayBuffer').mockRejectedValue(new Error('blob failed'));
    sockets[0]?.sendMessage(rejectedBlob);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(manager.getStatus().error).toBe('WS_PACKET_INVALID');
    manager.dispose();
  });
});
