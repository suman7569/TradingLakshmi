// Step 4.5: vault hardening through the service-worker handlers (real vault, login, connection,
// local MOCK Kite): configurable idle auto-lock + background auto-lock, browser restart = locked,
// attempt limit on unlock and on change-passphrase, ATOMIC change-passphrase (injected failures),
// lock / wipe-all, and the security scan: after a whole session of use, chrome.storage.local and
// every IndexedDB store contain no secret substring in any common encoding.
import 'fake-indexeddb/auto';
import { isAppError } from '@ocl/shared';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { APP_DB_NAME, openAppDb } from '../../src/core/idb/appDb';
import { createKiteClient } from '../../src/core/kite/kiteClient';
import { createKiteConnectionService, NO_LIVE_DATA_YET } from '../../src/core/kite/kiteConnection';
import { createKiteLoginService, KITE_SESSION_KEY } from '../../src/core/kite/kiteLogin';
import { createKiteSetupHandlers } from '../../src/core/kite/kiteSetupHandlers';
import { createTypedStorage } from '../../src/core/storage/chromeStorage';
import { VAULT_KEYS } from '../../src/core/vault/schemas';
import { createVaultService } from '../../src/core/vault/vault';
import { fakeStorageAreas } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';
import { scanForSecrets } from '../fakes/secretScan';
import { testVaultConfig } from '../fakes/vaultConfig.fake';
import { MOCK_ACCESS_TOKEN, type MockKite, startMockKite } from './mockKiteServer';
import { testHttp } from './restConfig.fake';

const API_KEY = 'kitetestkey1234';
// No 8-char piece in common with the api key (which storage.session holds by design) - otherwise
// the window scan reports a shared fixture fragment ('kitetest') instead of a real leak.
const API_SECRET = ['zq7', 'sec', 'ret', 'val', 'ue98', '76'].join('');
const GEMINI_KEY = ['gemini', 'test', 'key', 'abcdef', '42'].join('');
const PASS = 'four unrelated words here';
const PASS2 = 'a completely different phrase 2';
// No dictionary words: the window scan would otherwise match log text such as 'wrong passphrase'.
const WRONG = 'Wr0ng-Gu3ss-7f2kq-zz';
const REDIRECT = 'https://meifdjhfogjajeieamkoadpeigcaglpp.chromiumapp.org/';
const CTX = { sender: 'SIDE_PANEL' as const, id: 'x' };
const MIN = 60_000;

let kite: MockKite;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  kite = await startMockKite(API_KEY, API_SECRET);
});
afterEach(async () => {
  await kite.close();
});

async function setup() {
  const clock = { now: Date.parse('2026-11-29T05:00:00Z') };
  const areas = fakeStorageAreas();
  const log = captureLogger();
  const storage = createTypedStorage(areas, log.logger);
  const makeVault = () =>
    createVaultService({
      storage,
      config: testVaultConfig(),
      logger: log.logger,
      clock: () => clock.now,
    });
  const vault = makeVault();
  const client = createKiteClient({ http: testHttp(kite.baseUrl, log.logger) });
  const connection = createKiteConnectionService({
    vault,
    storage,
    client,
    config: { expiresAtLocal: '06:00', timeZone: 'Asia/Kolkata', loginStateTtlSeconds: 600 },
    logger: log.logger,
    liveData: NO_LIVE_DATA_YET,
    indicator: { show: () => Promise.resolve() },
    alarm: { schedule: () => Promise.resolve(), clear: () => Promise.resolve() },
    clock: () => clock.now,
  });
  const login = createKiteLoginService({
    vault,
    storage,
    client,
    config: {
      loginUrl: 'https://kite.zerodha.com/connect/login',
      stateTtlSeconds: 600,
      redirectUrl: REDIRECT,
    },
    logger: log.logger,
    clock: () => clock.now,
  });
  const h = createKiteSetupHandlers({ vault, login, connection, logger: log.logger });
  await h['kite.saveCredentials'](
    { apiKey: API_KEY, apiSecret: API_SECRET, passphrase: PASS },
    CTX,
  );
  const connect = async () => {
    const { loginUrl } = await h['kite.login.prepare']({}, CTX);
    const state =
      new URLSearchParams(new URL(loginUrl).searchParams.get('redirect_params') ?? '').get(
        'state',
      ) ?? '';
    const q = new URLSearchParams({
      status: 'success',
      request_token: kite.issueRequestToken(),
      state,
    });
    return h['kite.login.complete']({ finalUrl: `${REDIRECT}?${q.toString()}` }, CTX);
  };
  return { clock, areas, log, storage, vault, makeVault, connection, h, connect };
}

const fail = async (p: unknown): Promise<unknown> => {
  try {
    await p;
  } catch (e: unknown) {
    return e;
  }
  throw new Error('expected a rejection');
};

describe('auto-lock (configurable idle)', () => {
  it('default 60 min; the user picks 5 min -> applies to the open session at once', async () => {
    const env = await setup();
    let s = await env.h['vault.status']({}, CTX);
    expect(s).toMatchObject({
      unlocked: true,
      idleMinutes: 60,
      autoLockAt: env.clock.now + 60 * MIN,
    });
    expect(s.idleChoicesMinutes).toEqual([5, 15, 30, 60, 120, 240]);
    await env.h['vault.setAutoLock']({ idleMinutes: 5 }, CTX);
    s = await env.h['vault.status']({}, CTX);
    expect(s).toMatchObject({ idleMinutes: 5, autoLockAt: env.clock.now + 5 * MIN });
  });

  it('a value outside the choices is refused', async () => {
    const env = await setup();
    expect(
      isAppError(
        await fail(env.h['vault.setAutoLock']({ idleMinutes: 7 }, CTX)),
        'INVALID_MESSAGE',
      ),
    ).toBe(true);
  });

  it('background auto-lock (alarm path): nothing before the deadline, locks after it; Kite follows', async () => {
    const env = await setup();
    await env.h['vault.setAutoLock']({ idleMinutes: 15 }, CTX);
    env.clock.now += 14 * MIN;
    expect(await env.vault.autoLock()).toBe(false);
    env.clock.now += 2 * MIN;
    expect(await env.vault.autoLock()).toBe(true); // what the 1-minute alarm calls
    expect((await env.h['vault.status']({}, CTX)).unlocked).toBe(false);
    expect((await env.connection.status()).state).toBe('LOCKED');
    expect(env.areas.session.data.has('vault.unlocked')).toBe(false); // key gone from memory
  });

  it('use pushes the idle deadline; the setting survives a worker restart and applies to new unlocks', async () => {
    const env = await setup();
    await env.h['vault.setAutoLock']({ idleMinutes: 30 }, CTX);
    env.clock.now += 20 * MIN;
    await env.vault.getSecret('kite'); // a vault use
    env.clock.now += 20 * MIN;
    expect(await env.vault.autoLock()).toBe(false); // 20 min since last use < 30
    await env.vault.lock();
    const restarted = env.makeVault(); // new service worker instance, same storage
    await restarted.unlock(PASS);
    expect(await restarted.status()).toMatchObject({
      idleMinutes: 30,
      autoLockAt: env.clock.now + 30 * MIN,
    });
  });

  it('never past the absolute limit (12 h) even with a long idle choice', async () => {
    const env = await setup();
    await env.h['vault.setAutoLock']({ idleMinutes: 240 }, CTX);
    for (let i = 0; i < 5; i++) {
      env.clock.now += 2 * 60 * MIN; // used every 2 h: idle never runs out
      await env.vault.getSecret('kite');
    }
    expect(await env.vault.autoLock()).toBe(false); // 10 h
    env.clock.now += 2 * 60 * MIN;
    expect(await env.vault.autoLock()).toBe(true); // 12 h after unlock: absolute limit
  });

  it('browser restart (storage.session cleared) = locked; keys and settings stay encrypted', async () => {
    const env = await setup();
    await env.h['vault.setAutoLock']({ idleMinutes: 15 }, CTX);
    await env.connect();
    env.areas.session.data.clear(); // what Chrome does on restart
    const fresh = env.makeVault();
    expect(await fresh.status()).toMatchObject({ exists: true, unlocked: false, idleMinutes: 15 });
    expect(isAppError(await fail(fresh.getSecret('kite')), 'VAULT_LOCKED')).toBe(true);
    expect((await env.connection.status()).state).toBe('LOCKED');
  });
});

describe('unlock attempt limit', () => {
  it('5 free wrong attempts, then a wait (also enforced on change-passphrase); status shows it', async () => {
    const env = await setup();
    await env.h['vault.lock']({}, CTX);
    for (let i = 1; i <= 4; i++) {
      const e = await fail(env.h['vault.unlock']({ passphrase: WRONG }, CTX));
      expect(isAppError(e, 'VAULT_WRONG_PASSPHRASE')).toBe(true);
    }
    const fifth = await fail(env.h['vault.unlock']({ passphrase: WRONG }, CTX));
    expect(isAppError(fifth, 'VAULT_WRONG_PASSPHRASE')).toBe(true);
    const waitUntil = env.clock.now + 30_000;
    expect((fifth as { safeDetails: Record<string, unknown> }).safeDetails).toMatchObject({
      failures: 5,
      waitUntil,
    });
    expect(await env.h['vault.status']({}, CTX)).toMatchObject({ failures: 5, waitUntil });
    // even the RIGHT passphrase is refused during the wait - no guessing through another path
    expect(
      isAppError(await fail(env.h['vault.unlock']({ passphrase: PASS }, CTX)), 'VAULT_WAIT'),
    ).toBe(true);
    expect(
      isAppError(
        await fail(
          env.h['vault.changePassphrase']({ currentPassphrase: PASS, newPassphrase: PASS2 }, CTX),
        ),
        'VAULT_WAIT',
      ),
    ).toBe(true);
    env.clock.now += 30_001;
    await env.h['vault.unlock']({ passphrase: PASS }, CTX);
    expect(await env.h['vault.status']({}, CTX)).toMatchObject({
      unlocked: true,
      failures: 0,
      waitUntil: null,
    });
  });

  it('a wrong CURRENT passphrase on change counts as a failed attempt', async () => {
    const env = await setup();
    expect(
      isAppError(
        await fail(
          env.h['vault.changePassphrase']({ currentPassphrase: WRONG, newPassphrase: PASS2 }, CTX),
        ),
        'VAULT_WRONG_PASSPHRASE',
      ),
    ).toBe(true);
    expect((await env.h['vault.status']({}, CTX)).failures).toBe(1);
  });
});

describe('change passphrase (re-encrypt all entries atomically)', () => {
  it('success: every entry re-encrypted (new salt, new IVs), session continues, old passphrase dead', async () => {
    const env = await setup();
    await env.vault.putSecret('gemini', { apiKey: GEMINI_KEY });
    const before = env.areas.local.dump();
    const oldMeta = await env.storage.get(VAULT_KEYS.meta);
    const oldKite = await env.storage.get(VAULT_KEYS.slots.kite);
    await env.h['vault.changePassphrase']({ currentPassphrase: PASS, newPassphrase: PASS2 }, CTX);
    const meta = await env.storage.get(VAULT_KEYS.meta);
    const kiteBlob = await env.storage.get(VAULT_KEYS.slots.kite);
    const geminiBlob = await env.storage.get(VAULT_KEYS.slots.gemini);
    expect(meta?.kdf.salt).not.toBe(oldMeta?.kdf.salt);
    expect(kiteBlob?.iv).not.toBe(oldKite?.iv);
    expect(kiteBlob?.kdf).toEqual(meta?.kdf);
    expect(geminiBlob?.kdf).toEqual(meta?.kdf);
    expect(env.areas.local.dump()).not.toBe(before);
    expect(await env.vault.getSecret('kite')).toEqual({ apiKey: API_KEY, apiSecret: API_SECRET }); // no re-unlock
    await env.vault.lock();
    expect(isAppError(await fail(env.vault.unlock(PASS)), 'VAULT_WRONG_PASSPHRASE')).toBe(true);
    await env.vault.unlock(PASS2);
    expect(await env.vault.getSecret('gemini')).toEqual({ apiKey: GEMINI_KEY });
  });

  it('ATOMIC: the storage write fails -> nothing changed, old passphrase still opens everything', async () => {
    const env = await setup();
    await env.vault.putSecret('gemini', { apiKey: GEMINI_KEY });
    const before = env.areas.local.dump();
    const writesBefore = env.areas.local.setCalls;
    env.areas.local.failNext = new Error('QUOTA_BYTES quota exceeded'); // the one set() of rekey
    expect(
      isAppError(
        await fail(
          env.h['vault.changePassphrase']({ currentPassphrase: PASS, newPassphrase: PASS2 }, CTX),
        ),
        'STORAGE_FAILED',
      ),
    ).toBe(true);
    expect(env.areas.local.dump()).toBe(before); // byte-identical
    expect(env.areas.local.setCalls).toBe(writesBefore); // the failing call wrote nothing
    await env.vault.lock();
    expect(isAppError(await fail(env.vault.unlock(PASS2)), 'VAULT_WRONG_PASSPHRASE')).toBe(true);
    await env.vault.unlock(PASS);
    expect(await env.vault.getSecret('gemini')).toEqual({ apiKey: GEMINI_KEY });
  });

  it('ATOMIC: an entry that cannot be decrypted stops the change BEFORE any write', async () => {
    const env = await setup();
    await env.vault.putSecret('gemini', { apiKey: GEMINI_KEY });
    const blob = await env.storage.get(VAULT_KEYS.slots.gemini);
    if (blob === undefined) throw new Error('no blob');
    const flipped = blob.ct.slice(0, -2) + (blob.ct.endsWith('AA') ? 'AB' : 'AA');
    await env.storage.set(VAULT_KEYS.slots.gemini, { ...blob, ct: flipped });
    const before = env.areas.local.dump();
    expect(
      isAppError(
        await fail(
          env.h['vault.changePassphrase']({ currentPassphrase: PASS, newPassphrase: PASS2 }, CTX),
        ),
        'VAULT_CORRUPT',
      ),
    ).toBe(true);
    expect(env.areas.local.dump()).toBe(before);
    await env.vault.lock();
    await env.vault.unlock(PASS); // old passphrase still valid
    expect(await env.vault.getSecret('kite')).toEqual({ apiKey: API_KEY, apiSecret: API_SECRET });
  });

  it('a too-short new passphrase is refused, nothing changes', async () => {
    const env = await setup();
    const before = env.areas.local.dump();
    expect(
      isAppError(
        await fail(
          env.h['vault.changePassphrase']({ currentPassphrase: PASS, newPassphrase: 'short' }, CTX),
        ),
        'VAULT_WEAK_PASSPHRASE',
      ),
    ).toBe(true);
    expect(env.areas.local.dump()).toBe(before);
  });
});

describe('lock and wipe-all', () => {
  it('lock now: key leaves storage.session; a live Kite session stays (KITE 2.3)', async () => {
    const env = await setup();
    await env.connect();
    await env.h['vault.lock']({}, CTX);
    expect(env.areas.session.data.has('vault.unlocked')).toBe(false);
    expect(await env.connection.status()).toMatchObject({
      state: 'CONNECTED',
      vaultUnlocked: false,
    });
  });

  it('wipe-all while LOCKED (forgot passphrase): every vault key + settings + attempts gone', async () => {
    const env = await setup();
    await env.h['vault.setAutoLock']({ idleMinutes: 15 }, CTX);
    await env.h['vault.lock']({}, CTX);
    await fail(env.h['vault.unlock']({ passphrase: WRONG }, CTX));
    const r = await env.h['vault.reset']({ confirm: 'RESET' }, CTX);
    expect(r.remote).toBe('NOT_NEEDED');
    expect([...env.areas.local.data.keys()].filter((k) => k.startsWith('vault.'))).toEqual([]);
    expect(
      [...env.areas.session.data.keys()].filter(
        (k) => k.startsWith('vault.') || k === 'kite.session',
      ),
    ).toEqual([]);
    expect((await env.connection.status()).state).toBe('NOT_CONFIGURED');
    // set-up works again from scratch
    await env.h['kite.saveCredentials'](
      { apiKey: API_KEY, apiSecret: API_SECRET, passphrase: PASS2 },
      CTX,
    );
    expect((await env.connection.status()).state).toBe('DISCONNECTED');
  });

  it('wipe-all while CONNECTED: Kite token invalidated once (DELETE), session gone', async () => {
    const env = await setup();
    await env.connect();
    const r = await env.h['vault.reset']({ confirm: 'RESET' }, CTX);
    expect(r.remote).toBe('INVALIDATED');
    expect(kite.seen.filter((q) => q.method === 'DELETE')).toHaveLength(1);
    expect(await env.storage.get(KITE_SESSION_KEY)).toBeUndefined();
    expect((await env.connection.status()).state).toBe('NOT_CONFIGURED');
  });
});

describe('SECURITY: no plaintext secret in chrome.storage.local or IndexedDB after a whole session', () => {
  it('scan of every local key and every IndexedDB store finds no secret, in any encoding or 8-char piece', async () => {
    const env = await setup();
    // A realistic session: AI key added, Kite connected, connection checked, auto-lock changed,
    // passphrase changed, locked, a wrong attempt, unlocked, disconnected, reconnected.
    await env.vault.putSecret('gemini', { apiKey: GEMINI_KEY });
    await env.connect();
    await env.h['kite.checkConnection']({}, CTX);
    await env.h['vault.setAutoLock']({ idleMinutes: 30 }, CTX);
    await env.h['vault.changePassphrase']({ currentPassphrase: PASS, newPassphrase: PASS2 }, CTX);
    await env.h['vault.lock']({}, CTX);
    await fail(env.h['vault.unlock']({ passphrase: WRONG }, CTX));
    await env.h['vault.unlock']({ passphrase: PASS2 }, CTX);
    await env.h['kite.disconnect']({}, CTX);
    await env.connect();

    // IndexedDB: the real schema (DATA_DESIGN 3) with the kinds of records the product keeps.
    const db = await openAppDb(env.log.logger);
    await db.put('meta', {
      key: 'instruments.lastLoad',
      value: { tradingDate: '2026-11-29', rows: 1 },
    });
    await db
      .add('ai_history', {
        v: 1,
        createdAt: env.clock.now,
        template: 'explain',
        question: 'What is PCR?',
        answer: 'An educational answer.',
        dataAsOf: env.clock.now,
      } as never)
      .catch(() => undefined);
    db.close();

    // Dump EVERYTHING: storage.local (all keys) and every store of every IndexedDB database.
    const idbDump: Record<string, string> = {};
    const dbs = await indexedDB.databases();
    expect(dbs.map((d) => d.name)).toContain(APP_DB_NAME);
    for (const info of dbs) {
      const name = info.name ?? '';
      const raw = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => {
          resolve(req.result);
        };
        req.onerror = () => {
          reject(req.error ?? new Error('open failed'));
        };
      });
      for (const store of Array.from(raw.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((resolve, reject) => {
          const req = raw.transaction(store).objectStore(store).getAll();
          req.onsuccess = () => {
            resolve(req.result as unknown[]);
          };
          req.onerror = () => {
            reject(req.error ?? new Error('read failed'));
          };
        });
        idbDump[`idb:${name}/${store}`] = JSON.stringify(rows);
      }
      raw.close();
    }
    const dumps = { 'storage.local': env.areas.local.dump(), ...idbDump };
    const secrets = {
      apiSecret: API_SECRET,
      apiKey: API_KEY,
      geminiKey: GEMINI_KEY,
      passphrase: PASS,
      newPassphrase: PASS2,
      wrongAttempt: WRONG,
      accessToken: MOCK_ACCESS_TOKEN,
    };
    expect(scanForSecrets(dumps, secrets)).toEqual([]);

    // storage.session (memory only) may hold the access token + api key by design (ADR-019/040),
    // but never the secret, the AI key or a passphrase.
    expect(
      scanForSecrets(
        { 'storage.session': env.areas.session.dump() },
        {
          apiSecret: API_SECRET,
          geminiKey: GEMINI_KEY,
          passphrase: PASS,
          newPassphrase: PASS2,
          wrongAttempt: WRONG,
        },
      ),
    ).toEqual([]);
    // and the logs hold none of them either
    expect(scanForSecrets({ logs: env.log.text() }, secrets)).toEqual([]);

    // Sanity: the scan saw real, encrypted data (it is not scanning empty dumps).
    expect(dumps['storage.local']).toContain('vault.kite');
    expect(dumps['storage.local']).toContain('vault.gemini');
    expect(Object.keys(idbDump).length).toBeGreaterThanOrEqual(6);
  });

  it('the scanner itself catches plain, encoded and partial leaks (control)', () => {
    const s = { apiSecret: API_SECRET };
    expect(scanForSecrets({ a: `x${API_SECRET}y` }, s)[0]?.form).toBe('plain');
    expect(scanForSecrets({ a: btoa(API_SECRET) }, s)[0]?.form).toBe('encoded');
    expect(scanForSecrets({ a: `..${API_SECRET.slice(3, 12)}..` }, s)[0]?.form).toBe(
      '8-char window',
    );
    expect(scanForSecrets({ a: 'nothing to see' }, s)).toEqual([]);
  });
});
