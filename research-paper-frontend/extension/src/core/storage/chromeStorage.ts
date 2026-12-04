// Typed chrome.storage wrapper (CLAUDE.md F1/F4, DATA_DESIGN 4).
//
// Every key is declared once with its area and zod schema; reads and writes are
// validated. Only 'local' and 'session' exist as areas - chrome.storage.sync is not
// representable here (DATA_DESIGN 4.3).
//
// Spring analogy: a StorageKey is like a typed @ConfigurationProperties binding, and
// TypedStorage is a tiny repository that refuses to save or load an invalid object.
import { AppError, type Logger } from '@ocl/shared';
import type { z } from 'zod';

export type StorageAreaName = 'local' | 'session';

/** The slice of chrome.storage.StorageArea we use. */
export interface StorageAreaLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export interface StorageKey<T> {
  readonly area: StorageAreaName;
  readonly key: string;
  readonly schema: z.ZodType<T>;
}

export function defineStorageKey<S extends z.ZodType>(
  area: StorageAreaName,
  key: string,
  schema: S,
): StorageKey<z.output<S>> {
  // Runtime guard too: 'sync' (or anything else) can never be declared (DATA_DESIGN 4.3),
  // even through a cast or from plain JS.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- deliberate runtime check
  if (area !== 'local' && area !== 'session')
    throw new Error(`Invalid storage area: ${String(area)}`);
  if (!/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*$/.test(key)) {
    throw new Error(`Invalid storage key name: ${key}`);
  }
  return Object.freeze({ area, key, schema: schema as z.ZodType<z.output<S>> });
}

export interface StorageEntry<T> {
  key: StorageKey<T>;
  value: T;
}

/** Pairs a key with a value of its type (for setMany). */
export function entry<T>(key: StorageKey<T>, value: T): StorageEntry<T> {
  return { key, value };
}

export interface TypedStorage {
  /** Value, or undefined if absent. A stored value that fails its schema -> STORAGE_INVALID_VALUE. */
  get<T>(key: StorageKey<T>): Promise<T | undefined>;
  set<T>(key: StorageKey<T>, value: T): Promise<void>;
  /** Writes several keys of ONE area in a single chrome.storage set() call. */
  setMany(entries: readonly StorageEntry<unknown>[]): Promise<void>;
  remove(...keys: StorageKey<unknown>[]): Promise<void>;
}

export interface StorageAreas {
  local: StorageAreaLike;
  session: StorageAreaLike;
}

/** chrome.storage.local / .session (only call inside the extension). */
export function chromeStorageAreas(): StorageAreas {
  return { local: chrome.storage.local, session: chrome.storage.session };
}

export function createTypedStorage(areas: StorageAreas, logger: Logger): TypedStorage {
  const call = async <T>(op: string, key: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      logger.error('storage: operation failed', { op, key, error });
      throw new AppError('STORAGE_FAILED', { safeDetails: { op, key }, cause: error });
    }
  };

  const validated = <T>(key: StorageKey<T>, value: T): T => {
    const parsed = key.schema.safeParse(value);
    if (!parsed.success) {
      // Never log the value: it may be a vault blob or a token.
      throw new AppError('STORAGE_INVALID_VALUE', { safeDetails: { key: key.key, op: 'write' } });
    }
    return parsed.data;
  };

  return {
    async get<T>(key: StorageKey<T>): Promise<T | undefined> {
      const items = await call('get', key.key, () => areas[key.area].get(key.key));
      if (!Object.hasOwn(items, key.key)) return undefined;
      const raw = items[key.key];
      if (raw === undefined) return undefined;
      const parsed = key.schema.safeParse(raw);
      if (!parsed.success) {
        logger.warn('storage: stored value fails its schema', { key: key.key });
        throw new AppError('STORAGE_INVALID_VALUE', { safeDetails: { key: key.key, op: 'read' } });
      }
      return parsed.data;
    },

    async set<T>(key: StorageKey<T>, value: T): Promise<void> {
      const clean = validated(key, value);
      await call('set', key.key, () => areas[key.area].set({ [key.key]: clean }));
    },

    async setMany(entries: readonly StorageEntry<unknown>[]): Promise<void> {
      const first = entries[0];
      if (first === undefined) return;
      const area = first.key.area;
      const items: Record<string, unknown> = {};
      for (const e of entries) {
        if (e.key.area !== area) throw new Error('setMany: all keys must be in one area');
        items[e.key.key] = validated(e.key, e.value);
      }
      await call('set', Object.keys(items).join(','), () => areas[area].set(items));
    },

    async remove(...keys: StorageKey<unknown>[]): Promise<void> {
      for (const area of ['local', 'session'] as const) {
        const names = keys.filter((k) => k.area === area).map((k) => k.key);
        if (names.length > 0)
          await call('remove', names.join(','), () => areas[area].remove(names));
      }
    },
  };
}
