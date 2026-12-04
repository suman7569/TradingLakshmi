// The extension's IndexedDB database `optionchain`, version 1 (DATA_DESIGN 3.2).
// Record schemas are zod (F1); stores are written by later steps (instruments 5.2,
// snapshots 6.4, journal 12.2, alerts 12.1, AI 10.3).
import type { Logger } from '@ocl/shared';
import type { DBSchema, IDBPDatabase } from 'idb';
import { z } from 'zod';
import { type Migration, openVersionedDb } from './openVersionedDb';

export const APP_DB_NAME = 'optionchain';

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const InstrumentRecord = z.strictObject({
  tradingDate: IsoDate,
  exchange: z.string().min(1).max(16),
  tradingsymbol: z.string().min(1).max(64),
  instrumentToken: z.int().nonnegative(),
  exchangeToken: z.int().nonnegative(),
  name: z.string().max(64),
  expiry: IsoDate.nullable(),
  strike: z.number().nonnegative(),
  tickSize: z.number().nonnegative(),
  lotSize: z.int().nonnegative(),
  instrumentType: z.string().min(1).max(8),
  segment: z.string().min(1).max(16),
});
export type InstrumentRecord = z.infer<typeof InstrumentRecord>;

export const OiSnapshotRecord = z.strictObject({
  v: z.literal(1),
  underlying: z.string().min(1).max(32),
  expiry: IsoDate,
  ts: z.int().nonnegative(),
  spot: z.number(),
  strikes: z.instanceof(Float64Array),
  ceOi: z.instanceof(Float64Array),
  peOi: z.instanceof(Float64Array),
  ceVol: z.instanceof(Float64Array),
  peVol: z.instanceof(Float64Array),
  ceLtp: z.instanceof(Float64Array),
  peLtp: z.instanceof(Float64Array),
  missing: z.instanceof(Uint8Array),
});
export type OiSnapshotRecord = z.infer<typeof OiSnapshotRecord>;

export const MetaRecord = z.strictObject({ key: z.string().min(1).max(128), value: z.unknown() });
export type MetaRecord = z.infer<typeof MetaRecord>;

export const JournalRecordV1 = z.strictObject({
  v: z.literal(1),
  id: z.string().min(1).max(64),
  createdAt: z.int().nonnegative(),
  updatedAt: z.int().nonnegative(),
  underlying: z.string().min(1).max(32),
  tradingsymbol: z.string().min(1).max(64),
  side: z.enum(['BUY', 'SELL']),
  qty: z.int().positive(),
  entryPrice: z.number().nonnegative(),
  exitPrice: z.number().nonnegative().optional(),
  entryAt: z.int().nonnegative(),
  exitAt: z.int().nonnegative().optional(),
  notes: z.string().max(5000),
});
export type JournalRecordV1 = z.infer<typeof JournalRecordV1>;

export const AlertLogRecord = z.strictObject({
  id: z.int().positive().optional(),
  ruleId: z.string().min(1).max(64),
  firedAt: z.int().nonnegative(),
  windowKey: z.string().min(1).max(64),
  observedValue: z.number(),
  message: z.string().max(500),
});
export type AlertLogRecord = z.infer<typeof AlertLogRecord>;

export const AiHistoryRecord = z.strictObject({
  id: z.int().positive().optional(),
  conversationId: z.string().min(1).max(64),
  role: z.enum(['user', 'model']),
  text: z.string().max(100_000),
  createdAt: z.int().nonnegative(),
});
export type AiHistoryRecord = z.infer<typeof AiHistoryRecord>;

export interface AppDbV1 extends DBSchema {
  instruments: {
    key: [string, string, string];
    value: InstrumentRecord;
    indexes: {
      by_token: [string, number];
      by_chain: [string, string, string, string];
      by_segment: [string, string];
    };
  };
  oi_snapshots: {
    key: [string, string, number];
    value: OiSnapshotRecord;
    indexes: { by_ts: number };
  };
  meta: { key: string; value: MetaRecord };
  journal: { key: string; value: JournalRecordV1; indexes: { by_createdAt: number } };
  alert_log: {
    key: number;
    value: AlertLogRecord;
    indexes: { by_firedAt: number; by_rule_window: [string, string] };
  };
  ai_history: { key: number; value: AiHistoryRecord; indexes: { by_createdAt: number } };
}

/** v0 -> v1: create the six stores of DATA_DESIGN 3.2. */
export const migrateV0toV1: Migration = {
  toVersion: 1,
  description: 'create instruments, oi_snapshots, meta, journal, alert_log, ai_history',
  migrate(db) {
    const instruments = db.createObjectStore('instruments', {
      keyPath: ['tradingDate', 'exchange', 'tradingsymbol'],
    });
    instruments.createIndex('by_token', ['tradingDate', 'instrumentToken'], { unique: true });
    instruments.createIndex('by_chain', ['tradingDate', 'name', 'expiry', 'instrumentType']);
    instruments.createIndex('by_segment', ['tradingDate', 'segment']);

    const snapshots = db.createObjectStore('oi_snapshots', {
      keyPath: ['underlying', 'expiry', 'ts'],
    });
    snapshots.createIndex('by_ts', 'ts');

    db.createObjectStore('meta', { keyPath: 'key' });

    const journal = db.createObjectStore('journal', { keyPath: 'id' });
    journal.createIndex('by_createdAt', 'createdAt');

    const alertLog = db.createObjectStore('alert_log', { keyPath: 'id', autoIncrement: true });
    alertLog.createIndex('by_firedAt', 'firedAt');
    alertLog.createIndex('by_rule_window', ['ruleId', 'windowKey'], { unique: true });

    const aiHistory = db.createObjectStore('ai_history', { keyPath: 'id', autoIncrement: true });
    aiHistory.createIndex('by_createdAt', 'createdAt');
  },
};

/** All migrations in order. Append new ones; never edit or reorder merged ones. */
export const APP_DB_MIGRATIONS: readonly Migration[] = [migrateV0toV1];

export function openAppDb(
  logger: Logger,
  hooks: { onBlocked?: () => void; onClosedForUpgrade?: () => void } = {},
): Promise<IDBPDatabase<AppDbV1>> {
  return openVersionedDb<AppDbV1>({
    name: APP_DB_NAME,
    migrations: APP_DB_MIGRATIONS,
    logger,
    ...hooks,
  });
}

/** Timestamp of the latest saved option-chain snapshot, or null when none has been captured. */
export async function latestOiSnapshotAt(logger: Logger): Promise<number | null> {
  const db = await openAppDb(logger);
  try {
    const tx = db.transaction('oi_snapshots', 'readonly');
    const cursor = await tx.store.index('by_ts').openCursor(null, 'prev');
    await tx.done;
    return cursor?.value.ts ?? null;
  } finally {
    db.close();
  }
}
