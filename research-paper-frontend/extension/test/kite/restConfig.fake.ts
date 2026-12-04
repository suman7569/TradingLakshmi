// Test-only REST settings: the production config (structure, batch sizes, columns, intervals) with
// fast retries and generous buckets so suites run in milliseconds. Rate-limit tests set their own
// buckets explicitly. Never imported by src/ (TEST_STRATEGY 3.1 marker).
import type { Logger } from '@ocl/shared';
import { KITE_CONFIG } from '../../src/config/kiteConfig';
import {
  createKiteHttp,
  type FetchLike,
  type KiteRestConfig,
} from '../../src/core/kite/rest/kiteHttp';
import type { TimeSource } from '../../src/core/kite/rest/tokenBucket';

export const __TEST_ONLY__ = 'OCL_TEST_ONLY_7f3c';

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export function testRestConfig(overrides: DeepPartial<KiteRestConfig> = {}): KiteRestConfig {
  const base = structuredClone(KITE_CONFIG.rest);
  base.retry = { ...base.retry, baseMs: 5, capMs: 20, maxRetryAfterMs: 2000 };
  base.rateLimits.buckets = {
    quote: { ratePerSecond: 1000, burst: 50, maxQueue: 100 },
    historical: { ratePerSecond: 1000, burst: 50, maxQueue: 100 },
    other: { ratePerSecond: 1000, burst: 50, maxQueue: 100 },
  };
  base.timeouts = { defaultMs: 2000, instrumentsMs: 5000, historicalMs: 2000 };
  return {
    ...base,
    ...overrides,
    rateLimits: {
      ...base.rateLimits,
      ...overrides.rateLimits,
      buckets: { ...base.rateLimits.buckets, ...overrides.rateLimits?.buckets },
      endpoints: { ...base.rateLimits.endpoints, ...overrides.rateLimits?.endpoints },
    } as KiteRestConfig['rateLimits'],
    retry: { ...base.retry, ...overrides.retry } as KiteRestConfig['retry'],
    timeouts: { ...base.timeouts, ...overrides.timeouts },
    batch: { ...base.batch, ...overrides.batch },
    historical: { ...base.historical, ...overrides.historical } as KiteRestConfig['historical'],
    instruments: { ...base.instruments, ...overrides.instruments } as KiteRestConfig['instruments'],
  };
}

export function testHttp(
  baseUrl: string,
  logger: Logger,
  opts: { rest?: KiteRestConfig; fetch?: FetchLike; time?: TimeSource; random?: () => number } = {},
) {
  return createKiteHttp({
    baseUrl,
    version: '3',
    rest: opts.rest ?? testRestConfig(),
    logger,
    ...(opts.fetch === undefined ? {} : { fetch: opts.fetch }),
    ...(opts.time === undefined ? {} : { time: opts.time }),
    ...(opts.random === undefined ? {} : { random: opts.random }),
  });
}
