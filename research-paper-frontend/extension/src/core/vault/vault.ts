// Vault (KITE-02, KITE-07; KITE_INTEGRATION_DESIGN 2; ADR-001/002/028).
//
// Holds the user's Kite api_key/api_secret and Gemini key encrypted in storage.local.
// The passphrase is never stored. On unlock the derived AES key is kept (as raw bytes)
// only in storage.session (memory-only, cleared on browser restart), so a restarted
// service worker can continue without asking again; code always re-imports it as a
// non-extractable CryptoKey. Decrypted secrets are returned to the caller, never cached.
//
// Storage layout:
//   local   vault.meta      {v, kdf:{alg, iterations, salt}, check:{iv,ct}, createdAt}
//   local   vault.kite      {v, kdf, iv, ct}   plaintext {apiKey, apiSecret}
//   local   vault.gemini    {v, kdf, iv, ct}   plaintext {apiKey}
//   local   vault.attempts  {v, failures, lastFailureAt, waitUntil}
//   local   vault.settings  {v, idleMinutes}            (Step 4.5, user's auto-lock choice)
//   session vault.unlocked  {v, keyB64, unlockedAt, autoLockAt}
//
// Spring analogy: a small @Service with a Jasypt-style encryptor whose key comes from the
// user's passphrase, plus a session-scoped bean holding the derived key until lock.
import { AppError, type Logger } from '@ocl/shared';
import { entry, type StorageEntry, type TypedStorage } from '../storage/chromeStorage';
import type { VaultConfig } from './config';
import {
  deriveKey,
  exportRawKey,
  fromB64Url,
  importRawKey,
  open,
  randomBytes,
  seal,
  toB64Url,
} from './crypto';
import {
  aadFor,
  KDF_ALG,
  type KdfParams,
  SLOT_SCHEMAS,
  type SlotValue,
  VAULT_KEYS,
  VAULT_SLOTS,
  type VaultBlob,
  type VaultMeta,
  type VaultSlot,
  type VaultUnlocked,
} from './schemas';

const CHECK_PLAINTEXT = 'ocl-vault-check-v1';

export interface VaultDeps {
  storage: TypedStorage;
  config: VaultConfig;
  logger: Logger;
  clock?: () => number;
  crypto?: Crypto;
}

export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
  /** Epoch ms when the vault locks itself (only when unlocked). */
  autoLockAt?: number;
  /** Epoch ms until which unlock attempts are refused (only while waiting). */
  waitUntil?: number;
  /** Step 4.5: the idle auto-lock in effect (user setting or config default). */
  idleMinutes: number;
  /** Wrong passphrases since the last success (0 when none). */
  failures: number;
  idleChoicesMinutes: readonly number[];
}

export interface Vault {
  status(): Promise<VaultStatus>;
  /** Creates an empty vault and leaves it unlocked. */
  createVault(passphrase: string): Promise<void>;
  unlock(passphrase: string): Promise<void>;
  lock(): Promise<void>;
  /** Locks if the idle or absolute limit passed. Returns true if it locked now. */
  autoLock(): Promise<boolean>;
  changePassphrase(current: string, next: string): Promise<void>;
  /** Forgot passphrase / wipe-all: deletes every vault key (KITE 2.5). Irreversible. Works locked. */
  wipe(): Promise<void>;
  /** Step 4.5: user's idle auto-lock (must be one of config.autoLock.idleChoicesMinutes). */
  setIdleMinutes(minutes: number): Promise<void>;
  putSecret<S extends VaultSlot>(slot: S, value: SlotValue<S>): Promise<void>;
  /** Decrypted value, or null if the slot is empty. */
  getSecret<S extends VaultSlot>(slot: S): Promise<SlotValue<S> | null>;
  removeSecret(slot: VaultSlot): Promise<void>;
  /** Step 4.3: whether a slot holds a value. Presence only - works while locked, decrypts nothing. */
  hasSecret(slot: VaultSlot): Promise<boolean>;
}

export function createVaultService(deps: VaultDeps): Vault {
  const { storage, config, logger } = deps;
  const clock = deps.clock ?? Date.now;
  const cryptoImpl = deps.crypto ?? globalThis.crypto;
  /** Idle limit in effect: the user's choice (storage.local) or the config default. */
  const idleMsNow = async (): Promise<number> => {
    const settings = await storage.get(VAULT_KEYS.settings);
    const minutes = settings?.idleMinutes ?? config.autoLock.idleMinutes;
    return minutes * 60_000;
  };

  // Step 2.7 review: every public operation runs one at a time (a promise-chain mutex). Without
  // it, parallel unlocks could all pass the wait check, and a putSecret between "new meta written"
  // and "new session key stored" in changePassphrase would seal a slot with the old key.
  // The vault lives in the single service worker, so an in-memory queue is enough.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const run = queue.then(operation, operation);
    queue = run.catch(() => undefined);
    return run;
  };
  const maxMs = config.autoLock.maxHours * 3_600_000;

  const requireMeta = async (): Promise<VaultMeta> => {
    const meta = await storage.get(VAULT_KEYS.meta);
    if (meta === undefined) throw new AppError('VAULT_NOT_FOUND');
    return meta;
  };

  const checkPolicy = (passphrase: string): void => {
    // Length in Unicode code points (a non-ASCII character counts once), after NFKC.
    // eslint-disable-next-line @typescript-eslint/no-misused-spread -- code points are intended
    if ([...passphrase.normalize('NFKC')].length < config.minPassphraseLength) {
      throw new AppError('VAULT_WEAK_PASSPHRASE', {
        safeDetails: { minLength: config.minPassphraseLength },
      });
    }
  };

  const newKdf = (): KdfParams => ({
    alg: KDF_ALG,
    iterations: config.iterations,
    salt: toB64Url(randomBytes(cryptoImpl, 16)),
  });

  const derive = (passphrase: string, kdf: KdfParams): Promise<CryptoKey> =>
    deriveKey(cryptoImpl, passphrase, fromB64Url(kdf.salt), kdf.iterations);

  const sameKdf = (a: KdfParams, b: KdfParams): boolean =>
    a.iterations === b.iterations && a.salt === b.salt; // alg is a literal (schema)

  // --- wrong-passphrase limiter (KITE 2.4) ---------------------------------------------

  const refuseIfWaiting = async (): Promise<void> => {
    const attempts = await storage.get(VAULT_KEYS.attempts);
    if (attempts !== undefined && attempts.waitUntil > clock()) {
      throw new AppError('VAULT_WAIT', { safeDetails: { until: attempts.waitUntil } });
    }
  };

  const recordFailure = async (): Promise<AppError> => {
    const now = clock();
    const previous = await storage.get(VAULT_KEYS.attempts);
    const failures = (previous?.failures ?? 0) + 1;
    const { free, waitsSeconds } = config.attempts;
    let waitUntil = 0;
    if (failures >= free) {
      const index = Math.min(failures - free, waitsSeconds.length - 1);
      waitUntil = now + (waitsSeconds[index] ?? 0) * 1000;
    }
    await storage.set(VAULT_KEYS.attempts, { v: 1, failures, lastFailureAt: now, waitUntil });
    logger.warn('vault: wrong passphrase', { failures });
    return new AppError('VAULT_WRONG_PASSPHRASE', {
      safeDetails: waitUntil > 0 ? { failures, waitUntil } : { failures },
    });
  };

  /** Derives the key and proves it with the check value; counts failures. */
  const verifyPassphrase = async (passphrase: string, meta: VaultMeta): Promise<CryptoKey> => {
    await refuseIfWaiting();
    const key = await derive(passphrase, meta.kdf);
    let check: string;
    try {
      check = await open(cryptoImpl, key, meta.check, aadFor('check'));
    } catch {
      throw await recordFailure();
    }
    if (check !== CHECK_PLAINTEXT) throw await recordFailure();
    await storage.remove(VAULT_KEYS.attempts);
    return key;
  };

  // --- session key -------------------------------------------------------------------------

  const startSession = async (key: CryptoKey): Promise<void> => {
    const now = clock();
    const idleMs = await idleMsNow();
    const session: VaultUnlocked = {
      v: 1,
      keyB64: await exportRawKey(cryptoImpl, key),
      unlockedAt: now,
      autoLockAt: Math.min(now + idleMs, now + maxMs),
    };
    await storage.set(VAULT_KEYS.unlocked, session);
  };

  const lockDue = (session: VaultUnlocked, now: number): boolean =>
    session.autoLockAt <= now || session.unlockedAt + maxMs <= now;

  /** Non-extractable session key; refreshes the idle deadline (a "vault use"). */
  const sessionKey = async (): Promise<CryptoKey> => {
    const session = await storage.get(VAULT_KEYS.unlocked);
    if (session === undefined) throw new AppError('VAULT_LOCKED');
    const now = clock();
    if (lockDue(session, now)) {
      await storage.remove(VAULT_KEYS.unlocked);
      logger.info('vault: auto-locked on access');
      throw new AppError('VAULT_LOCKED', { safeDetails: { reason: 'auto-lock' } });
    }
    const autoLockAt = Math.min(now + (await idleMsNow()), session.unlockedAt + maxMs);
    if (autoLockAt !== session.autoLockAt) {
      await storage.set(VAULT_KEYS.unlocked, { ...session, autoLockAt });
    }
    return importRawKey(cryptoImpl, session.keyB64);
  };

  // --- slots ---------------------------------------------------------------------------------

  const sealSlot = async <S extends VaultSlot>(
    key: CryptoKey,
    kdf: KdfParams,
    slot: S,
    value: SlotValue<S>,
  ): Promise<VaultBlob> => {
    const sealed = await seal(cryptoImpl, key, JSON.stringify(value), aadFor(slot));
    return { v: 1, kdf, ...sealed };
  };

  const openSlot = async <S extends VaultSlot>(
    key: CryptoKey,
    meta: VaultMeta,
    slot: S,
    blob: VaultBlob,
  ): Promise<SlotValue<S>> => {
    if (!sameKdf(blob.kdf, meta.kdf)) {
      throw new AppError('VAULT_CORRUPT', { safeDetails: { slot, reason: 'kdf-mismatch' } });
    }
    let text: string;
    try {
      text = await open(cryptoImpl, key, blob, aadFor(slot));
    } catch (error: unknown) {
      // The key is proven correct (check value), so a failed tag = changed blob.
      throw new AppError('VAULT_CORRUPT', {
        safeDetails: { slot, reason: 'auth-tag' },
        cause: error,
      });
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new AppError('VAULT_CORRUPT', { safeDetails: { slot, reason: 'json' } });
    }
    const parsed = SLOT_SCHEMAS[slot].safeParse(json);
    if (!parsed.success) {
      throw new AppError('VAULT_CORRUPT', { safeDetails: { slot, reason: 'schema' } });
    }
    return parsed.data as SlotValue<S>;
  };

  /** New salt (+ current iteration count) for all data: used by changePassphrase and upgrade. */
  const rekey = async (oldKey: CryptoKey, meta: VaultMeta, nextPassphrase: string) => {
    const kdf = newKdf();
    const newKey = await derive(nextPassphrase, kdf);
    const writes: StorageEntry<unknown>[] = [];
    const check = await seal(cryptoImpl, newKey, CHECK_PLAINTEXT, aadFor('check'));
    writes.push(entry(VAULT_KEYS.meta, { ...meta, kdf, check }));
    for (const slot of VAULT_SLOTS) {
      const blob = await storage.get(VAULT_KEYS.slots[slot]);
      if (blob === undefined) continue;
      const value = await openSlot(oldKey, meta, slot, blob);
      writes.push(entry(VAULT_KEYS.slots[slot], await sealSlot(newKey, kdf, slot, value)));
    }
    await storage.setMany(writes); // one chrome.storage set(): meta and slots change together
    return newKey;
  };

  return {
    status: () =>
      serial(async () => {
        const meta = await storage.get(VAULT_KEYS.meta);
        const status: VaultStatus = {
          exists: meta !== undefined,
          unlocked: false,
          idleMinutes: (await idleMsNow()) / 60_000,
          failures: 0,
          idleChoicesMinutes: config.autoLock.idleChoicesMinutes,
        };
        const session = await storage.get(VAULT_KEYS.unlocked);
        if (meta !== undefined && session !== undefined && !lockDue(session, clock())) {
          status.unlocked = true;
          status.autoLockAt = Math.min(session.autoLockAt, session.unlockedAt + maxMs);
        }
        const attempts = await storage.get(VAULT_KEYS.attempts);
        if (attempts !== undefined) status.failures = attempts.failures;
        if (attempts !== undefined && attempts.waitUntil > clock()) {
          status.waitUntil = attempts.waitUntil;
        }
        return status;
      }),

    createVault: (passphrase) =>
      serial(async () => {
        if ((await storage.get(VAULT_KEYS.meta)) !== undefined) throw new AppError('VAULT_EXISTS');
        checkPolicy(passphrase);
        const kdf = newKdf();
        const key = await derive(passphrase, kdf);
        const check = await seal(cryptoImpl, key, CHECK_PLAINTEXT, aadFor('check'));
        await storage.set(VAULT_KEYS.meta, { v: 1, kdf, check, createdAt: clock() });
        await startSession(key);
        logger.info('vault: created', { iterations: kdf.iterations });
      }),

    unlock: (passphrase) =>
      serial(async () => {
        const meta = await requireMeta();
        let key = await verifyPassphrase(passphrase, meta);
        if (meta.kdf.iterations < config.iterations) {
          // KITE 2.2 upgrade path: re-encrypt with the higher count, new salt and IVs.
          key = await rekey(key, meta, passphrase);
          logger.info('vault: iterations upgraded', {
            from: meta.kdf.iterations,
            to: config.iterations,
          });
        }
        await startSession(key);
        logger.info('vault: unlocked');
      }),

    lock: () =>
      serial(async () => {
        await storage.remove(VAULT_KEYS.unlocked);
        logger.info('vault: locked');
      }),

    autoLock: () =>
      serial(async () => {
        const session = await storage.get(VAULT_KEYS.unlocked);
        if (session === undefined || !lockDue(session, clock())) return false;
        await storage.remove(VAULT_KEYS.unlocked);
        logger.info('vault: auto-locked');
        return true;
      }),

    changePassphrase: (current, next) =>
      serial(async () => {
        const meta = await requireMeta();
        checkPolicy(next);
        const oldKey = await verifyPassphrase(current, meta);
        const newKey = await rekey(oldKey, meta, next);
        await startSession(newKey);
        logger.info('vault: passphrase changed');
      }),

    wipe: () =>
      serial(async () => {
        await storage.remove(
          VAULT_KEYS.meta,
          VAULT_KEYS.attempts,
          VAULT_KEYS.settings,
          VAULT_KEYS.unlocked,
          ...VAULT_SLOTS.map((slot) => VAULT_KEYS.slots[slot]),
        );
        logger.warn('vault: wiped');
      }),

    putSecret: (slot, value) =>
      serial(async () => {
        const parsed = SLOT_SCHEMAS[slot].safeParse(value);
        if (!parsed.success) {
          throw new AppError('INVALID_MESSAGE', { safeDetails: { slot, reason: 'schema' } });
        }
        const meta = await requireMeta();
        const key = await sessionKey();
        const blob = await sealSlot(key, meta.kdf, slot, parsed.data as SlotValue<typeof slot>);
        await storage.set(VAULT_KEYS.slots[slot], blob);
      }),

    getSecret: (slot) =>
      serial(async () => {
        const meta = await requireMeta();
        const key = await sessionKey();
        const blob = await storage.get(VAULT_KEYS.slots[slot]);
        if (blob === undefined) return null;
        return openSlot(key, meta, slot, blob);
      }),

    removeSecret: (slot) =>
      serial(async () => {
        // Step 2.7 review: deleting a key needs an unlocked vault, like reading or writing one.
        await requireMeta();
        await sessionKey();
        await storage.remove(VAULT_KEYS.slots[slot]);
      }),

    setIdleMinutes: (minutes) =>
      serial(async () => {
        if (!config.autoLock.idleChoicesMinutes.includes(minutes)) {
          throw new AppError('INVALID_MESSAGE', { safeDetails: { field: 'idleMinutes' } });
        }
        await storage.set(VAULT_KEYS.settings, { v: 1, idleMinutes: minutes });
        // Applies at once to an open session (shorter or longer), never past the absolute limit.
        const session = await storage.get(VAULT_KEYS.unlocked);
        if (session !== undefined && !lockDue(session, clock())) {
          const autoLockAt = Math.min(clock() + minutes * 60_000, session.unlockedAt + maxMs);
          await storage.set(VAULT_KEYS.unlocked, { ...session, autoLockAt });
        }
        logger.info('vault: auto-lock changed', { idleMinutes: minutes });
      }),

    hasSecret: (slot) =>
      serial(async () => (await storage.get(VAULT_KEYS.slots[slot])) !== undefined),
  };
}
