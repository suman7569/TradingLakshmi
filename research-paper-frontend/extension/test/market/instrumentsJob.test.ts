// Step 5.1: one exchange of the instruments load (the code that runs in the Web Worker) against a
// local MOCK Kite and an in-memory IndexedDB. Fixture CSVs: realistic subset of NSE/BSE/NFO/BFO incl.
// indices, stocks, index + stock options, futures and malformed rows (test/fixtures/instruments).
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { type AppError, type InstrumentsJob, isAppError } from '@ocl/shared';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KITE_CONFIG } from '../../src/config/kiteConfig';
import { openAppDb } from '../../src/core/idb/appDb';
import { CsvStreamParser, parseCsv } from '../../src/core/kite/rest/instrumentsCsv';
import { createRowBuilder } from '../../src/core/market/instrumentRows';
import { type JobProgress, runInstrumentsJob } from '../../src/core/market/instrumentsJob';
import { captureLogger } from '../fakes/logger.fake';
import {
  kiteError,
  MARKET_API_KEY,
  MARKET_TOKEN,
  type MockMarket,
  startMockMarket,
} from '../kite/mockKiteMarket';

const FIX = join(__dirname, '../fixtures/instruments');
const csv = (ex: string): string => readFileSync(join(FIX, `${ex}.csv`), 'utf8');
const DATE = '2026-11-30';
const COLUMNS = KITE_CONFIG.rest.instruments.columns;

let kite: MockMarket;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  kite = await startMockMarket();
});
afterEach(async () => {
  await kite.close();
});

const jobFor = (exchange: string, extra: Partial<InstrumentsJob> = {}): InstrumentsJob => ({
  jobId: '0193a1b2-0000-7000-8000-000000000001',
  tradingDate: DATE,
  exchange,
  url: `${kite.baseUrl}/instruments/${exchange}`,
  apiKey: MARKET_API_KEY,
  accessToken: MARKET_TOKEN,
  version: '3',
  timeoutMs: 5000,
  maxDownloadBytes: 10_000_000,
  maxCsvBytes: 10_000_000,
  batchRows: 3,
  columns: [...COLUMNS],
  ...extra,
});

async function run(exchange: string, extra: Partial<InstrumentsJob> = {}) {
  const log = captureLogger();
  const progress: JobProgress[] = [];
  const result = await runInstrumentsJob(jobFor(exchange, extra), {
    fetch: (i, init) => fetch(i, init),
    openDb: () => openAppDb(log.logger),
    onProgress: (p) => progress.push(p),
    logger: log.logger,
    offMainThread: false,
    progressEveryMs: 0,
  });
  return { result, progress, log };
}

const rowsOf = async (exchange?: string) => {
  const db = await openAppDb(captureLogger().logger);
  const all = await db.getAll('instruments');
  db.close();
  return exchange === undefined ? all : all.filter((r) => r.exchange === exchange);
};

const fail = async (p: Promise<unknown>): Promise<AppError> => {
  try {
    await p;
  } catch (e: unknown) {
    return e as AppError;
  }
  throw new Error('expected a rejection');
};

describe('fixture dumps: valid rows stored, malformed rows counted by reason', () => {
  it('NFO: 12 options/futures stored, 4 skipped with reasons, auth headers sent', async () => {
    kite.on('GET /instruments/NFO', { status: 200, text: csv('NFO') });
    const { result, progress } = await run('NFO');
    expect(result).toMatchObject({ rows: 12, badRows: 4 });
    expect(result.skipped).toEqual({
      lotSize: 1,
      strike: 1,
      'duplicate-instrument_token': 1,
      'duplicate-tradingsymbol': 1,
    });
    const rows = await rowsOf('NFO');
    expect(rows).toHaveLength(12);
    expect(rows.find((r) => r.tradingsymbol === 'NIFTY26D0124000CE')).toEqual({
      tradingDate: DATE,
      exchange: 'NFO',
      tradingsymbol: 'NIFTY26D0124000CE',
      instrumentToken: 10194690,
      exchangeToken: 39823,
      name: 'NIFTY',
      expiry: '2026-12-01',
      strike: 24000,
      tickSize: 0.05,
      lotSize: 75,
      instrumentType: 'CE',
      segment: 'NFO-OPT',
    }); // last_price NOT stored (DATA_DESIGN 3.2)
    expect(rows.find((r) => r.tradingsymbol === 'M&M26DEC3000CE')?.name).toBe('M&M, LTD "TEST"');
    expect(new Set(rows.map((r) => r.instrumentType))).toEqual(new Set(['FUT', 'CE', 'PE']));
    expect(kite.seen[0]?.headers['x-kite-version']).toBe('3');
    expect(kite.seen[0]?.headers.authorization).toBe(`token ${MARKET_API_KEY}:${MARKET_TOKEN}`);
    expect(progress.at(-1)?.rows).toBe(12);
  });

  it('NSE: indices + stocks (special symbols), exchange mismatch / short row / bad token skipped', async () => {
    kite.on('GET /instruments/NSE', { status: 200, text: csv('NSE') });
    const { result } = await run('NSE');
    expect(result).toMatchObject({ rows: 7, badRows: 3 });
    expect(result.skipped).toEqual({
      'field-count': 1,
      instrumentToken: 1,
      'exchange-mismatch': 1,
    });
    const symbols = (await rowsOf('NSE')).map((r) => r.tradingsymbol).sort();
    expect(symbols).toEqual([
      'BAJAJ-AUTO',
      'INFY',
      'M&M',
      'NIFTY 50',
      'NIFTY BANK',
      'RELIANCE',
      'TCS',
    ]);
    expect((await rowsOf('NSE')).filter((r) => r.segment === 'INDICES')).toHaveLength(2);
  });

  it('BSE + BFO (second exchange family): indices, stock, SENSEX options/futures', async () => {
    kite.on('GET /instruments/BSE', { status: 200, text: csv('BSE') });
    kite.on('GET /instruments/BFO', { status: 200, text: csv('BFO') });
    expect((await run('BSE')).result).toMatchObject({
      rows: 3,
      badRows: 1,
      skipped: { expiry: 1 },
    });
    expect((await run('BFO')).result).toMatchObject({
      rows: 4,
      badRows: 1,
      skipped: { 'field-count': 1 },
    });
    expect((await rowsOf('BFO')).map((r) => r.instrumentType).sort()).toEqual([
      'CE',
      'CE',
      'FUT',
      'PE',
    ]);
  });

  it('the log never contains row content or the token', async () => {
    kite.on('GET /instruments/NFO', { status: 200, text: csv('NFO') });
    const { log } = await run('NFO');
    expect(log.text()).not.toContain('HEXSTRIKE');
    expect(log.text()).not.toContain(MARKET_TOKEN);
  });
});

describe('streaming', () => {
  it('a body sent in 7-byte chunks (splits fields, quotes, "" escapes and CRLF) parses the same', async () => {
    kite.on('GET /instruments/NFO', { status: 200, text: csv('NFO'), chunkSize: 7 });
    expect((await run('NFO')).result).toMatchObject({ rows: 12, badRows: 4 });
  });

  it('CsvStreamParser: every chunking of the fixture gives the one-shot result', () => {
    const text = csv('NFO');
    const expected = parseCsv(text);
    for (const size of [1, 2, 3, 5, 13, 64, 1000]) {
      const p = new CsvStreamParser();
      const out: string[][] = [];
      for (let i = 0; i < text.length; i += size) p.push(text.slice(i, i + size), out);
      expect(p.end(out), `chunk ${String(size)}`).toEqual(expected);
    }
  });

  it('raw gzip body and Content-Encoding gzip both work', async () => {
    kite.on('GET /instruments/NFO', {
      status: 200,
      bytes: new Uint8Array(gzipSync(csv('NFO'))),
      headers: { 'Content-Type': 'application/gzip' },
    });
    kite.on('GET /instruments/BFO', {
      status: 200,
      bytes: new Uint8Array(gzipSync(csv('BFO'))),
      headers: { 'Content-Type': 'text/csv', 'Content-Encoding': 'gzip' },
    });
    expect((await run('NFO')).result.rows).toBe(12);
    expect((await run('BFO')).result.rows).toBe(4);
  });

  it('a second run of the same exchange replaces (idempotent restart), never duplicates', async () => {
    kite.on('GET /instruments/NFO', { status: 200, text: csv('NFO') });
    await run('NFO');
    await run('NFO');
    expect(await rowsOf('NFO')).toHaveLength(12);
  });

  it('a large dump (30,000 rows) streams through in batches', async () => {
    const head = COLUMNS.join(',');
    const lines = [head];
    for (let i = 0; i < 30_000; i++)
      lines.push(
        `${String(20_000_000 + i)},${String(i)},SYM${String(i)}CE,NIFTY,0,2026-12-29,${String(10_000 + i)},0.05,75,CE,NFO-OPT,NFO`,
      );
    kite.on('GET /instruments/NFO', { status: 200, text: lines.join('\n'), chunkSize: 16_384 });
    const { result, progress } = await run('NFO', { batchRows: 2000 });
    expect(result.rows).toBe(30_000);
    expect(progress.length).toBeGreaterThan(5); // progress during the load, not only at the end
  }, 30_000);
});

describe('failures are AppErrors (never crashes), nothing half-switched', () => {
  it('403 TokenException -> KITE_SESSION_EXPIRED', async () => {
    kite.on('GET /instruments/NFO', kiteError(403, 'TokenException'));
    expect((await fail(run('NFO'))).code).toBe('KITE_SESSION_EXPIRED');
  });
  it('403 permission (plan without data) -> KITE_PERMISSION_DENIED; 500 -> KITE_SERVER_ERROR', async () => {
    kite.on('GET /instruments/NFO', kiteError(403, 'PermissionException'));
    kite.on('GET /instruments/BFO', kiteError(500, 'GeneralException'));
    expect((await fail(run('NFO'))).code).toBe('KITE_PERMISSION_DENIED');
    expect((await fail(run('BFO'))).code).toBe('KITE_SERVER_ERROR');
  });
  it('a changed header -> KITE_DATA_FORMAT_CHANGED', async () => {
    kite.on('GET /instruments/NFO', { status: 200, text: csv('NFO').replace('tick_size', 'tick') });
    expect((await fail(run('NFO'))).code).toBe('KITE_DATA_FORMAT_CHANGED');
  });
  it('an unterminated quote fails the dump (review K-6)', async () => {
    kite.on('GET /instruments/NFO', {
      status: 200,
      text: `${COLUMNS.join(',')}\n1,2,A,"broken,0,,0,0.05,1,CE,NFO-OPT,NFO\n`,
    });
    expect((await fail(run('NFO'))).safeDetails['reason']).toBe('csv-unterminated-quote');
  });
  it('an empty body / header only -> errors', async () => {
    kite.on('GET /instruments/NFO', { status: 200, text: '' });
    kite.on('GET /instruments/BFO', { status: 200, text: `${COLUMNS.join(',')}\n` });
    expect((await fail(run('NFO'))).code).toBe('KITE_DATA_FORMAT_CHANGED');
    expect((await fail(run('BFO'))).safeDetails['reason']).toBe('no-valid-rows');
  });
  it('review K-9: Content-Length over the cap is refused before reading; a streamed body over the cap is stopped', async () => {
    kite.on('GET /instruments/NFO', { status: 200, text: csv('NFO') });
    expect((await fail(run('NFO', { maxDownloadBytes: 100 }))).safeDetails['reason']).toBe(
      'download-too-large',
    );
    kite.on('GET /instruments/BFO', { status: 200, text: csv('BFO'), chunkSize: 50 });
    // chunked = no Content-Length: the running count stops it
    expect((await fail(run('BFO', { maxDownloadBytes: 120 }))).safeDetails['reason']).toBe(
      'download-too-large',
    );
  });
  it('timeout -> KITE_TIMEOUT; dropped connection mid-stream -> KITE_UNAVAILABLE (retryable)', async () => {
    kite.on('GET /instruments/NFO', { status: 200, text: csv('NFO'), delayMs: 500 });
    expect(
      (await fail(run('NFO', { timeoutMs: 1000 }).then(() => run('NFO', { timeoutMs: 100 })))).code,
    ).toBe('KITE_TIMEOUT');
    kite.on('GET /instruments/BFO', {
      status: 200,
      text: csv('NFO').repeat(50),
      chunkSize: 100,
      dropAfterBytes: 400,
    });
    expect(isAppError(await fail(run('BFO')), 'KITE_UNAVAILABLE')).toBe(true);
  });
});

describe('row builder reasons', () => {
  it('header mismatch throws; reasons are field/rule names only', () => {
    const b = createRowBuilder({ columns: COLUMNS, exchange: 'NFO', tradingDate: DATE });
    expect(() => {
      b.header(['wrong']);
    }).toThrow();
    b.header([...COLUMNS]);
    expect(b.row(['1'])).toBeNull();
    expect(b.row('9,9,X,LONG,0,,0,0.05,1,THIS_TYPE_IS_TOO_LONG,NFO-OPT,NFO'.split(','))).toBeNull();
    expect(b.skipped).toEqual({ 'field-count': 1, instrumentType: 1 });
  });
});
