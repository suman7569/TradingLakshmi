// One exchange of the daily instruments load (Step 5.1; MKT-01, DATA_DESIGN 3). Runs inside the
// instruments Web Worker (never on a page's main thread - F2):
//   GET /instruments/{exchange} (streamed) -> gunzip if the body is raw gzip -> UTF-8 decode ->
//   incremental CSV parse -> row validation (skips counted by reason) -> IndexedDB in batches.
// Idempotent: the (date, exchange) rows are deleted first, so a retry after a failure or an
// interrupted worker simply runs the exchange again (resume = the loader skips DONE exchanges).
// Review K-9: download and decompressed sizes are capped. Errors are AppErrors (KITE 5.4 map).
import { AppError, type InstrumentsJob, type InstrumentsJobResult, type Logger } from '@ocl/shared';
import type { IDBPDatabase } from 'idb';
import type { AppDbV1, InstrumentRecord } from '../idb/appDb';
import { CsvStreamParser } from '../kite/rest/instrumentsCsv';
import { mapKiteError } from '../kite/rest/errorMap';
import { createRowBuilder } from './instrumentRows';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface JobProgress {
  rows: number;
  badRows: number;
  bytes: number;
  totalBytes: number | null;
}

export interface JobDeps {
  fetch: FetchLike;
  openDb: () => Promise<IDBPDatabase<AppDbV1>>;
  onProgress: (p: JobProgress) => void;
  logger: Logger;
  /** true inside a WorkerGlobalScope (reported back as proof, F2). */
  offMainThread: boolean;
  signal?: AbortSignal;
  now?: () => number;
  /** Minimum ms between progress reports. */
  progressEveryMs?: number;
}

const GZIP = [0x1f, 0x8b];
const ERROR_BODY_CAP = 64 * 1024;

function tooLarge(what: string, limit: number): AppError {
  return new AppError('KITE_RESPONSE_INVALID', {
    safeDetails: { reason: `${what}-too-large`, limit },
  });
}

/** Wraps the response body: counts bytes, enforces the cap, keeps the first chunk for sniffing. */
async function countedBody(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  onBytes: (n: number) => void,
): Promise<{ stream: ReadableStream<Uint8Array>; gzip: boolean }> {
  const reader = body.getReader();
  let total = 0;
  const count = (chunk: Uint8Array): void => {
    total += chunk.byteLength;
    if (total > maxBytes) throw tooLarge('download', maxBytes);
    onBytes(total);
  };
  const first = await reader.read();
  if (first.value !== undefined) count(first.value);
  const gzip =
    first.value !== undefined && first.value[0] === GZIP[0] && first.value[1] === GZIP[1];
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (first.value !== undefined) controller.enqueue(first.value);
      if (first.done) controller.close();
    },
    async pull(controller) {
      const next = await reader.read();
      if (next.done) {
        controller.close();
        return;
      }
      count(next.value);
      controller.enqueue(next.value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return { stream, gzip };
}

export async function runInstrumentsJob(
  job: InstrumentsJob,
  deps: JobDeps,
): Promise<InstrumentsJobResult> {
  const now = deps.now ?? Date.now;
  const route = `/instruments/${job.exchange}`;
  const ctl = new AbortController();
  const flags = { timedOut: false, headerSeen: false }; // mutated from callbacks
  const timer = setTimeout(() => {
    flags.timedOut = true;
    ctl.abort();
  }, job.timeoutMs);
  const onAbort = (): void => {
    ctl.abort();
  };
  deps.signal?.addEventListener('abort', onAbort, { once: true });

  const fail = (
    code: AppError['code'],
    status: number,
    extra: Record<string, string | number> = {},
  ) => new AppError(code, { safeDetails: { path: route, status, ...extra } });

  try {
    let response: Response;
    try {
      response = await deps.fetch(job.url, {
        method: 'GET',
        headers: {
          'X-Kite-Version': job.version,
          Authorization: `token ${job.apiKey}:${job.accessToken}`,
        },
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error', // review K-8
        signal: ctl.signal,
      });
    } catch (error: unknown) {
      if (flags.timedOut) throw fail('KITE_TIMEOUT', 0);
      if (deps.signal?.aborted === true) throw fail('KITE_ABORTED', 0);
      throw new AppError('KITE_UNAVAILABLE', { safeDetails: { path: route }, cause: error });
    }

    if (response.status < 200 || response.status >= 300) {
      // Kite error envelope (JSON) - read at most 64 KB of it.
      let errorType: string | undefined;
      try {
        const text = (await response.text()).slice(0, ERROR_BODY_CAP);
        const parsed = JSON.parse(text) as { error_type?: unknown };
        if (typeof parsed.error_type === 'string') errorType = parsed.error_type.slice(0, 64);
      } catch {
        errorType = undefined;
      }
      const code = mapKiteError({ method: 'GET', route, status: response.status, errorType });
      deps.logger.warn('instruments: error response', {
        path: route,
        status: response.status,
        errorType: errorType ?? null,
        code,
      });
      throw fail(code, response.status, errorType === undefined ? {} : { errorType });
    }
    const length = Number(response.headers.get('Content-Length'));
    const totalBytes = Number.isFinite(length) && length > 0 ? length : null;
    if (totalBytes !== null && totalBytes > job.maxDownloadBytes)
      throw tooLarge('download', job.maxDownloadBytes);
    if (response.body === null)
      throw fail('KITE_RESPONSE_INVALID', response.status, { reason: 'no-body' });

    // --- stream -> (gunzip) -> text -> CSV records -> rows -> IndexedDB
    const progress: JobProgress = { rows: 0, badRows: 0, bytes: 0, totalBytes };
    let lastReport = 0;
    const report = (force = false): void => {
      const t = now();
      if (force || t - lastReport >= (deps.progressEveryMs ?? 250)) {
        lastReport = t;
        deps.onProgress({ ...progress });
      }
    };
    const { stream, gzip } = await countedBody(response.body, job.maxDownloadBytes, (n) => {
      progress.bytes = n;
    });
    const plain = gzip
      ? stream.pipeThrough(
          new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>,
        )
      : stream;
    // Typing only: TextDecoderStream accepts any BufferSource (a superset of Uint8Array).
    const decoder = new TextDecoderStream() as unknown as TransformStream<Uint8Array, string>;
    const text = plain.pipeThrough(decoder).getReader();

    const db = await deps.openDb();
    try {
      // Idempotent restart of this exchange: drop what a previous attempt left.
      await db.delete(
        'instruments',
        IDBKeyRange.bound([job.tradingDate, job.exchange], [job.tradingDate, job.exchange, []]),
      );
      const parser = new CsvStreamParser();
      const rows = createRowBuilder({
        columns: job.columns,
        exchange: job.exchange,
        tradingDate: job.tradingDate,
      });
      let csvChars = 0;
      let batch: InstrumentRecord[] = [];
      const flush = async (): Promise<void> => {
        if (batch.length === 0) return;
        const out = batch;
        batch = [];
        const tx = db.transaction('instruments', 'readwrite');
        try {
          for (const r of out) void tx.store.put(r);
          await tx.done;
        } catch (error: unknown) {
          throw new AppError('STORAGE_FAILED', {
            safeDetails: { op: 'instruments.put', exchange: job.exchange },
            cause: error,
          });
        }
        progress.rows += out.length;
        report();
      };
      const consume = async (records: string[][]): Promise<void> => {
        for (const fields of records) {
          if (!flags.headerSeen) {
            rows.header(fields);
            flags.headerSeen = true;
            continue;
          }
          const record = rows.row(fields);
          progress.badRows = rows.badRows;
          if (record !== null) batch.push(record);
          if (batch.length >= job.batchRows) await flush();
        }
      };
      for (;;) {
        const { done, value } = await text.read();
        if (done) break;
        csvChars += value.length;
        if (csvChars > job.maxCsvBytes) throw tooLarge('csv', job.maxCsvBytes);
        await consume(parser.push(value));
        report();
      }
      await consume(parser.end());
      if (!flags.headerSeen)
        throw new AppError('KITE_DATA_FORMAT_CHANGED', {
          safeDetails: { exchange: job.exchange, reason: 'empty' },
        });
      await flush();
      if (progress.rows === 0)
        throw fail('KITE_RESPONSE_INVALID', response.status, { reason: 'no-valid-rows' });
      report(true);
      return {
        rows: progress.rows,
        badRows: rows.badRows,
        skipped: { ...rows.skipped },
        bytes: progress.bytes,
        offMainThread: deps.offMainThread,
      };
    } finally {
      db.close();
    }
  } catch (raw: unknown) {
    if (flags.timedOut) throw fail('KITE_TIMEOUT', 0);
    if (deps.signal?.aborted === true) throw fail('KITE_ABORTED', 0);
    if (raw instanceof AppError) throw raw;
    // Dropped connection mid-stream, corrupt gzip, decoder failure: transport-level, retryable.
    throw new AppError('KITE_UNAVAILABLE', {
      safeDetails: { path: route, reason: 'stream' },
      cause: raw,
    });
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onAbort);
  }
}
