// Market-data bus messages (Phase 5). Step 5.1: instruments loader.
//
// Pages ask the service worker for the loader status and to start a load. The service worker
// hands each exchange to the offscreen document, which runs it in a Web Worker (fetch -> streaming
// CSV parse -> IndexedDB) and reports progress back. Pages learn about progress from the
// storage.session 'instruments.status' change event and re-read the status.
import { z } from 'zod';
import { defineMessage, defineRegistry } from '../bus/contract';
import { AppErrorCode } from '../errors/appError';

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Exchange = z.string().regex(/^[A-Z]{2,6}$/);

export const InstrumentsLoaderState = z.enum([
  'IDLE', // nothing loaded yet and nothing running
  'NEEDS_KITE', // a load is due but Kite is not connected ("connect Kite first")
  'RUNNING',
  'DONE', // today's list is active
  'FAILED', // last attempt failed; a retry is scheduled (resumes the remaining exchanges)
]);
export type InstrumentsLoaderState = z.infer<typeof InstrumentsLoaderState>;

export const ExchangeProgress = z.strictObject({
  exchange: Exchange,
  state: z.enum(['PENDING', 'RUNNING', 'DONE', 'FAILED']),
  rows: z.int().nonnegative(),
  badRows: z.int().nonnegative(),
  bytes: z.int().nonnegative(),
  /** From Content-Length when Kite sends it, else null. */
  totalBytes: z.int().nonnegative().nullable(),
});
export type ExchangeProgress = z.infer<typeof ExchangeProgress>;

export const InstrumentsStatus = z.strictObject({
  state: InstrumentsLoaderState,
  /** Trading date of the list the chain builder reads, or null. */
  activeDate: IsoDate.nullable(),
  /** Date being loaded / last attempted. */
  targetDate: IsoDate.nullable(),
  exchanges: z.array(ExchangeProgress).max(10),
  /** Reason of the last failure (AppError code), else null. */
  error: AppErrorCode.nullable(),
  /** When the next automatic attempt is scheduled (epoch ms), else null. */
  nextAttemptAt: z.int().nonnegative().nullable(),
  updatedAt: z.int().nonnegative(),
});
export type InstrumentsStatus = z.infer<typeof InstrumentsStatus>;

/** Why rows were skipped: field name or rule, never the row content. */
export const SkipReasons = z.record(z.string().max(40), z.int().nonnegative());

export const InstrumentsJob = z.strictObject({
  jobId: z.uuid(),
  tradingDate: IsoDate,
  exchange: Exchange,
  /** Full URL of GET /instruments/{exchange}. */
  url: z.url(),
  apiKey: z.string().min(1).max(256),
  accessToken: z.string().min(10).max(512),
  version: z.literal('3'),
  timeoutMs: z.int().min(1000).max(600_000),
  maxDownloadBytes: z.int().positive(),
  maxCsvBytes: z.int().positive(),
  batchRows: z.int().min(1).max(20_000),
  columns: z.array(z.string().min(1).max(40)).min(1).max(40),
});
export type InstrumentsJob = z.infer<typeof InstrumentsJob>;

export const InstrumentsJobResult = z.strictObject({
  rows: z.int().nonnegative(),
  badRows: z.int().nonnegative(),
  skipped: SkipReasons,
  bytes: z.int().nonnegative(),
  /** true when parsing ran in a WorkerGlobalScope (proof for the main-thread rule, F2). */
  offMainThread: z.boolean(),
});
export type InstrumentsJobResult = z.infer<typeof InstrumentsJobResult>;

export const InstrumentsProgressEvent = z.strictObject({
  jobId: z.uuid(),
  exchange: Exchange,
  rows: z.int().nonnegative(),
  badRows: z.int().nonnegative(),
  bytes: z.int().nonnegative(),
  totalBytes: z.int().nonnegative().nullable(),
});

export const LiveSubscription = z.strictObject({
  instrumentToken: z.int().nonnegative().max(0xffff_ffff),
  mode: z.enum(['ltp', 'quote', 'full']),
});
export type LiveSubscription = z.infer<typeof LiveSubscription>;
export const WebSocketStatus = z.strictObject({
  state: z.enum(['STOPPED', 'CONNECTING', 'CONNECTED', 'RECONNECTING', 'FAILED']),
  desiredCount: z.int().nonnegative(),
  lastMessageAt: z.int().nonnegative().nullable(),
  error: z.string().max(64).nullable(),
});
export type WebSocketStatus = z.infer<typeof WebSocketStatus>;
export const MarketTick = z.strictObject({
  instrumentToken: z.int().nonnegative().max(0xffff_ffff),
  mode: z.enum(['ltp', 'quote', 'full']),
  lastPrice: z.number().nonnegative(),
  lastTradedQuantity: z.int().nonnegative().optional(),
  averageTradedPrice: z.number().nonnegative().optional(),
  volumeTraded: z.int().nonnegative().optional(),
  totalBuyQuantity: z.int().nonnegative().optional(),
  totalSellQuantity: z.int().nonnegative().optional(),
  ohlc: z
    .strictObject({
      open: z.number().nonnegative(),
      high: z.number().nonnegative(),
      low: z.number().nonnegative(),
      close: z.number().nonnegative(),
    })
    .optional(),
  change: z.number().optional(),
  lastTradeTime: z.int().nonnegative().optional(),
  openInterest: z.int().nonnegative().optional(),
  openInterestDayHigh: z.int().nonnegative().optional(),
  openInterestDayLow: z.int().nonnegative().optional(),
  exchangeTimestamp: z.int().nonnegative().optional(),
  depth: z
    .strictObject({
      buy: z
        .array(
          z.strictObject({
            quantity: z.int().nonnegative(),
            price: z.number().nonnegative(),
            orders: z.int().nonnegative(),
          }),
        )
        .length(5),
      sell: z
        .array(
          z.strictObject({
            quantity: z.int().nonnegative(),
            price: z.number().nonnegative(),
            orders: z.int().nonnegative(),
          }),
        )
        .length(5),
    })
    .optional(),
});
export type MarketTickData = z.infer<typeof MarketTick>;
export const MarketTickBatch = z.strictObject({
  type: z.literal('market.ws.ticks'),
  ticks: z.array(MarketTick).min(1).max(3000),
});
export type MarketTickBatch = z.infer<typeof MarketTickBatch>;

export const UniverseExpiry = z.strictObject({
  date: IsoDate,
  kind: z.enum(['WEEKLY', 'MONTHLY']),
});
export const UniverseUnderlying = z.strictObject({
  symbol: z.string().min(1).max(32),
  exchange: z.enum(['NSE', 'BSE', 'NFO', 'BFO']),
  underlyingExchange: z.enum(['NSE', 'BSE']),
  kind: z.enum(['INDEX', 'STOCK']),
  expiries: z.array(UniverseExpiry),
  strikes: z.array(z.number().nonnegative()),
  lotSize: z.int().nonnegative(),
  lotSizes: z.record(z.string(), z.array(z.int().nonnegative())),
  tickSize: z.number().nonnegative(),
  tickSizes: z.record(z.string(), z.array(z.number().nonnegative())),
  strikeGapMap: z.record(z.string(), z.array(z.number().nonnegative())),
});
export type UniverseUnderlying = z.infer<typeof UniverseUnderlying>;

export const UniverseResult = z.strictObject({
  lastUpdated: IsoDate,
  sourceUrl: z.url(),
  underlyings: z.array(UniverseUnderlying),
  mismatches: z.strictObject({
    dumpIndexNotInConfig: z.array(
      z.strictObject({ symbol: z.string(), exchange: z.enum(['NSE', 'BSE']) }),
    ),
    configIndexNotInDump: z.array(
      z.strictObject({ symbol: z.string(), exchange: z.enum(['NSE', 'BSE']) }),
    ),
    niftyConstituentWithoutOptions: z.array(z.string()),
  }),
});
export type UniverseResult = z.infer<typeof UniverseResult>;

const QuoteInstrumentKey = z.string().regex(/^[A-Z]{2,6}:[A-Za-z0-9][A-Za-z0-9 &\-_.]{0,63}$/);
const MarketQuote = z.object({
  last_price: z.number(),
  oi: z.number().nonnegative().optional(),
  volume: z.number().nonnegative().optional(),
  timestamp: z.string().max(40).nullable().optional(),
  last_trade_time: z.string().max(40).nullable().optional(),
});

export const marketMessages = defineRegistry({
  'market.ws.subscriptions': defineMessage({
    type: 'market.ws.subscriptions',
    payload: z.strictObject({ subscriptions: z.array(LiveSubscription).max(3000) }),
    response: WebSocketStatus,
    from: ['SIDE_PANEL', 'POPUP'],
    to: 'SERVICE_WORKER',
    timeoutMs: 10_000,
    sensitive: false,
  }),
  // Carries the user's current token only to the trusted offscreen document; never log this message.
  'offscreen.ws.configure': defineMessage({
    type: 'offscreen.ws.configure',
    payload: z.strictObject({
      credentials: z
        .strictObject({
          apiKey: z.string().min(1).max(256),
          accessToken: z.string().min(10).max(512),
        })
        .nullable(),
      subscriptions: z.array(LiveSubscription).max(3000),
    }),
    response: WebSocketStatus,
    from: ['SERVICE_WORKER'],
    to: 'OFFSCREEN',
    timeoutMs: 10_000,
    sensitive: true,
  }),
  'market.underlyings': defineMessage({
    type: 'market.underlyings',
    payload: z.strictObject({}),
    response: UniverseResult,
    from: ['SIDE_PANEL', 'POPUP'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
  'market.quote': defineMessage({
    type: 'market.quote',
    payload: z.strictObject({ keys: z.array(QuoteInstrumentKey).max(500) }),
    response: z.record(z.string().max(80), MarketQuote),
    from: ['SIDE_PANEL', 'POPUP'],
    to: 'SERVICE_WORKER',
    timeoutMs: 15_000,
    sensitive: false,
  }),
  'market.instruments.status': defineMessage({
    type: 'market.instruments.status',
    payload: z.strictObject({}),
    response: InstrumentsStatus,
    from: ['SIDE_PANEL', 'POPUP', 'OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
  // Starts (or resumes) a load in the background; answers at once with the new status.
  'market.instruments.load': defineMessage({
    type: 'market.instruments.load',
    payload: z.strictObject({ force: z.boolean().optional() }),
    response: InstrumentsStatus,
    from: ['SIDE_PANEL', 'OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 10_000,
    sensitive: false,
  }),
  // SW -> offscreen: one exchange. Carries the access token (sensitive): same trust as
  // storage.session (SECURITY_REVIEW_KITE K-10); never logged.
  'offscreen.instruments.run': defineMessage({
    type: 'offscreen.instruments.run',
    payload: InstrumentsJob,
    response: InstrumentsJobResult,
    from: ['SERVICE_WORKER'],
    to: 'OFFSCREEN',
    timeoutMs: 600_000,
    sensitive: true,
  }),
  // offscreen -> SW progress (throttled by the offscreen document).
  'market.instruments.progress': defineMessage({
    type: 'market.instruments.progress',
    payload: InstrumentsProgressEvent,
    response: z.strictObject({}),
    from: ['OFFSCREEN'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
});
export type MarketMessages = typeof marketMessages;
