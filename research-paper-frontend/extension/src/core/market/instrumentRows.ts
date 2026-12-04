// Instruments dump rows -> IndexedDB records (Step 5.1; DATA_DESIGN 3.2). Pure, DOM-free: runs in
// the instruments Web Worker. Every row is validated twice - the CSV text (InstrumentRow, strict
// numbers since review K-6) and the stored shape (InstrumentRecord) - and a skipped row is counted
// under a REASON (rule or field name). Row content is never logged or returned.
import { AppError } from '@ocl/shared';
import { InstrumentRecord } from '../idb/appDb';
import { InstrumentRow } from '../kite/rest/instrumentsCsv';

export type SkipCounts = Record<string, number>;

export interface RowBuilder {
  /** First record must be the header; throws KITE_DATA_FORMAT_CHANGED if it differs. */
  header(fields: string[]): void;
  /** A data record -> stored record, or null (counted as skipped). */
  row(fields: string[]): InstrumentRecord | null;
  readonly skipped: Readonly<SkipCounts>;
  readonly badRows: number;
}

export function createRowBuilder(options: {
  columns: readonly string[];
  exchange: string;
  tradingDate: string;
}): RowBuilder {
  const { columns, exchange, tradingDate } = options;
  const skipped: SkipCounts = {};
  let badRows = 0;
  let index: Map<string, number> | null = null;
  // DATA_DESIGN 3.2 keys: primary [date, exchange, tradingsymbol]; unique [date, instrumentToken].
  const seenSymbols = new Set<string>();
  const seenTokens = new Set<number>();

  const skip = (reason: string): null => {
    badRows++;
    skipped[reason] = (skipped[reason] ?? 0) + 1;
    return null;
  };

  return {
    get skipped() {
      return skipped;
    },
    get badRows() {
      return badRows;
    },
    header(fields) {
      const clean = fields.map((f, i) => (i === 0 ? f.replace(/^\uFEFF/, '') : f).trim());
      if (clean.length !== columns.length || clean.some((h, i) => h !== columns[i])) {
        throw new AppError('KITE_DATA_FORMAT_CHANGED', {
          safeDetails: {
            exchange,
            expected: columns.join(',').slice(0, 300),
            got: clean.join(',').slice(0, 300),
          },
        });
      }
      index = new Map(clean.map((h, i) => [h, i]));
    },
    row(fields) {
      if (index === null) throw new AppError('INTERNAL', { safeDetails: { reason: 'no-header' } });
      if (fields.length !== columns.length) return skip('field-count');
      const at = index;
      const col = (name: string): string | undefined => {
        const i = at.get(name);
        return i === undefined ? undefined : fields[i];
      };
      const parsed = InstrumentRow.safeParse({
        instrumentToken: col('instrument_token'),
        exchangeToken: col('exchange_token'),
        tradingsymbol: col('tradingsymbol'),
        name: col('name'),
        lastPrice: col('last_price'),
        expiry: col('expiry'),
        strike: col('strike'),
        tickSize: col('tick_size'),
        lotSize: col('lot_size'),
        instrumentType: col('instrument_type'),
        segment: col('segment'),
        exchange: col('exchange'),
      });
      if (!parsed.success) return skip(String(parsed.error.issues[0]?.path[0] ?? 'row'));
      const r = parsed.data;
      if (r.exchange !== exchange) return skip('exchange-mismatch');
      // last_price is NOT stored: the dump's price is not real time (DATA_DESIGN 3.2).
      const record = InstrumentRecord.safeParse({
        tradingDate,
        exchange: r.exchange,
        tradingsymbol: r.tradingsymbol,
        instrumentToken: r.instrumentToken,
        exchangeToken: r.exchangeToken,
        name: r.name,
        expiry: r.expiry,
        strike: r.strike,
        tickSize: r.tickSize,
        lotSize: r.lotSize,
        instrumentType: r.instrumentType,
        segment: r.segment,
      });
      if (!record.success) return skip(String(record.error.issues[0]?.path[0] ?? 'record'));
      if (seenSymbols.has(r.tradingsymbol)) return skip('duplicate-tradingsymbol');
      if (seenTokens.has(r.instrumentToken)) return skip('duplicate-instrument_token');
      seenSymbols.add(r.tradingsymbol);
      seenTokens.add(r.instrumentToken);
      return record.data;
    },
  };
}
