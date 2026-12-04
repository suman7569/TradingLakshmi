// Versioned Kite onboarding config (KITE_INTEGRATION_DESIGN 1.2, CLAUDE.md A5): the plan price and
// links live HERE, never in UI strings. Validated with zod when the module loads (fail fast).
import { z } from 'zod';
import { isValidTimeZone } from '../core/kite/sessionExpiry';

const Bucket = z.strictObject({
  ratePerSecond: z.number().positive().max(100),
  /** Tokens that may be spent at once (1 = no bursting). */
  burst: z.int().min(1).max(100),
  /** Waiting requests per bucket; more -> KITE_CLIENT_BUSY. */
  maxQueue: z.int().min(1).max(1000),
});
const BucketName = z.enum(['quote', 'historical', 'other']);
export type KiteBucketName = z.infer<typeof BucketName>;

export const KiteConfigSchema = z.strictObject({
  version: z.literal(1),
  plans: z.strictObject({
    connect: z.strictObject({
      monthlyPriceInr: z.number().positive().max(100_000),
      perApp: z.boolean(),
      /** Unknown until verified (EF-A). */
      gstIncluded: z.boolean().nullable(),
      source: z.string().min(1),
      checkedOn: z.iso.date(),
      /** "Verify on Zerodha's site" link. */
      priceCheckUrl: z.url({ protocol: /^https$/ }),
    }),
    personal: z.strictObject({ liveData: z.boolean(), historicalData: z.boolean() }),
  }),
  /** Where apps are created (EF-A: Kite developer console). */
  developerConsoleUrl: z.url({ protocol: /^https$/ }),
  /** Step 4.2 - login + REST (EF-A, re-verified against pykiteconnect 2f67c46 on 2026-11-29). */
  login: z.strictObject({
    url: z.url({ protocol: /^https$/ }),
    /** Validity of the CSRF `state` echoed through redirect_params (KITE 3.3 [TA]). */
    stateTtlSeconds: z.int().min(60).max(3600),
  }),
  api: z.strictObject({
    baseUrl: z.url({ protocol: /^https$/ }),
    /** X-Kite-Version header (EF-A "Request signing"). */
    version: z.literal('3'),
    /** Per-request timeout; pykiteconnect's default is 7 s. */
    timeoutMs: z.int().min(1000).max(60_000),
  }),
  /**
   * Step 4.3 - daily access-token flush (EF-A "Access token expiry", verified 2026-11-28: 6 AM the
   * next day). Local wall-clock time in an IANA zone; never hardcoded in code (A5).
   */
  session: z.strictObject({
    expiresAtLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    timeZone: z.string().min(1).max(64).refine(isValidTimeZone, 'Unknown IANA time zone'),
    source: z.string().min(1),
    checkedOn: z.iso.date(),
  }),
  /**
   * Step 5.1 - instruments dump (EF-A "Instruments dump", verified 2026-11-28: one gzipped CSV per
   * exchange via GET /instruments/:exchange, generated once a day, fetch ~08:30 AM recommended).
   */
  instruments: z.strictObject({
    source: z.string().min(1),
    checkedOn: z.iso.date(),
    /** Exchanges in product scope (NSE/BSE indices + options, Nifty 50 stocks + options). */
    exchanges: z
      .array(z.string().regex(/^[A-Z]{2,6}$/))
      .min(1)
      .max(10),
    /** Daily refresh time (local, session.timeZone) - before it, yesterday's list stays active. */
    fetchAfterLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    /** Loaded dates kept (active + fallback), DATA_DESIGN 3.7. */
    keepDays: z.int().min(1).max(10),
    /** Review K-9: per-exchange byte caps (download and after gunzip). */
    maxDownloadBytes: z.int().min(1_000_000).max(500_000_000),
    maxCsvBytes: z.int().min(1_000_000).max(1_000_000_000),
    /** Rows per IndexedDB write transaction. */
    batchRows: z.int().min(100).max(20_000),
    /** Failed/interrupted load: retry alarm (resumes the exchanges not yet done). */
    retryMinutes: z.int().min(1).max(240),
    /** A RUNNING job without progress for this long is treated as interrupted. */
    stallSeconds: z.int().min(30).max(3600),
  }),
  websocket: z.strictObject({
    source: z.string().min(1),
    checkedOn: z.iso.date(),
    url: z.url({ protocol: /^wss$/ }),
    maxConnectionsPerApiKey: z.int().min(1).max(3),
    maxInstrumentsPerConnection: z.int().min(1).max(3000),
    connectTimeoutMs: z.int().min(1000).max(120_000),
    reconnectBaseMs: z.int().min(100).max(60_000),
    reconnectCapMs: z.int().min(1000).max(120_000),
    reconnectMaxAttempts: z.int().min(1).max(300),
    silenceTimeoutMs: z.int().min(1000).max(120_000),
    tickBatchMs: z.int().min(0).max(10_000),
    staleAfterMs: z.int().min(1000).max(300_000),
    recoveryIntervalSeconds: z.int().min(30).max(3600),
  }),
  /**
   * Step 4.4 - REST client (KITE_INTEGRATION_DESIGN 5.1-5.3). Limits are external facts: each block
   * carries source + checkedOn. A re-check on 2026-11-29 could not reach kite.trade (DNS blocked in
   * the build session); the official clients (pykiteconnect, gokiteconnect, kiteconnectjs) do not
   * encode rate limits, so the 2026-11-28 official-page values stand (EXTERNAL_FACTS).
   */
  rest: z.strictObject({
    rateLimits: z.strictObject({
      source: z.string().min(1),
      checkedOn: z.iso.date(),
      buckets: z.strictObject({
        quote: Bucket,
        historical: Bucket,
        other: Bucket,
      }),
      /** Which bucket each endpoint draws from. */
      endpoints: z.strictObject({
        profile: BucketName,
        sessionToken: BucketName,
        sessionInvalidate: BucketName,
        instruments: BucketName,
        quote: BucketName,
        ltp: BucketName,
        ohlc: BucketName,
        historical: BucketName,
      }),
    }),
    timeouts: z.strictObject({
      defaultMs: z.int().min(1000).max(60_000),
      instrumentsMs: z.int().min(1000).max(300_000),
      historicalMs: z.int().min(1000).max(60_000),
    }),
    retry: z.strictObject({
      baseMs: z.int().min(1).max(10_000),
      capMs: z.int().min(1).max(120_000),
      /** Total attempts including the first. */
      maxAttempts: z.int().min(1).max(10),
      statuses: z.array(z.int().min(400).max(599)).max(10),
      /** Upper bound for a Retry-After wait (whether Kite sends the header: NOT VERIFIED). */
      maxRetryAfterMs: z.int().min(0).max(120_000),
    }),
    batch: z.strictObject({
      source: z.string().min(1),
      checkedOn: z.iso.date(),
      quote: z.int().min(1).max(5000),
      ltp: z.int().min(1).max(5000),
      ohlc: z.int().min(1).max(5000),
    }),
    instruments: z.strictObject({
      source: z.string().min(1),
      checkedOn: z.iso.date(),
      /** Exact CSV header, in order; anything else -> KITE_DATA_FORMAT_CHANGED. */
      columns: z.array(z.string().min(1).max(40)).min(1).max(40),
    }),
    historical: z.strictObject({
      source: z.string().min(1),
      checkedOn: z.iso.date(),
      intervals: z
        .array(z.string().regex(/^[a-z0-9]{3,12}$/))
        .min(1)
        .max(20),
      /** Max days per request per interval: NOT VERIFIED (O-4) -> empty = not enforced client-side. */
      maxDaysPerRequest: z.record(z.string(), z.int().min(1).max(10_000)),
    }),
  }),
});
export type KiteConfig = z.infer<typeof KiteConfigSchema>;

export const KITE_CONFIG: KiteConfig = KiteConfigSchema.parse({
  version: 1,
  plans: {
    connect: {
      monthlyPriceInr: 500,
      perApp: true,
      gstIncluded: null,
      source: "support.zerodha.com 'What are the charges for Kite APIs' (search snippet; EF-A)",
      checkedOn: '2026-11-28',
      // Exact article URL NOT VERIFIED (kite.trade/zerodha.com blocked in the build session) -
      // owner to supply; the support home page is the safe fallback (KITE_INTEGRATION_DESIGN 1.2).
      priceCheckUrl: 'https://support.zerodha.com/',
    },
    personal: { liveData: false, historicalData: false },
  },
  developerConsoleUrl: 'https://developers.kite.trade/',
  login: { url: 'https://kite.zerodha.com/connect/login', stateTtlSeconds: 600 },
  api: { baseUrl: 'https://api.kite.trade', version: '3', timeoutMs: 7000 },
  session: {
    expiresAtLocal: '06:00',
    timeZone: 'Asia/Kolkata',
    source: 'kite.trade/docs/connect/v3/user (EF-A "Access token expiry")',
    checkedOn: '2026-11-28',
  },
  instruments: {
    // EF-A "Instruments dump" (official page 2026-11-28) + routes re-checked in the official
    // clients 2026-11-29; exchanges = product scope (KITE_INTEGRATION_DESIGN 9).
    source: 'kite.trade/docs/connect/v3/market-quotes (Instruments); gokiteconnect connect.go',
    checkedOn: '2026-11-29',
    exchanges: ['NSE', 'BSE', 'NFO', 'BFO'],
    fetchAfterLocal: '08:30',
    keepDays: 2,
    maxDownloadBytes: 100_000_000, // [TA] a full exchange dump is a few MB (NOT VERIFIED, measure)
    maxCsvBytes: 300_000_000, // [TA]
    batchRows: 2000, // [TA]
    retryMinutes: 15, // [TA]
    stallSeconds: 180, // [TA]
  },
  websocket: {
    source: 'kite.trade/docs/connect/v3/websocket; zerodha/pykiteconnect ticker.py',
    checkedOn: '2026-11-30',
    url: 'wss://ws.kite.trade',
    maxConnectionsPerApiKey: 3,
    maxInstrumentsPerConnection: 3000,
    connectTimeoutMs: 30_000,
    reconnectBaseMs: 2000,
    reconnectCapMs: 60_000,
    reconnectMaxAttempts: 50,
    silenceTimeoutMs: 10_000, // [TA] > heartbeat interval; browser WebSocket has no ping API
    tickBatchMs: 250, // [TA]
    staleAfterMs: 10_000, // [TA]
    recoveryIntervalSeconds: 60, // Chrome alarms minimum is 30 seconds
  },
  rest: {
    rateLimits: {
      // EF-A "REST rate limits": quote 1/s, historical 3/s, all other endpoints 10/s (orders 10/s,
      // never called - A3). Official page kite.trade/docs/connect/v3/exceptions, checked
      // 2026-11-28; re-check 2026-11-29 blocked (kite.trade unreachable), official clients do not
      // state limits. ltp/ohlc share the quote bucket and per-key vs per-user scope are NOT
      // VERIFIED (EF-A "Rate-limit scope details") -> the conservative shared bucket.
      source: 'kite.trade/docs/connect/v3/exceptions (API rate limit table)',
      checkedOn: '2026-11-28',
      buckets: {
        quote: { ratePerSecond: 1, burst: 1, maxQueue: 20 },
        historical: { ratePerSecond: 3, burst: 1, maxQueue: 20 },
        other: { ratePerSecond: 10, burst: 1, maxQueue: 20 },
      },
      endpoints: {
        profile: 'other',
        sessionToken: 'other',
        sessionInvalidate: 'other',
        instruments: 'other',
        quote: 'quote',
        ltp: 'quote',
        ohlc: 'quote',
        historical: 'historical',
      },
    },
    // 7 s = official client default (pykiteconnect/gokiteconnect/kiteconnectjs, re-checked
    // 2026-11-29); instruments (large CSV) and historical are [TA] (KITE 5.3).
    timeouts: { defaultMs: 7000, instrumentsMs: 60_000, historicalMs: 10_000 },
    // KITE 5.3 [TA]: full-jitter exponential backoff; retry idempotent GETs only.
    retry: {
      baseMs: 500,
      capMs: 8000,
      maxAttempts: 3,
      statuses: [429, 502, 503, 504],
      maxRetryAfterMs: 30_000,
    },
    batch: {
      // EF-A "Quote instrument limits": /quote 500, /quote/ohlc 1000, /quote/ltp 1000 per request.
      source: 'kite.trade/docs/connect/v3/market-quotes',
      checkedOn: '2026-11-28',
      quote: 500,
      ltp: 1000,
      ohlc: 1000,
    },
    instruments: {
      // EF-A "Instruments CSV columns" (official page 2026-11-28); same 12 columns in the official
      // gokiteconnect Instrument struct (re-checked 2026-11-29).
      source: 'kite.trade/docs/connect/v3/market-quotes; gokiteconnect market.go',
      checkedOn: '2026-11-29',
      columns: [
        'instrument_token',
        'exchange_token',
        'tradingsymbol',
        'name',
        'last_price',
        'expiry',
        'strike',
        'tick_size',
        'lot_size',
        'instrument_type',
        'segment',
        'exchange',
      ],
    },
    historical: {
      // EF-A "Historical candles" (official page 2026-11-28); params from/to/continuous/oi and the
      // candle array [ts, o, h, l, c, v(, oi)] re-checked in gokiteconnect + kiteconnectjs 2026-11-29.
      source: 'kite.trade/docs/connect/v3/historical; gokiteconnect market.go',
      checkedOn: '2026-11-29',
      intervals: [
        'minute',
        'day',
        '3minute',
        '5minute',
        '10minute',
        '15minute',
        '30minute',
        '60minute',
      ],
      maxDaysPerRequest: {}, // NOT VERIFIED (O-4)
    },
  },
});

/** "Rs 500" from config - the only place the number becomes text. */
export function connectPriceText(config: KiteConfig = KITE_CONFIG): string {
  return `Rs ${config.plans.connect.monthlyPriceInr.toLocaleString('en-IN')}`;
}
