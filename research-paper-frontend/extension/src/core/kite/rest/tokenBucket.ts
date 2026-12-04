// Token bucket with a FIFO wait queue (Step 4.4; KITE_INTEGRATION_DESIGN 5.2).
//
// Spring analogy: like Bucket4j's blocking bucket (already used on the backend, ADR-018), but the
// waiters are promises instead of threads. Tokens refill continuously at `ratePerSecond`, at most
// `burst` are stored. Requests take one token each, strictly in arrival order; when `maxQueue`
// requests already wait, a new one is rejected at once with KITE_CLIENT_BUSY. A waiting request
// can be cancelled with its AbortSignal (KITE_ABORTED) and leaves the queue.
import { AppError } from '@ocl/shared';

export interface BucketOptions {
  ratePerSecond: number;
  burst: number;
  maxQueue: number;
}

/** Clock + timers, injectable so tests can drive time. */
export interface TimeSource {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const REAL_TIME: TimeSource = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => {
    clearTimeout(h as ReturnType<typeof setTimeout>);
  },
};

interface Waiter {
  resolve: () => void;
  reject: (e: AppError) => void;
  signal: AbortSignal | undefined;
  onAbort: () => void;
}

export interface TokenBucket {
  /** Resolves when a token is taken (immediately if one is free and nobody is waiting). */
  acquire(signal?: AbortSignal): Promise<void>;
  /** For tests / diagnostics. */
  readonly waiting: number;
}

export function createTokenBucket(
  name: string,
  options: BucketOptions,
  time: TimeSource = REAL_TIME,
): TokenBucket {
  const perMs = options.ratePerSecond / 1000;
  let tokens = options.burst;
  let last = time.now();
  const queue: Waiter[] = [];
  let timer: unknown = null;

  const refill = (): void => {
    const now = time.now();
    // Review K-2: a wall clock may jump BACKWARDS (NTP / manual change); never refill negatively,
    // or one -1 h correction would block the bucket for an hour.
    tokens = Math.min(options.burst, tokens + Math.max(0, now - last) * perMs);
    last = now;
  };

  const schedule = (): void => {
    if (timer !== null || queue.length === 0) return;
    const waitMs = Math.max(0, Math.ceil((1 - tokens) / perMs));
    timer = time.setTimeout(() => {
      timer = null;
      drain();
    }, waitMs);
  };

  const drain = (): void => {
    refill();
    // 1e-9: floating-point slack so a token refilled "exactly now" counts.
    while (queue.length > 0 && tokens >= 1 - 1e-9) {
      const w = queue.shift();
      if (w === undefined) break;
      tokens -= 1;
      w.signal?.removeEventListener('abort', w.onAbort);
      w.resolve();
    }
    schedule();
  };

  return {
    get waiting() {
      return queue.length;
    },
    acquire(signal) {
      if (signal?.aborted === true)
        return Promise.reject(new AppError('KITE_ABORTED', { safeDetails: { bucket: name } }));
      refill();
      if (queue.length === 0 && tokens >= 1 - 1e-9) {
        tokens -= 1;
        return Promise.resolve();
      }
      if (queue.length >= options.maxQueue)
        return Promise.reject(
          new AppError('KITE_CLIENT_BUSY', {
            safeDetails: { bucket: name, waiting: queue.length },
          }),
        );
      return new Promise<void>((resolve, reject) => {
        const waiter: Waiter = {
          resolve,
          reject,
          signal,
          onAbort: () => {
            const i = queue.indexOf(waiter);
            if (i >= 0) queue.splice(i, 1);
            reject(new AppError('KITE_ABORTED', { safeDetails: { bucket: name } }));
          },
        };
        signal?.addEventListener('abort', waiter.onAbort, { once: true });
        queue.push(waiter);
        schedule();
      });
    },
  };
}
