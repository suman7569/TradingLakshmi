// F4 / DATA_DESIGN 3.3: IndexedDB wrapper with versioned migrations.
// Uses fake-indexeddb (test-only, in-memory IndexedDB for Node).
import 'fake-indexeddb/auto';
import { isAppError } from '@ocl/shared';
import { IDBFactory } from 'fake-indexeddb';
import type { IDBPDatabase } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  APP_DB_MIGRATIONS,
  APP_DB_NAME,
  type AppDbV1,
  JournalRecordV1,
  migrateV0toV1,
  openAppDb,
} from '../../src/core/idb/appDb';
import {
  getValidated,
  type Migration,
  openVersionedDb,
  targetVersion,
} from '../../src/core/idb/openVersionedDb';
import { captureLogger } from '../fakes/logger.fake';

beforeEach(() => {
  // A fresh, empty IndexedDB for every test.
  globalThis.indexedDB = new IDBFactory();
});

const journalRow = (id: string, createdAt: number): JournalRecordV1 => ({
  v: 1,
  id,
  createdAt,
  updatedAt: createdAt,
  underlying: 'NFO:NIFTY',
  tradingsymbol: 'NIFTY26DEC24500CE',
  side: 'BUY',
  qty: 75,
  entryPrice: 120.5,
  entryAt: createdAt,
  notes: 'paper trade',
});

/** Test-only v2: journal records get `tags: []` and v:2; a new index; snapshots cache cleared. */
const testMigrateV1toV2: Migration = {
  toVersion: 2,
  description: 'TEST: journal v2 (tags) + by_underlying index',
  async migrate(_db, tx) {
    const journal = tx.objectStore('journal');
    journal.createIndex('by_underlying', 'underlying');
    let cursor = await journal.openCursor();
    while (cursor) {
      const old = cursor.value as JournalRecordV1;
      await cursor.update({ ...old, v: 2, tags: [] });
      cursor = await cursor.continue();
    }
    await tx.objectStore('oi_snapshots').clear(); // cache store: may be rebuilt
  },
};

const failingMigration: Migration = {
  toVersion: 2,
  description: 'TEST: fails half-way',
  async migrate(_db, tx) {
    const cursor = await tx.objectStore('journal').openCursor();
    if (cursor) await cursor.update({ ...(cursor.value as object), v: 99 }); // half-done work
    throw new Error('boom in migration');
  },
};

async function names(db: IDBPDatabase): Promise<string[]> {
  return Promise.resolve([...db.objectStoreNames].sort());
}

describe('openVersionedDb - fresh install', () => {
  it('creates database v1 with the six DATA_DESIGN 3.2 stores and their indexes', async () => {
    const db = await openAppDb(captureLogger().logger);
    expect(db.version).toBe(1);
    expect(await names(db as unknown as IDBPDatabase)).toEqual([
      'ai_history',
      'alert_log',
      'instruments',
      'journal',
      'meta',
      'oi_snapshots',
    ]);
    const tx = db.transaction(['instruments', 'oi_snapshots', 'alert_log', 'journal'], 'readonly');
    const instruments = tx.objectStore('instruments');
    expect(instruments.keyPath).toEqual(['tradingDate', 'exchange', 'tradingsymbol']);
    expect([...instruments.indexNames].sort()).toEqual(['by_chain', 'by_segment', 'by_token']);
    expect(instruments.index('by_token').unique).toBe(true);
    expect([...tx.objectStore('oi_snapshots').indexNames]).toEqual(['by_ts']);
    expect(tx.objectStore('alert_log').index('by_rule_window').unique).toBe(true);
    expect(tx.objectStore('alert_log').autoIncrement).toBe(true);
    expect([...tx.objectStore('journal').indexNames]).toEqual(['by_createdAt']);
    await tx.done;
    db.close();
  });

  it('round-trips typed-array snapshots and enforces unique indexes', async () => {
    const db = await openAppDb(captureLogger().logger);
    const strikes = new Float64Array([24400, 24500]);
    await db.put('oi_snapshots', {
      v: 1,
      underlying: 'NFO:NIFTY',
      expiry: '2026-12-01',
      ts: 1,
      spot: 24512.35,
      strikes,
      ceOi: new Float64Array([1, 2]),
      peOi: new Float64Array([3, 4]),
      ceVol: new Float64Array([0, 0]),
      peVol: new Float64Array([0, 0]),
      ceLtp: new Float64Array([10, 20]),
      peLtp: new Float64Array([30, 40]),
      missing: new Uint8Array([0, 0]),
    });
    const back = await db.get('oi_snapshots', ['NFO:NIFTY', '2026-12-01', 1]);
    expect(back?.strikes).toBeInstanceOf(Float64Array);
    expect([...(back?.strikes ?? [])]).toEqual([24400, 24500]);

    await db.add('alert_log', {
      ruleId: 'r1',
      firedAt: 1,
      windowKey: 'w1',
      observedValue: 1,
      message: 'm',
    });
    await expect(
      db.add('alert_log', {
        ruleId: 'r1',
        firedAt: 2,
        windowKey: 'w1',
        observedValue: 2,
        message: 'm',
      }),
    ).rejects.toThrow(); // by_rule_window unique: no duplicate firing
    db.close();
  });

  it('getValidated returns parsed records and flags damaged ones', async () => {
    const db = await openAppDb(captureLogger().logger);
    await db.put('journal', journalRow('a', 1));
    expect(await getValidated(db, 'journal', 'a', JournalRecordV1)).toEqual(journalRow('a', 1));
    expect(await getValidated(db, 'journal', 'missing', JournalRecordV1)).toBeUndefined();
    await db.put('journal', { ...journalRow('b', 2), qty: -5 }); // type-valid, schema-invalid
    const error: unknown = await getValidated(db, 'journal', 'b', JournalRecordV1).catch(
      (e: unknown) => e,
    );
    expect(isAppError(error, 'DB_INVALID_RECORD')).toBe(true);
    db.close();
  });
});

describe('openVersionedDb - upgrade path', () => {
  async function seedV1(): Promise<void> {
    const v1 = await openVersionedDb<AppDbV1>({
      name: APP_DB_NAME,
      migrations: [migrateV0toV1],
      logger: captureLogger().logger,
    });
    await v1.put('journal', journalRow('j1', 100));
    await v1.put('journal', journalRow('j2', 200));
    await v1.put('meta', { key: 'instruments.activeDate', value: '2026-11-27' });
    await v1.put('oi_snapshots', {
      v: 1,
      underlying: 'NFO:NIFTY',
      expiry: '2026-12-01',
      ts: 5,
      spot: 1,
      strikes: new Float64Array(0),
      ceOi: new Float64Array(0),
      peOi: new Float64Array(0),
      ceVol: new Float64Array(0),
      peVol: new Float64Array(0),
      ceLtp: new Float64Array(0),
      peLtp: new Float64Array(0),
      missing: new Uint8Array(0),
    });
    v1.close();
  }

  it('v1 -> v2 runs only the new migration, transforms user data record by record, keeps everything else', async () => {
    await seedV1();
    const log = captureLogger();
    const db = await openVersionedDb<AppDbV1>({
      name: APP_DB_NAME,
      migrations: [...APP_DB_MIGRATIONS, testMigrateV1toV2],
      logger: log.logger,
    });
    expect(db.version).toBe(2);
    const journal = (await db.getAll('journal')) as unknown as Record<string, unknown>[];
    expect(journal).toHaveLength(2);
    expect(journal.every((r) => r['v'] === 2 && Array.isArray(r['tags']))).toBe(true);
    expect(journal.map((r) => r['notes'])).toEqual(['paper trade', 'paper trade']);
    expect(await db.get('meta', 'instruments.activeDate')).toEqual({
      key: 'instruments.activeDate',
      value: '2026-11-27',
    });
    expect(await db.count('oi_snapshots')).toBe(0); // cache cleared by design
    const tx = db.transaction('journal');
    expect([...tx.store.indexNames].sort()).toEqual(['by_createdAt', 'by_underlying']);
    await tx.done;
    // Only the v2 migration ran on this open.
    const migrated = log.records.filter((r) => r.message === 'idb: migrating');
    expect(migrated.map((r) => (r.data as { to: number }).to)).toEqual([2]);
    db.close();
  });

  it('a fresh install at v2 runs v1 then v2 in order', async () => {
    const log = captureLogger();
    const db = await openVersionedDb<AppDbV1>({
      name: APP_DB_NAME,
      migrations: [migrateV0toV1, testMigrateV1toV2],
      logger: log.logger,
    });
    expect(db.version).toBe(2);
    const order = log.records
      .filter((r) => r.message === 'idb: migrating')
      .map((r) => (r.data as { to: number }).to);
    expect(order).toEqual([1, 2]);
    db.close();
  });

  it('a failing migration aborts the upgrade: database stays at v1 with its data unchanged', async () => {
    await seedV1();
    const error: unknown = await openVersionedDb<AppDbV1>({
      name: APP_DB_NAME,
      migrations: [migrateV0toV1, failingMigration],
      logger: captureLogger().logger,
    }).catch((e: unknown) => e);
    expect(isAppError(error, 'DB_MIGRATION_FAILED')).toBe(true);

    const db = await openAppDb(captureLogger().logger);
    expect(db.version).toBe(1);
    const rows = await db.getAll('journal');
    expect(rows.map((r) => r.v)).toEqual([1, 1]); // the half-done update was rolled back
    db.close();
  });

  it('refuses to open a database created by a newer version (no downgrade)', async () => {
    const v2 = await openVersionedDb({
      name: APP_DB_NAME,
      migrations: [migrateV0toV1, testMigrateV1toV2],
      logger: captureLogger().logger,
    });
    v2.close();
    const error: unknown = await openAppDb(captureLogger().logger).catch((e: unknown) => e);
    expect(isAppError(error, 'DB_VERSION_NEWER')).toBe(true);
  });

  it('an older open connection closes itself so another context can upgrade (blocking)', async () => {
    let closedForUpgrade = false;
    const old = await openVersionedDb<AppDbV1>({
      name: APP_DB_NAME,
      migrations: [migrateV0toV1],
      logger: captureLogger().logger,
      onClosedForUpgrade: () => {
        closedForUpgrade = true;
      },
    });
    const upgraded = await openVersionedDb({
      name: APP_DB_NAME,
      migrations: [migrateV0toV1, testMigrateV1toV2],
      logger: captureLogger().logger,
    });
    expect(upgraded.version).toBe(2);
    expect(closedForUpgrade).toBe(true);
    await expect(old.get('meta', 'x')).rejects.toThrow(); // closed connection
    upgraded.close();
  });

  it('rejects non-contiguous migration lists', () => {
    expect(() => targetVersion([])).toThrow(/At least one/);
    expect(() => targetVersion([testMigrateV1toV2])).toThrow(/contiguous/);
    expect(() => targetVersion([migrateV0toV1, migrateV0toV1])).toThrow(/contiguous/);
    expect(targetVersion(APP_DB_MIGRATIONS)).toBe(1);
  });
});
