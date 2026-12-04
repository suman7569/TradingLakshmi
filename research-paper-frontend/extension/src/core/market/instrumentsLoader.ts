// Daily instruments loader - orchestration in the service worker (Step 5.1; MKT-01, DATA_DESIGN 3).
//
// - Due when there is no active list, the active list is from an older trading date, or it was
//   loaded before today's `fetchAfterLocal` (EF-A: the dump is generated once a day, fetch ~08:30).
// - Needs a live Kite session; without one the state is NEEDS_KITE ("connect Kite first") and the
//   load starts by itself when Kite connects.
// - One exchange at a time: rate-limit token ('other' bucket) -> offscreen document -> Web Worker
//   (download + streaming parse + IndexedDB). Retryable errors back off with full jitter; anything
//   else fails the run and a retry alarm resumes it later. RESUMABLE: finished exchanges are
//   recorded in IndexedDB meta and skipped next time; an exchange always restarts from scratch.
// - Only when every exchange is done does `instruments.activeDate` switch to the new date (the old
//   list stays readable until then); then retention deletes dates beyond `keepDays`.
// - Progress is published in storage.session 'instruments.status' (pages listen for changes).
import {
  AppError,
  type AppErrorCode,
  type ExchangeProgress,
  type InstrumentsJob,
  type InstrumentsJobResult,
  type InstrumentsStatus,
  InstrumentsStatus as InstrumentsStatusSchema,
  type Logger,
} from '@ocl/shared';
import type { IDBPDatabase } from 'idb';
import { z } from 'zod';
import type { AppDbV1 } from '../idb/appDb';
import { epochAtLocal, localDate, nextDailyExpiry } from '../kite/sessionExpiry';
import { defineStorageKey, type TypedStorage } from '../storage/chromeStorage';

export const INSTRUMENTS_STATUS_KEY = defineStorageKey(
  'session',
  'instruments.status',
  z.strictObject({
    status: InstrumentsStatusSchema,
    job: z
      .strictObject({
        id: z.uuid(),
        loginAt: z.int().nonnegative(),
        lastProgressAt: z.int().nonnegative(),
      })
      .nullable(),
  }),
);
type LoaderRecord = z.infer<typeof INSTRUMENTS_STATUS_KEY.schema>;

/** IndexedDB meta records (DATA_DESIGN 3.5). */
export const ACTIVE_DATE_KEY = 'instruments.activeDate';
export const loadKey = (date: string): string => `instruments.load.${date}`;
const LoadRecord = z.strictObject({
  startedAt: z.int().nonnegative(),
  completedAt: z.int().nonnegative().nullable(),
  exchanges: z.record(
    z.string(),
    z.strictObject({
      rows: z.int().nonnegative(),
      badRows: z.int().nonnegative(),
      skipped: z.record(z.string(), z.int().nonnegative()),
      completedAt: z.int().nonnegative(),
      /** Parsed in a Web Worker (F2 proof, checked by the real-Chrome e2e). */
      offMainThread: z.boolean().optional(),
    }),
  ),
});
type LoadRecord = z.infer<typeof LoadRecord>;

export const INSTRUMENTS_DAILY_ALARM = 'instruments.daily';
export const INSTRUMENTS_RETRY_ALARM = 'instruments.retry';

const RETRYABLE: ReadonlySet<AppErrorCode> = new Set<AppErrorCode>([
  'KITE_UNAVAILABLE',
  'KITE_TIMEOUT',
  'KITE_RATE_LIMITED',
  'KITE_UPSTREAM_UNAVAILABLE',
  'KITE_DATA_ERROR',
]);

export interface LoaderDeps {
  storage: TypedStorage;
  openDb: () => Promise<IDBPDatabase<AppDbV1>>;
  session: () => Promise<{ apiKey: string; accessToken: string; loginAt: number } | null>;
  /** Report a Kite error to the connection state machine (403 Token -> EXPIRED). */
  reportKiteError: (error: AppError) => Promise<unknown>;
  /** Waits for a rate-limit token of the instruments endpoint ('other' bucket). */
  acquireToken: () => Promise<void>;
  /** Runs one exchange in the offscreen document / Web Worker. */
  runExchange: (job: InstrumentsJob) => Promise<InstrumentsJobResult>;
  alarms: {
    schedule: (name: string, at: number) => Promise<void>;
    clear: (name: string) => Promise<void>;
  };
  config: {
    baseUrl: string;
    exchanges: readonly string[];
    fetchAfterLocal: string;
    timeZone: string;
    keepDays: number;
    maxDownloadBytes: number;
    maxCsvBytes: number;
    batchRows: number;
    retryMinutes: number;
    stallSeconds: number;
    timeoutMs: number;
    columns: readonly string[];
    retry: { baseMs: number; capMs: number; maxAttempts: number };
  };
  logger: Logger;
  clock?: () => number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
  newId?: () => string;
}

export function createInstrumentsLoader(deps: LoaderDeps) {
  const { storage, config, logger } = deps;
  const clock = deps.clock ?? Date.now;
  const random = deps.random ?? Math.random;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const newId = deps.newId ?? (() => crypto.randomUUID());

  /** The job this worker instance is running (null after a restart even if the record says RUNNING). */
  let running: Promise<void> | null = null;

  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(op: () => Promise<T>): Promise<T> => {
    const run = queue.then(op, op);
    queue = run.catch(() => undefined);
    return run;
  };

  const emptyExchanges = (): ExchangeProgress[] =>
    config.exchanges.map((exchange) => ({
      exchange,
      state: 'PENDING',
      rows: 0,
      badRows: 0,
      bytes: 0,
      totalBytes: null,
    }));

  const readMeta = async <T>(key: string, schema: z.ZodType<T>): Promise<T | undefined> => {
    const db = await deps.openDb();
    try {
      const row = await db.get('meta', key);
      if (row === undefined) return undefined;
      const parsed = schema.safeParse(row.value);
      return parsed.success ? parsed.data : undefined; // invalid cache -> reload (DATA_DESIGN 3)
    } finally {
      db.close();
    }
  };
  const writeMeta = async (key: string, value: unknown): Promise<void> => {
    const db = await deps.openDb();
    try {
      await db.put('meta', { key, value });
    } finally {
      db.close();
    }
  };

  /** What IndexedDB says (survives browser restarts, unlike storage.session). */
  const facts = async () => {
    const activeDate = (await readMeta(ACTIVE_DATE_KEY, z.string())) ?? null;
    const now = clock();
    const today = localDate(now, config.timeZone);
    const todayAfter = epochAtLocal(today, config.fetchAfterLocal, config.timeZone);
    const active =
      activeDate === null ? undefined : await readMeta(loadKey(activeDate), LoadRecord);
    const due =
      activeDate === null ||
      activeDate < today ||
      (now >= todayAfter && (active?.completedAt ?? 0) < todayAfter);
    return { activeDate, today, due, now };
  };

  const load = async (): Promise<LoaderRecord> => {
    const stored = await storage.get(INSTRUMENTS_STATUS_KEY);
    if (stored !== undefined) return stored;
    const f = await facts();
    return {
      status: {
        state: f.activeDate === null ? 'IDLE' : 'DONE',
        activeDate: f.activeDate,
        targetDate: null,
        exchanges: [],
        error: null,
        nextAttemptAt: null,
        updatedAt: f.now,
      },
      job: null,
    };
  };

  const save = async (record: LoaderRecord): Promise<InstrumentsStatus> => {
    const next = { ...record, status: { ...record.status, updatedAt: clock() } };
    await storage.set(INSTRUMENTS_STATUS_KEY, next);
    return next.status;
  };

  const update = (mutate: (r: LoaderRecord) => LoaderRecord | Promise<LoaderRecord>) =>
    serial(async () => save(await mutate(await load())));

  const setExchange = (r: LoaderRecord, exchange: string, patch: Partial<ExchangeProgress>) => ({
    ...r,
    status: {
      ...r.status,
      exchanges: r.status.exchanges.map((e) => (e.exchange === exchange ? { ...e, ...patch } : e)),
    },
  });

  const scheduleDaily = async (): Promise<void> => {
    await deps.alarms.schedule(
      INSTRUMENTS_DAILY_ALARM,
      nextDailyExpiry(clock(), config.fetchAfterLocal, config.timeZone),
    );
  };

  /** Keeps the active date + the newest completed dates up to keepDays; deletes the rest. */
  const retention = async (activeDate: string): Promise<string[]> => {
    const db = await deps.openDb();
    try {
      const keys = (await db.getAllKeys('meta')).filter((k) => k.startsWith('instruments.load.'));
      const dates: { date: string; completed: boolean }[] = [];
      for (const k of keys) {
        const rec = LoadRecord.safeParse((await db.get('meta', k))?.value);
        dates.push({
          date: k.slice('instruments.load.'.length),
          completed: rec.success && rec.data.completedAt !== null,
        });
      }
      const keep = new Set<string>([activeDate]);
      for (const d of dates
        .filter((x) => x.completed)
        .map((x) => x.date)
        .sort()
        .reverse()) {
        if (keep.size >= config.keepDays) break;
        keep.add(d);
      }
      // Also any date that has rows but no load record (interrupted older runs).
      const rowDates = new Set<string>();
      let cursor = await db.transaction('instruments').store.openKeyCursor();
      while (cursor !== null) {
        const date = cursor.key[0];
        rowDates.add(date);
        // jump to the next date
        cursor = await cursor.continue([date, '￿￿', []] as unknown as [string, string, string]);
      }
      const drop = [...new Set([...dates.map((x) => x.date), ...rowDates])].filter(
        (d) => !keep.has(d),
      );
      for (const d of drop) {
        await db.delete('instruments', IDBKeyRange.bound([d], [d, []]));
        await db.delete('meta', loadKey(d));
      }
      if (drop.length > 0)
        logger.info('instruments: retention deleted dates', { dates: drop.join(',') });
      await db.put('meta', { key: 'cleanup.lastRunAt', value: clock() });
      return drop;
    } finally {
      db.close();
    }
  };

  const fail = async (code: AppErrorCode, needsKite: boolean): Promise<void> => {
    const at = needsKite ? null : clock() + config.retryMinutes * 60_000;
    if (at !== null) await deps.alarms.schedule(INSTRUMENTS_RETRY_ALARM, at);
    await update((r) => ({
      status: {
        ...r.status,
        state: needsKite ? 'NEEDS_KITE' : 'FAILED',
        error: code,
        nextAttemptAt: at,
        exchanges: r.status.exchanges.map((e) =>
          e.state === 'RUNNING' ? { ...e, state: 'FAILED' } : e,
        ),
      },
      job: null,
    }));
  };

  /** Runs (or resumes) the load of `target`. */
  async function runJob(
    target: string,
    force: boolean,
    session: { loginAt: number },
  ): Promise<void> {
    const jobId = newId();
    let record = (force ? undefined : await readMeta(loadKey(target), LoadRecord)) ?? {
      startedAt: clock(),
      completedAt: null,
      exchanges: {},
    };
    if (force) record = { startedAt: clock(), completedAt: null, exchanges: {} };
    await writeMeta(loadKey(target), record);
    await deps.alarms.clear(INSTRUMENTS_RETRY_ALARM);
    await update((r) => ({
      status: {
        ...r.status,
        state: 'RUNNING',
        targetDate: target,
        error: null,
        nextAttemptAt: null,
        exchanges: emptyExchanges().map((e) => {
          const done = record.exchanges[e.exchange];
          return done === undefined
            ? e
            : { ...e, state: 'DONE', rows: done.rows, badRows: done.badRows };
        }),
      },
      job: { id: jobId, loginAt: session.loginAt, lastProgressAt: clock() },
    }));

    for (const exchange of config.exchanges) {
      if (record.exchanges[exchange] !== undefined) continue; // resumed: already loaded
      let attempt = 0;
      for (;;) {
        attempt++;
        const live = await deps.session();
        if (live?.loginAt !== session.loginAt) {
          logger.info('instruments: stopped - Kite session ended', { exchange });
          await fail('KITE_SESSION_EXPIRED', true);
          return;
        }
        await update((r) =>
          setExchange(r, exchange, {
            state: 'RUNNING',
            rows: 0,
            badRows: 0,
            bytes: 0,
            totalBytes: null,
          }),
        );
        try {
          await deps.acquireToken();
          const result = await deps.runExchange({
            jobId,
            tradingDate: target,
            exchange,
            url: `${config.baseUrl.replace(/\/+$/, '')}/instruments/${exchange}`,
            apiKey: live.apiKey,
            accessToken: live.accessToken,
            version: '3',
            timeoutMs: config.timeoutMs,
            maxDownloadBytes: config.maxDownloadBytes,
            maxCsvBytes: config.maxCsvBytes,
            batchRows: config.batchRows,
            columns: [...config.columns],
          });
          record = {
            ...record,
            exchanges: {
              ...record.exchanges,
              [exchange]: {
                rows: result.rows,
                badRows: result.badRows,
                skipped: result.skipped,
                completedAt: clock(),
                offMainThread: result.offMainThread,
              },
            },
          };
          await writeMeta(loadKey(target), record);
          // Skipped rows: counts per reason only (field/rule names - no row content).
          logger.info('instruments: exchange loaded', {
            exchange,
            rows: result.rows,
            badRows: result.badRows,
            skipped: JSON.stringify(result.skipped).slice(0, 300),
            offMainThread: result.offMainThread,
          });
          await update((r) =>
            setExchange(r, exchange, {
              state: 'DONE',
              rows: result.rows,
              badRows: result.badRows,
              bytes: result.bytes,
            }),
          );
          break;
        } catch (raw: unknown) {
          const e = AppError.from(raw);
          logger.warn('instruments: exchange failed', { exchange, attempt, code: e.code });
          if (e.code === 'KITE_SESSION_EXPIRED') {
            // Review K-5: only an error from the CURRENT session may end it.
            const now = await deps.session();
            if (now !== null && now.loginAt === session.loginAt) await deps.reportKiteError(e);
            await fail(e.code, true);
            return;
          }
          if (RETRYABLE.has(e.code) && attempt < config.retry.maxAttempts) {
            const exp = Math.min(config.retry.capMs, config.retry.baseMs * 2 ** (attempt - 1));
            await sleep(Math.floor(random() * exp)); // full jitter
            continue;
          }
          if (e.code !== 'KITE_ABORTED' && !RETRYABLE.has(e.code)) {
            await deps.reportKiteError(e).catch(() => undefined); // faults -> connection ERROR
          }
          await fail(e.code, false);
          return;
        }
      }
    }

    // Every exchange done: atomic switch to the new list, then retention.
    record = { ...record, completedAt: clock() };
    await writeMeta(loadKey(target), record);
    await writeMeta(ACTIVE_DATE_KEY, target);
    await retention(target);
    await scheduleDaily();
    await update((r) => ({
      status: { ...r.status, state: 'DONE', activeDate: target, error: null, nextAttemptAt: null },
      job: null,
    }));
    const total = Object.values(record.exchanges).reduce((n, x) => n + x.rows, 0);
    logger.info('instruments: list active', { date: target, rows: total });
  }

  /** Starts a load if due (or forced) and possible. Returns at once; the job runs in the background. */
  const maybeRun = (options: { force?: boolean; reason: string }): Promise<InstrumentsStatus> =>
    serial(async () => {
      const record = await load();
      if (running !== null) return record.status; // already running in this worker
      const f = await facts();
      if (!f.due && options.force !== true) {
        await scheduleDaily();
        const state = f.activeDate === null ? 'IDLE' : 'DONE';
        return save({
          status: {
            ...record.status,
            state,
            activeDate: f.activeDate,
            error: null,
            nextAttemptAt: null,
          },
          job: null,
        });
      }
      const session = await deps.session();
      if (session === null) {
        return save({
          status: {
            ...record.status,
            state: 'NEEDS_KITE',
            activeDate: f.activeDate,
            targetDate: f.today,
            error: null,
            nextAttemptAt: null,
          },
          job: null,
        });
      }
      logger.info('instruments: load starting', {
        date: f.today,
        reason: options.reason,
        force: options.force === true,
      });
      const job = runJob(f.today, options.force === true, session)
        .catch(async (error: unknown) => {
          logger.error('instruments: run crashed', { error });
          await fail(AppError.from(error).code, false);
        })
        .finally(() => {
          running = null;
        });
      running = job;
      return { ...record.status, state: 'RUNNING', targetDate: f.today };
    });

  return {
    /** Current status; repairs a RUNNING record left by a stopped worker (resume later). */
    status: (): Promise<InstrumentsStatus> =>
      serial(async () => {
        const record = await load();
        if (record.status.state === 'RUNNING' && running === null) {
          // This worker is not running it (restart) or it stalled: mark resumable.
          const at = clock() + config.retryMinutes * 60_000;
          await deps.alarms.schedule(INSTRUMENTS_RETRY_ALARM, at);
          return save({
            status: { ...record.status, state: 'FAILED', error: 'KITE_TIMEOUT', nextAttemptAt: at },
            job: null,
          });
        }
        return record.status;
      }),

    maybeRun,

    /** Progress from the offscreen document (throttled there). */
    onProgress: (p: {
      jobId: string;
      exchange: string;
      rows: number;
      badRows: number;
      bytes: number;
      totalBytes: number | null;
    }) =>
      update((r) => {
        if (r.job?.id !== p.jobId) return r; // stale event from an older job
        const next = setExchange(r, p.exchange, {
          rows: p.rows,
          badRows: p.badRows,
          bytes: p.bytes,
          totalBytes: p.totalBytes,
        });
        return { ...next, job: { ...r.job, lastProgressAt: clock() } };
      }),

    /** Daily / retry alarm. */
    onAlarm: (name: string) =>
      name === INSTRUMENTS_DAILY_ALARM || name === INSTRUMENTS_RETRY_ALARM
        ? maybeRun({ reason: name })
        : Promise.resolve(null),

    /** Kite connected (or session changed): a pending load can start. */
    onKiteConnected: () => maybeRun({ reason: 'kite-connected' }),

    /** For tests / diagnostics. */
    whenIdle: async (): Promise<void> => {
      await running;
    },
    retention,
  };
}
export type InstrumentsLoader = ReturnType<typeof createInstrumentsLoader>;
