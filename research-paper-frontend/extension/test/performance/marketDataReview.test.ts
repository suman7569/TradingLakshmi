// Regression suite: full/nightly/manual. Timing-sensitive; never included in coverage or fast CI.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mergeWebSocketQuoteBatch,
  mergeWebSocketTick,
  quoteFreshness,
  type InstrumentQuote,
} from '../../src/core/market/optionChain';
import {
  createKiteWebSocketManager,
  type WebSocketConnection,
  type WebSocketFactory,
  type WebSocketHandlers,
} from '../../src/core/market/kiteWebSocketManager';
import type { KiteTick } from '../../src/core/market/kiteTicks';

const SIMULATED_SECONDS = 6 * 60 * 60 + 15 * 60 + 1;
const OPTION_COUNT = 62;
const SPOT_TOKEN = 900_000;
const OPTION_TOKENS = Array.from({ length: 124 }, (_, index) => 100_000 + index);
const MAX_LONG_TASK_MS = 50;

class MockSocket implements WebSocketConnection {
  readonly active = new Set<number>();
  private readonly handlers: WebSocketHandlers;

  constructor(_url: string, handlers: WebSocketHandlers) {
    this.handlers = handlers;
  }

  open(): void {
    this.handlers.open();
  }

  send(data: string): void {
    const command = JSON.parse(data) as { a: string; v: unknown };
    if (command.a === 'subscribe' && Array.isArray(command.v)) {
      for (const token of command.v) if (typeof token === 'number') this.active.add(token);
    }
    if (command.a === 'unsubscribe' && Array.isArray(command.v)) {
      for (const token of command.v) if (typeof token === 'number') this.active.delete(token);
    }
  }

  message(data: ArrayBuffer): void {
    this.handlers.message(data);
  }

  close(): void {
    this.handlers.close();
  }
}

function subscriptions(rotation: number): { instrumentToken: number; mode: 'ltp' | 'full' }[] {
  const options = Array.from(
    { length: OPTION_COUNT },
    (_, index) => OPTION_TOKENS[(rotation + index) % OPTION_TOKENS.length] ?? 0,
  );
  return [
    { instrumentToken: SPOT_TOKEN, mode: 'ltp' },
    ...options.map((instrumentToken) => ({ instrumentToken, mode: 'full' as const })),
  ];
}

function fullFrame(tokens: readonly number[], sequence: number): ArrayBuffer {
  const lengths = tokens.map((token) => (token === SPOT_TOKEN ? 8 : 184));
  const buffer = new ArrayBuffer(2 + lengths.reduce((total, length) => total + 2 + length, 0));
  const view = new DataView(buffer);
  view.setUint16(0, tokens.length);
  let offset = 2;
  for (const [index, token] of tokens.entries()) {
    const packetLength = lengths[index] ?? 8;
    view.setUint16(offset, packetLength);
    offset += 2;
    view.setUint32(offset, token);
    view.setUint32(offset + 4, 100_000 + (sequence % 10_000));
    if (packetLength === 184) {
      view.setUint32(offset + 16, sequence);
      view.setUint32(offset + 48, sequence % 100);
      view.setUint32(offset + 60, sequence);
    }
    offset += packetLength;
  }
  return buffer;
}

function elapsedWallMs(start: bigint): number {
  return Number(process.hrtime.bigint() - start) / 1_000_000;
}

describe('full trading-day mock market-data review', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('bounds retained state, batch work, IndexedDB writes, and subscription lifetime', () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    vi.setSystemTime(new Date('2026-12-04T03:30:00.000Z'));

    const sockets: MockSocket[] = [];
    let quotes: Record<number, InstrumentQuote> = {};
    let spotQuote: InstrumentQuote | undefined;
    let activeOptions = subscriptions(0)
      .slice(1)
      .map((subscription) => subscription.instrumentToken);
    let activeOptionSet = new Set(activeOptions);
    let batchCount = 0;
    let processedTicks = 0;
    let quoteMapCopies = 0;
    let maxBatchWallMs = 0;
    let maxFrameWallMs = 0;
    let longTaskCount = 0;
    const longTaskSegments: { kind: 'frame' | 'batch'; durationMs: number }[] = [];
    let recenterCount = 0;
    let leakChecksFailed = 0;
    const heapSamples: { hour: number; bytes: number }[] = [];
    const collectGarbage = (globalThis as typeof globalThis & { gc?: () => void }).gc;
    const writes = [
      vi.spyOn(IDBObjectStore.prototype, 'add'),
      vi.spyOn(IDBObjectStore.prototype, 'put'),
      vi.spyOn(IDBObjectStore.prototype, 'delete'),
      vi.spyOn(IDBObjectStore.prototype, 'clear'),
    ];

    const sampleHeap = (hour: number): void => {
      collectGarbage?.();
      heapSamples.push({ hour, bytes: process.memoryUsage().heapUsed });
    };

    const socketFactory: WebSocketFactory = (url, handlers) => {
      const mockSocket = new MockSocket(url, handlers);
      sockets.push(mockSocket);
      return mockSocket;
    };
    const manager = createKiteWebSocketManager({
      config: {
        url: 'wss://ws.kite.trade',
        maxInstrumentsPerConnection: 3000,
        connectTimeoutMs: 2000,
        reconnectBaseMs: 200,
        reconnectCapMs: 1000,
        reconnectMaxAttempts: 4,
        silenceTimeoutMs: 60_000,
        tickBatchMs: 50,
        staleAfterMs: 15_000,
      },
      socketFactory,
      onTicks: (ticks: KiteTick[]) => {
        const wallStarted = process.hrtime.bigint();
        const spotTick = [...ticks].reverse().find((tick) => tick.instrumentToken === SPOT_TOKEN);
        if (spotTick !== undefined) spotQuote = mergeWebSocketTick(spotQuote, spotTick, Date.now());
        const next = mergeWebSocketQuoteBatch(quotes, ticks, Date.now(), activeOptionSet);
        if (next !== quotes) quoteMapCopies++;
        quotes = next;
        batchCount++;
        processedTicks += ticks.length;
        const wallDuration = elapsedWallMs(wallStarted);
        maxBatchWallMs = Math.max(maxBatchWallMs, wallDuration);
        if (wallDuration >= MAX_LONG_TASK_MS) {
          longTaskCount++;
          longTaskSegments.push({ kind: 'batch', durationMs: Number(wallDuration.toFixed(3)) });
        }
      },
      onStatus: () => undefined,
      now: Date.now,
      random: () => 0,
    });

    manager.configure({ apiKey: 'mock-key', accessToken: 'mock-access-token-123456' });
    manager.setSubscriptions(subscriptions(0));
    const socket = sockets[0];
    socket?.open();
    sampleHeap(0);

    for (let second = 1; second <= SIMULATED_SECONDS; second++) {
      if (second > 1 && second % 60 === 0) {
        const previous = activeOptions;
        const rotation = ((recenterCount + 1) * 2) % OPTION_TOKENS.length;
        const nextSubscriptions = subscriptions(rotation);
        activeOptions = nextSubscriptions
          .slice(1)
          .map((subscription) => subscription.instrumentToken);
        activeOptionSet = new Set(activeOptions);
        manager.setSubscriptions(nextSubscriptions);
        const visible = new Set(activeOptions);
        quotes = Object.fromEntries(
          Object.entries(quotes).filter(([token]) => visible.has(Number(token))),
        );
        for (const token of previous) {
          if (!visible.has(token) && manager.getLastTickAt(token) !== undefined) leakChecksFailed++;
        }
        if (
          manager.getStatus().desiredCount !== OPTION_COUNT + 1 ||
          socket?.active.size !== OPTION_COUNT + 1
        )
          leakChecksFailed++;
        recenterCount++;
      }

      const currentTokens = [SPOT_TOKEN, ...activeOptions];
      const frame = fullFrame(currentTokens, second);
      const wallStarted = process.hrtime.bigint();
      socket?.message(frame);
      const wallDuration = elapsedWallMs(wallStarted);
      maxFrameWallMs = Math.max(maxFrameWallMs, wallDuration);
      if (wallDuration >= MAX_LONG_TASK_MS) {
        longTaskCount++;
        longTaskSegments.push({ kind: 'frame', durationMs: Number(wallDuration.toFixed(3)) });
      }
      vi.advanceTimersByTime(1000);

      if (second % 3600 === 0) sampleHeap(second / 3600);
    }

    vi.advanceTimersByTime(15_001);
    const staleTokens = manager.getStaleTokens();
    const indexedDbWrites = writes.reduce((total, spy) => total + spy.mock.calls.length, 0);
    const metrics = {
      simulatedHours: SIMULATED_SECONDS / 3600,
      subscribedInstruments: manager.getStatus().desiredCount,
      recenterCount,
      deliveredBatches: batchCount,
      processedTicks,
      quoteMapCopies,
      maxFrameWallMs: Number(maxFrameWallMs.toFixed(6)),
      maxBatchWallMs: Number(maxBatchWallMs.toFixed(6)),
      synchronousSegmentsOver50ms: longTaskCount,
      synchronousSegmentsOver50msDetails: longTaskSegments,
      heapGrowthAfterGcMiB:
        collectGarbage === undefined
          ? null
          : ((heapSamples.at(-1)?.bytes ?? 0) - (heapSamples[1]?.bytes ?? 0)) / 1_048_576,
      heapSamplesMiB: heapSamples.map((sample) => ({
        hour: sample.hour,
        mib: Number((sample.bytes / 1_048_576).toFixed(2)),
      })),
      indexedDbWrites,
      retainedOptionQuotes: Object.keys(quotes).length,
      staleTokensAfter15s: staleTokens.length,
      staleSpotAfter15s: quoteFreshness(spotQuote?.ltpAt ?? null, Date.now()),
      subscriptionLeakChecksFailed: leakChecksFailed,
    };
    console.info(`MARKET_DATA_REVIEW_METRICS=${JSON.stringify(metrics)}`);

    expect(SIMULATED_SECONDS).toBeGreaterThanOrEqual(6 * 60 * 60 + 15 * 60);
    expect(batchCount).toBe(SIMULATED_SECONDS);
    expect(processedTicks).toBe(SIMULATED_SECONDS * (OPTION_COUNT + 1));
    expect(quoteMapCopies).toBe(SIMULATED_SECONDS);
    expect(manager.getStatus().desiredCount).toBe(OPTION_COUNT + 1);
    expect(socket?.active.size).toBe(OPTION_COUNT + 1);
    expect(leakChecksFailed).toBe(0);
    expect(Object.keys(quotes)).toHaveLength(OPTION_COUNT);
    expect(indexedDbWrites).toBe(0);
    expect(longTaskCount).toBe(0);
    expect(maxFrameWallMs).toBeLessThan(MAX_LONG_TASK_MS);
    expect(maxBatchWallMs).toBeLessThan(MAX_LONG_TASK_MS);
    expect(staleTokens).toHaveLength(OPTION_COUNT + 1);
    expect(quoteFreshness(spotQuote?.ltpAt ?? null, Date.now())).toBe('stale');
    expect(heapSamples).toHaveLength(7);
    if (collectGarbage !== undefined)
      expect((heapSamples.at(-1)?.bytes ?? 0) - (heapSamples[1]?.bytes ?? 0)).toBeLessThan(
        16 * 1_048_576,
      );

    manager.dispose();
  }, 60_000);
});
