// F4 / DATA_DESIGN 4: typed chrome.storage wrapper (session/local).
import { isAppError } from '@ocl/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createTypedStorage, defineStorageKey, entry } from '../../src/core/storage/chromeStorage';
import { fakeStorageAreas } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';

const Prefs = z.strictObject({ v: z.literal(1), theme: z.enum(['light', 'dark']) });
const PREFS = defineStorageKey('local', 'prefs', Prefs);
const SESSION_THING = defineStorageKey(
  'session',
  'test.sessionThing',
  z.strictObject({ v: z.literal(1), n: z.int() }),
);

function setup() {
  const areas = fakeStorageAreas();
  const log = captureLogger();
  return { areas, log, storage: createTypedStorage(areas, log.logger) };
}

describe('typed chrome.storage', () => {
  it('writes to and reads from the declared area only', async () => {
    const { areas, storage } = setup();
    await storage.set(PREFS, { v: 1, theme: 'dark' });
    await storage.set(SESSION_THING, { v: 1, n: 3 });
    expect(areas.local.data.get('prefs')).toEqual({ v: 1, theme: 'dark' });
    expect(areas.session.data.has('prefs')).toBe(false);
    expect(areas.session.data.get('test.sessionThing')).toEqual({ v: 1, n: 3 });
    expect(areas.local.data.has('test.sessionThing')).toBe(false);
    expect(await storage.get(PREFS)).toEqual({ v: 1, theme: 'dark' });
    expect(await storage.get(SESSION_THING)).toEqual({ v: 1, n: 3 });
  });

  it('returns undefined for absent keys', async () => {
    const { storage } = setup();
    expect(await storage.get(PREFS)).toBeUndefined();
  });

  it('refuses to write a value that fails the schema, and stores nothing', async () => {
    const { areas, storage } = setup();
    await expect(storage.set(PREFS, { v: 1, theme: 'pink' } as never)).rejects.toSatisfy(
      (e: unknown) => isAppError(e, 'STORAGE_INVALID_VALUE'),
    );
    await expect(storage.set(PREFS, { v: 1, theme: 'dark', x: 1 } as never)).rejects.toSatisfy(
      (e: unknown) => isAppError(e, 'STORAGE_INVALID_VALUE'),
    );
    expect(areas.local.data.size).toBe(0);
  });

  it('a stored value with the wrong shape raises STORAGE_INVALID_VALUE (never silently dropped)', async () => {
    const { areas, storage, log } = setup();
    areas.local.data.set('prefs', { v: 0, theme: 'dark', token: 'leak-me' });
    await expect(storage.get(PREFS)).rejects.toSatisfy((e: unknown) =>
      isAppError(e, 'STORAGE_INVALID_VALUE'),
    );
    expect(areas.local.data.has('prefs')).toBe(true); // kept for migration/diagnosis
    expect(log.text()).not.toContain('leak-me');
  });

  it('setMany writes several keys of one area in a single set() call', async () => {
    const { areas, storage } = setup();
    const OTHER = defineStorageKey('local', 'other', z.strictObject({ v: z.literal(1) }));
    await storage.setMany([entry(PREFS, { v: 1, theme: 'light' }), entry(OTHER, { v: 1 })]);
    expect(areas.local.setCalls).toBe(1);
    expect(areas.local.data.size).toBe(2);
  });

  it('setMany is all-or-nothing on validation and refuses mixed areas', async () => {
    const { areas, storage } = setup();
    await expect(
      storage.setMany([entry(PREFS, { v: 1, theme: 'light' }), entry(PREFS, { v: 2 } as never)]),
    ).rejects.toSatisfy((e: unknown) => isAppError(e, 'STORAGE_INVALID_VALUE'));
    expect(areas.local.data.size).toBe(0);
    await expect(
      storage.setMany([
        entry(PREFS, { v: 1, theme: 'light' }),
        entry(SESSION_THING, { v: 1, n: 1 }),
      ]),
    ).rejects.toThrow(/one area/);
  });

  it('remove() deletes keys from their own areas', async () => {
    const { areas, storage } = setup();
    await storage.set(PREFS, { v: 1, theme: 'dark' });
    await storage.set(SESSION_THING, { v: 1, n: 1 });
    await storage.remove(PREFS, SESSION_THING);
    expect(areas.local.data.size).toBe(0);
    expect(areas.session.data.size).toBe(0);
  });

  it('wraps browser errors (e.g. quota) in STORAGE_FAILED', async () => {
    const { areas, storage } = setup();
    areas.local.failNext = new Error('QUOTA_BYTES quota exceeded');
    const error: unknown = await storage
      .set(PREFS, { v: 1, theme: 'dark' })
      .catch((e: unknown) => e);
    expect(isAppError(error, 'STORAGE_FAILED')).toBe(true);
  });

  it('only local and session areas can be declared (no chrome.storage.sync); key names are validated', () => {
    expect(() => defineStorageKey('sync' as never, 'x', Prefs)).toThrow(/Invalid storage area/);
    expect(() => defineStorageKey('managed' as never, 'x', Prefs)).toThrow(/Invalid storage area/);
    expect(() => defineStorageKey('local', 'Bad Key', Prefs)).toThrow(/Invalid storage key/);
  });
});
