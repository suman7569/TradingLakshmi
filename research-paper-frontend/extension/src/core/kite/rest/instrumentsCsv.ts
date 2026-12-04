// Instruments dump CSV -> typed rows (Step 4.4; EF-A "Instruments dump" / "Instruments CSV
// columns"). Pure and DOM-free so it can run in a Web Worker (MKT-01 moves it there in Phase 5).
// - The header must equal the configured column list exactly, else KITE_DATA_FORMAT_CHANGED (the
//   caller keeps the previous day's list, MKT-01).
// - A row that does not validate is counted and skipped - one bad row never fails the dump.
// - RFC 4180 quoting (names may contain commas or quotes).
import { AppError } from '@ocl/shared';
import { z } from 'zod';

// Review K-6: strict decimal text -> number. z.coerce would turn '' into 0 and accept '0x10'.
const DECIMAL = /^-?\d+(\.\d+)?$/;
const INTEGER = /^\d+$/;
const num = z.string().regex(DECIMAL).transform(Number);
const int = z.string().regex(INTEGER).transform(Number);
export const InstrumentRow = z.object({
  instrumentToken: int.refine((n) => n > 0),
  exchangeToken: int,
  tradingsymbol: z.string().min(1).max(64),
  name: z.string().max(200),
  lastPrice: num,
  /** yyyy-mm-dd, or null for instruments without expiry. */
  expiry: z.union([z.literal('').transform(() => null), z.iso.date()]),
  strike: num.refine((n) => n >= 0),
  tickSize: num.refine((n) => n >= 0),
  lotSize: int,
  instrumentType: z.string().min(1).max(16),
  segment: z.string().min(1).max(32),
  exchange: z.string().min(1).max(16),
});
export type InstrumentRow = z.output<typeof InstrumentRow>;

export interface InstrumentsParseResult {
  rows: InstrumentRow[];
  badRows: number;
}

/**
 * Incremental RFC 4180 parser (Step 5.1): feed text chunks of any size (a chunk may end inside a
 * field, a quoted field, a "" escape or a CRLF); complete records come out as soon as they end.
 * Memory stays at one record, so a large dump is parsed while it downloads.
 */
export class CsvStreamParser {
  private field = '';
  private record: string[] = [];
  private quoted = false;
  /** Inside quotes, a '"' was seen: the next char decides ('""' escape or end of quotes). */
  private quoteSeen = false;
  /** A '\r' ended a record: a directly following '\n' belongs to it. */
  private crSeen = false;

  push(chunk: string, out: string[][] = []): string[][] {
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk.charAt(i);
      if (this.crSeen) {
        this.crSeen = false;
        if (c === '\n') continue;
      }
      if (this.quoteSeen) {
        this.quoteSeen = false;
        if (c === '"') {
          this.field += '"';
          continue;
        }
        this.quoted = false; // closing quote; c is handled as unquoted below
      }
      if (this.quoted) {
        if (c === '"') this.quoteSeen = true;
        else this.field += c;
      } else if (c === '"' && this.field === '') this.quoted = true;
      else if (c === ',') {
        this.record.push(this.field);
        this.field = '';
      } else if (c === '\n' || c === '\r') {
        this.crSeen = c === '\r';
        this.record.push(this.field);
        this.field = '';
        if (!(this.record.length === 1 && this.record[0] === '')) out.push(this.record);
        this.record = [];
      } else this.field += c;
    }
    return out;
  }

  /** End of input: flushes the last record; an unterminated quote is an error (review K-6). */
  end(out: string[][] = []): string[][] {
    if (this.quoteSeen) {
      this.quoteSeen = false;
      this.quoted = false;
    }
    if (this.quoted) {
      throw new AppError('KITE_RESPONSE_INVALID', {
        safeDetails: { reason: 'csv-unterminated-quote' },
      });
    }
    if (this.field !== '' || this.record.length > 0) {
      this.record.push(this.field);
      out.push(this.record);
    }
    this.field = '';
    this.record = [];
    return out;
  }
}

/** Splits CSV text into records (handles quoted fields, "" escapes, CRLF/LF, trailing newline). */
export function parseCsv(text: string): string[][] {
  const parser = new CsvStreamParser();
  const records = parser.push(text);
  return parser.end(records);
}

export function parseInstrumentsCsv(
  text: string,
  columns: readonly string[],
): InstrumentsParseResult {
  const records = parseCsv(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  const header = records[0];
  if (header?.length !== columns.length || header.some((h, i) => h.trim() !== columns[i])) {
    throw new AppError('KITE_DATA_FORMAT_CHANGED', {
      safeDetails: {
        expected: columns.join(',').slice(0, 300),
        got: (header ?? []).join(',').slice(0, 300),
      },
    });
  }
  const at = new Map(header.map((h, i) => [h.trim(), i]));
  const col = (f: string[], name: string): string | undefined => {
    const i = at.get(name);
    return i === undefined ? undefined : f[i];
  };
  const rows: InstrumentRow[] = [];
  let badRows = 0;
  for (let r = 1; r < records.length; r++) {
    const f = records[r] ?? [];
    if (f.length !== columns.length) {
      badRows++;
      continue;
    }
    const parsed = InstrumentRow.safeParse({
      instrumentToken: col(f, 'instrument_token'),
      exchangeToken: col(f, 'exchange_token'),
      tradingsymbol: col(f, 'tradingsymbol'),
      name: col(f, 'name'),
      lastPrice: col(f, 'last_price'),
      expiry: col(f, 'expiry'),
      strike: col(f, 'strike'),
      tickSize: col(f, 'tick_size'),
      lotSize: col(f, 'lot_size'),
      instrumentType: col(f, 'instrument_type'),
      segment: col(f, 'segment'),
      exchange: col(f, 'exchange'),
    });
    if (parsed.success) rows.push(parsed.data);
    else badRows++;
  }
  return { rows, badRows };
}
