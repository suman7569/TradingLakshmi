// Typed Kite Connect market-data client (Step 4.4; KITE_INTEGRATION_DESIGN 5.1 calls K4-K9).
// Only these read-only endpoints exist here - no order, GTT, portfolio or margin path (A3); a test
// greps this folder. Response shapes: EF-A rows re-checked against Zerodha's official clients
// (gokiteconnect market.go, kiteconnectjs connect.ts, 2026-11-29).
//
// The access token comes from a session provider (storage.session 'kite.session'), and every
// result is reported to an observer so the connection state machine (Step 4.3) learns about
// expiry (403 TokenException) and Kite faults.
import { AppError } from '@ocl/shared';
import { z } from 'zod';
import { type InstrumentsParseResult, parseInstrumentsCsv } from './instrumentsCsv';
import type { KiteAuth, KiteHttp, KiteRestConfig } from './kiteHttp';

// ---------------------------------------------------------------- response schemas
// z.object (not strict): new fields Kite adds are ignored; missing/renamed REQUIRED fields fail
// (schema drift -> KITE_RESPONSE_INVALID, never a crash or a silently wrong number).

export const ProfileSchema = z.object({
  user_id: z.string().min(1).max(32),
  user_shortname: z.string().max(100).optional(),
  exchanges: z.array(z.string().max(16)).max(50).optional(),
  products: z.array(z.string().max(16)).max(50).optional(),
});
export type KiteProfile = z.output<typeof ProfileSchema>;

const Price = z.number(); // zod 4: Infinity/NaN rejected by default
const Ohlc = z.object({ open: Price, high: Price, low: Price, close: Price });

export const LtpEntry = z.object({ instrument_token: z.int().positive(), last_price: Price });
export const OhlcEntry = LtpEntry.extend({ ohlc: Ohlc });
/** Full quote. OI: the official doc's table says `open_interest`, its example and the official
 * clients use `oi` (EF-A, partially verified) - both accepted, normalised to `oi`. */
export const QuoteEntry = OhlcEntry.extend({
  timestamp: z.string().max(40).optional(),
  last_trade_time: z.string().max(40).nullable().optional(),
  last_quantity: z.number().nonnegative().optional(),
  average_price: Price.optional(),
  volume: z.number().nonnegative().optional(),
  buy_quantity: z.number().nonnegative().optional(),
  sell_quantity: z.number().nonnegative().optional(),
  net_change: Price.optional(),
  oi: z.number().nonnegative().optional(),
  open_interest: z.number().nonnegative().optional(),
  oi_day_high: z.number().nonnegative().optional(),
  oi_day_low: z.number().nonnegative().optional(),
  lower_circuit_limit: Price.optional(),
  upper_circuit_limit: Price.optional(),
}).transform(({ open_interest, ...q }) => ({ ...q, oi: q.oi ?? open_interest }));
export type KiteQuote = z.output<typeof QuoteEntry>;
export type KiteLtp = z.output<typeof LtpEntry>;
export type KiteOhlc = z.output<typeof OhlcEntry>;

const KeyedMap = <S extends z.ZodType>(entry: S) => z.record(z.string().max(80), entry);

/** Candle timestamps look like 2026-11-27T09:15:00+0530 (official clients parse this layout). */
const CANDLE_TS = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})([+-])(\d{2})(\d{2})$/;
const Candle = z.union([
  z.tuple([z.string().regex(CANDLE_TS), Price, Price, Price, Price, z.number().nonnegative()]),
  z.tuple([
    z.string().regex(CANDLE_TS),
    Price,
    Price,
    Price,
    Price,
    z.number().nonnegative(),
    z.number().nonnegative(),
  ]),
]);
export const HistoricalSchema = z.object({ candles: z.array(Candle).max(100_000) });

export interface KiteCandle {
  /** Epoch ms. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Only with oi=1. */
  oi: number | null;
}

function candleTime(ts: string): number {
  const m = CANDLE_TS.exec(ts);
  if (m === null) return Number.NaN;
  return Date.parse(`${m[1] ?? ''}${m[2] ?? ''}${m[3] ?? ''}:${m[4] ?? ''}`);
}

// ---------------------------------------------------------------- request validation

/** `EXCHANGE:TRADINGSYMBOL` (EF-A "Quote endpoints"; symbols may contain spaces, &, -). */
export const InstrumentKey = z.string().regex(/^[A-Z]{2,6}:[A-Za-z0-9][A-Za-z0-9 &\-_.]{0,63}$/);
const Exchange = z.string().regex(/^[A-Z]{2,6}$/);
/** Kite's historical from/to layout (official clients send exchange-local time strings). */
const KiteDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

export interface CallOptions {
  signal?: AbortSignal;
}

export interface KiteResultObserver {
  /** Every failed call (after retries). Must not throw. */
  onError(error: AppError): void;
  /** Every successful call. Must not throw. */
  onSuccess(): void;
}

export interface KiteRestClientDeps {
  http: KiteHttp;
  rest: KiteRestConfig;
  /** Current session credentials, or null when not connected. */
  session: () => Promise<KiteAuth | null>;
  observer?: KiteResultObserver;
}

const invalidRequest = (field: string): AppError =>
  new AppError('INVALID_MESSAGE', { safeDetails: { field } });

export function createKiteRestClient(deps: KiteRestClientDeps) {
  const { http, rest } = deps;

  async function auth(): Promise<KiteAuth> {
    const s = await deps.session();
    if (s === null)
      throw new AppError('KITE_STATE_CONFLICT', { safeDetails: { reason: 'no-session' } });
    return s;
  }

  async function observed<T>(run: () => Promise<T>): Promise<T> {
    try {
      const result = await run();
      deps.observer?.onSuccess();
      return result;
    } catch (raw: unknown) {
      const error = AppError.from(raw);
      if (error.code !== 'KITE_ABORTED') deps.observer?.onError(error);
      throw error;
    }
  }

  /** Splits keys into batches of the documented maximum and merges the maps (missing keys = no
   * data, EF-A). Batches run one after another through the shared quote bucket. */
  async function batched<S extends z.ZodType>(
    endpoint: 'quote' | 'ltp' | 'ohlc',
    route: string,
    keys: readonly string[],
    entry: S,
    options: CallOptions,
  ): Promise<Record<string, z.output<S>>> {
    if (keys.length === 0) return {};
    for (const k of keys)
      if (!InstrumentKey.safeParse(k).success) throw invalidRequest('instruments');
    const unique = [...new Set(keys)];
    const size = rest.batch[endpoint];
    const creds = await auth();
    const out: Record<string, z.output<S>> = {};
    for (let i = 0; i < unique.length; i += size) {
      const query = new URLSearchParams();
      for (const k of unique.slice(i, i + size)) query.append('i', k);
      const part = await http.json(
        {
          endpoint,
          method: 'GET',
          route,
          query,
          auth: creds,
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        },
        KeyedMap(entry),
      );
      Object.assign(out, part);
    }
    return out;
  }

  return {
    /** K4 GET /user/profile. */
    getProfile: (options: CallOptions = {}): Promise<KiteProfile> =>
      observed(async () =>
        http.json(
          {
            endpoint: 'profile',
            method: 'GET',
            route: '/user/profile',
            auth: await auth(),
            ...(options.signal === undefined ? {} : { signal: options.signal }),
          },
          ProfileSchema,
        ),
      ),

    /** K5 GET /instruments/{exchange} -> validated rows (+ count of skipped bad rows). */
    getInstruments: (
      exchange: string,
      options: CallOptions = {},
    ): Promise<InstrumentsParseResult> =>
      observed(async () => {
        if (!Exchange.safeParse(exchange).success) throw invalidRequest('exchange');
        const text = await http.text({
          endpoint: 'instruments',
          method: 'GET',
          route: `/instruments/${exchange}`,
          auth: await auth(),
          timeoutMs: rest.timeouts.instrumentsMs,
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        });
        return parseInstrumentsCsv(text, rest.instruments.columns);
      }),

    /** K6 GET /quote (full, incl. OI) - batches of `batch.quote`. */
    getQuote: (keys: readonly string[], options: CallOptions = {}) =>
      observed(() => batched('quote', '/quote', keys, QuoteEntry, options)),
    /** K7 GET /quote/ltp. */
    getLtp: (keys: readonly string[], options: CallOptions = {}) =>
      observed(() => batched('ltp', '/quote/ltp', keys, LtpEntry, options)),
    /** K8 GET /quote/ohlc. */
    getOhlc: (keys: readonly string[], options: CallOptions = {}) =>
      observed(() => batched('ohlc', '/quote/ohlc', keys, OhlcEntry, options)),

    /** K9 GET /instruments/historical/{token}/{interval}?from&to&continuous&oi. */
    getHistorical: (
      params: {
        instrumentToken: number;
        interval: string;
        from: string;
        to: string;
        oi?: boolean;
        continuous?: boolean;
      },
      options: CallOptions = {},
    ): Promise<KiteCandle[]> =>
      observed(async () => {
        if (!Number.isInteger(params.instrumentToken) || params.instrumentToken <= 0)
          throw invalidRequest('instrumentToken');
        if (!rest.historical.intervals.includes(params.interval)) throw invalidRequest('interval');
        if (
          !KiteDateTime.safeParse(params.from).success ||
          !KiteDateTime.safeParse(params.to).success
        )
          throw invalidRequest('from/to');
        if (params.from > params.to) throw invalidRequest('from/to');
        const maxDays = rest.historical.maxDaysPerRequest[params.interval];
        if (maxDays !== undefined) {
          const days =
            (Date.parse(params.to.replace(' ', 'T') + 'Z') -
              Date.parse(params.from.replace(' ', 'T') + 'Z')) /
            86_400_000;
          if (days > maxDays) throw invalidRequest('range');
        }
        const query = new URLSearchParams({
          from: params.from,
          to: params.to,
          continuous: params.continuous === true ? '1' : '0',
          oi: params.oi === true ? '1' : '0',
        });
        const data = await http.json(
          {
            endpoint: 'historical',
            method: 'GET',
            route: `/instruments/historical/${String(params.instrumentToken)}/${params.interval}`,
            query,
            auth: await auth(),
            timeoutMs: rest.timeouts.historicalMs,
            ...(options.signal === undefined ? {} : { signal: options.signal }),
          },
          HistoricalSchema,
        );
        return data.candles.map((c) => ({
          time: candleTime(c[0]),
          open: c[1],
          high: c[2],
          low: c[3],
          close: c[4],
          volume: c[5],
          oi: c.length === 7 ? c[6] : null,
        }));
      }),
  };
}
export type KiteRestClient = ReturnType<typeof createKiteRestClient>;
