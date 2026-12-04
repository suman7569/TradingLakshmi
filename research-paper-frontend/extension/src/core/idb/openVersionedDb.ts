// IndexedDB with versioned migrations (CLAUDE.md F4, DATA_DESIGN 3.3, ADR-014 `idb`).
//
// Spring analogy: this is Flyway for the browser database. Each Migration moves the
// schema from version N-1 to N; on open, every migration above the stored version runs
// in order inside ONE version-change transaction. If any migration throws, the
// transaction is aborted and the database stays exactly at its old version and data.
import { AppError, type Logger } from '@ocl/shared';
import {
  type DBSchema,
  deleteDB,
  type IDBPDatabase,
  type IDBPTransaction,
  openDB,
  type StoreNames,
} from 'idb';

/** Untyped handles for migrations: each one sees the schema as it was at its own version. */
export type MigrationDb = IDBPDatabase;
export type MigrationTx = IDBPTransaction<unknown, ArrayLike<string>, 'versionchange'>;

export interface Migration {
  /** Version this migration produces (1, 2, 3, ...). */
  readonly toVersion: number;
  readonly description: string;
  /**
   * Must only await IndexedDB requests of `tx` (any other await lets the transaction
   * auto-commit). Throwing aborts the whole upgrade.
   */
  migrate(db: MigrationDb, tx: MigrationTx): void | Promise<void>;
}

export interface OpenDbOptions {
  name: string;
  migrations: readonly Migration[];
  logger: Logger;
  /** Another context still has an older version open (DATA_DESIGN 3.3 `blocked`). */
  onBlocked?: () => void;
  /** This connection was closed so another context can upgrade (`blocking`). */
  onClosedForUpgrade?: () => void;
}

/** Checks that migrations are exactly 1..N in order; returns N. */
export function targetVersion(migrations: readonly Migration[]): number {
  migrations.forEach((m, i) => {
    if (m.toVersion !== i + 1) {
      throw new Error(
        `Migrations must be contiguous from 1: index ${String(i)} has v${String(m.toVersion)}`,
      );
    }
  });
  if (migrations.length === 0) throw new Error('At least one migration is required');
  return migrations.length;
}

export async function openVersionedDb<S extends DBSchema>(
  options: OpenDbOptions,
): Promise<IDBPDatabase<S>> {
  const { name, migrations, logger } = options;
  const version = targetVersion(migrations);
  let migrationError: unknown = null;

  let db: IDBPDatabase<S>;
  try {
    db = await openDB<S>(name, version, {
      upgrade(database, oldVersion, newVersion, tx) {
        // An aborted upgrade rejects tx.done; the open() rejection below reports it.
        tx.done.catch(() => undefined);
        const untypedDb = database as unknown as MigrationDb;
        const untypedTx = tx as unknown as MigrationTx;
        const pending = migrations.filter(
          (m) => m.toVersion > oldVersion && m.toVersion <= (newVersion ?? version),
        );
        const run = async (): Promise<void> => {
          for (const m of pending) {
            logger.info('idb: migrating', { name, to: m.toVersion, description: m.description });
            await m.migrate(untypedDb, untypedTx);
          }
        };
        run().catch((error: unknown) => {
          migrationError = error;
          try {
            tx.abort();
          } catch {
            // already finished/aborted
          }
        });
      },
      blocked() {
        logger.warn('idb: upgrade blocked by an open older connection', { name });
        options.onBlocked?.();
      },
      blocking() {
        // A newer version wants to upgrade: close so it is not blocked by us.
        logger.info('idb: closing connection for an upgrade elsewhere', { name });
        db.close();
        options.onClosedForUpgrade?.();
      },
    });
  } catch (error: unknown) {
    if (migrationError !== null) {
      logger.error('idb: migration failed, database left unchanged', {
        name,
        error: migrationError,
      });
      throw new AppError('DB_MIGRATION_FAILED', { safeDetails: { name }, cause: migrationError });
    }
    if (error instanceof Error && error.name === 'VersionError') {
      // Never decrement the version: an older extension must not open a newer database.
      throw new AppError('DB_VERSION_NEWER', { safeDetails: { name, version }, cause: error });
    }
    logger.error('idb: open failed', { name, error });
    throw new AppError('DB_FAILED', { safeDetails: { name, op: 'open' }, cause: error });
  }
  return db;
}

/** Reads one record and validates it (F1, T-STO-03). Invalid -> DB_INVALID_RECORD. */
export async function getValidated<S extends DBSchema, T>(
  db: IDBPDatabase<S>,
  store: StoreNames<S>,
  key: IDBValidKey | IDBKeyRange,
  schema: { safeParse(input: unknown): { success: true; data: T } | { success: false } },
): Promise<T | undefined> {
  const raw: unknown = await db.get(store, key as never);
  if (raw === undefined) return undefined;
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError('DB_INVALID_RECORD', { safeDetails: { store: String(store) } });
  }
  return parsed.data;
}

/** Deletes the whole database ("Forget everything", KITE-07). */
export function deleteDatabase(name: string): Promise<void> {
  return deleteDB(name);
}
