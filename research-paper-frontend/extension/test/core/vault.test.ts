// T-KITE-02-FU: vault (KITE_INTEGRATION_DESIGN 2). WebCrypto = Node 22 globalThis.crypto.
import { AppError, isAppError } from '@ocl/shared';
import { describe, expect, it } from 'vitest';
import { createTypedStorage } from '../../src/core/storage/chromeStorage';
import {
  DEFAULT_VAULT_CONFIG,
  PBKDF2_ITERATIONS_FLOOR,
  parseVaultConfig,
} from '../../src/core/vault/config';
import { toB64Url } from '../../src/core/vault/crypto';
import { VAULT_KEYS, type VaultBlob, type VaultMeta } from '../../src/core/vault/schemas';
import { createVaultService } from '../../src/core/vault/vault';
import { fakeStorageAreas } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';
import { testVaultConfig } from '../fakes/vaultConfig.fake';

const PASS = 'correct horse battery staple';
const PASS2 = 'a whole new passphrase 2026';
// Values chosen to be unique strings so a scan can find them anywhere.
const KITE = { apiKey: 'fake-kite-key-aaaa', apiSecret: 'fake-kite-secret-bbbb' };
const GEMINI = { apiKey: 'fake-gemini-key-cccc' };

/** Records every PBKDF2 derivation (iterations, salt) and every AES-GCM IV used. */
function spyCrypto() {
  const derivations: { iterations: number; salt: string }[] = [];
  const ivs: string[] = [];
  const real = globalThis.crypto;
  const subtle = new Proxy(real.subtle, {
    get(target, prop: keyof SubtleCrypto) {
      if (prop === 'deriveKey') {
        return (alg: Pbkdf2Params, ...rest: unknown[]) => {
          derivations.push({
            iterations: alg.iterations,
            salt: toB64Url(new Uint8Array(alg.salt as ArrayBuffer)),
          });
          return (target.deriveKey as (...a: unknown[]) => unknown).call(target, alg, ...rest);
        };
      }
      if (prop === 'encrypt') {
        return (alg: AesGcmParams, ...rest: unknown[]) => {
          ivs.push(toB64Url(new Uint8Array(alg.iv as ArrayBuffer)));
          return (target.encrypt as (...a: unknown[]) => unknown).call(target, alg, ...rest);
        };
      }
      const value: unknown = Reflect.get(target, prop);
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  const cryptoImpl = {
    subtle,
    getRandomValues: real.getRandomValues.bind(real),
    randomUUID: real.randomUUID.bind(real),
  } as unknown as Crypto;
  return { cryptoImpl, derivations, ivs };
}

function setup(options: { config?: ReturnType<typeof testVaultConfig>; now?: { t: number } } = {}) {
  const areas = fakeStorageAreas();
  const log = captureLogger();
  const storage = createTypedStorage(areas, log.logger);
  const now = options.now ?? { t: 1_764_400_000_000 };
  const spy = spyCrypto();
  const config = options.config ?? testVaultConfig();
  const make = (cfg = config) =>
    createVaultService({
      storage,
      config: cfg,
      logger: log.logger,
      clock: () => now.t,
      crypto: spy.cryptoImpl,
    });
  return { areas, log, storage, now, spy, vault: make(), make };
}

async function errorOf(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected an AppError, but the promise resolved');
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  return 'RESOLVED';
}

describe('create / unlock / lock', () => {
  it('creates a vault, stores secrets encrypted, and reads them back', async () => {
    const { vault } = setup();
    expect(await vault.status()).toMatchObject({ exists: false, unlocked: false });
    await vault.createVault(PASS);
    expect((await vault.status()).unlocked).toBe(true);
    await vault.putSecret('kite', KITE);
    await vault.putSecret('gemini', GEMINI);
    expect(await vault.getSecret('kite')).toEqual(KITE);
    expect(await vault.getSecret('gemini')).toEqual(GEMINI);
  });

  it('lock removes the session key; secrets need unlock again', async () => {
    const { vault, areas } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    await vault.lock();
    expect(areas.session.data.has('vault.unlocked')).toBe(false);
    expect(await codeOf(vault.getSecret('kite'))).toBe('VAULT_LOCKED');
    expect(await codeOf(vault.putSecret('gemini', GEMINI))).toBe('VAULT_LOCKED');
    await vault.unlock(PASS);
    expect(await vault.getSecret('kite')).toEqual(KITE);
  });

  it('a restarted service worker continues from storage.session (new service instance)', async () => {
    const { vault, make } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    const afterRestart = make();
    expect(await afterRestart.getSecret('kite')).toEqual(KITE);
  });

  it('refuses a second vault, unlock without a vault, and short passphrases', async () => {
    const { vault } = setup();
    expect(await codeOf(vault.unlock(PASS))).toBe('VAULT_NOT_FOUND');
    expect(await codeOf(vault.createVault('short'))).toBe('VAULT_WEAK_PASSPHRASE');
    await vault.createVault(PASS);
    expect(await codeOf(vault.createVault(PASS))).toBe('VAULT_EXISTS');
  });

  it('empty slot reads as null; putSecret validates the slot shape', async () => {
    const { vault } = setup();
    await vault.createVault(PASS);
    expect(await vault.getSecret('gemini')).toBeNull();
    expect(await codeOf(vault.putSecret('kite', { apiKey: 'x' } as never))).toBe('INVALID_MESSAGE');
    expect(await codeOf(vault.putSecret('kite', { ...KITE, extra: 1 } as never))).toBe(
      'INVALID_MESSAGE',
    );
  });

  it('the session holds a 256-bit key that code re-imports as non-extractable', async () => {
    const { vault, areas, spy } = setup();
    await vault.createVault(PASS);
    const session = areas.session.data.get('vault.unlocked') as { keyB64: string };
    expect(session.keyB64).toHaveLength(43); // 32 bytes base64url
    const imported = await spy.cryptoImpl.subtle.importKey(
      'raw',
      Uint8Array.from(atob(session.keyB64.replace(/-/g, '+').replace(/_/g, '/') + '='), (c) =>
        c.charCodeAt(0),
      ),
      { name: 'AES-GCM' },
      false,
      ['decrypt'],
    );
    expect(imported.extractable).toBe(false);
  });
});

describe('wrong passphrase', () => {
  it('is rejected with VAULT_WRONG_PASSPHRASE and does not unlock', async () => {
    const { vault } = setup();
    await vault.createVault(PASS);
    await vault.lock();
    expect(await codeOf(vault.unlock('not the passphrase at all'))).toBe('VAULT_WRONG_PASSPHRASE');
    expect((await vault.status()).unlocked).toBe(false);
  });

  it('after the free attempts, waits grow 30 s -> 1 min -> 5 min -> 15 min (cap) and reset on success', async () => {
    const now = { t: 1_764_400_000_000 };
    const { vault, spy } = setup({ now });
    await vault.createVault(PASS);
    await vault.lock();
    for (let i = 1; i <= 4; i++)
      expect(await codeOf(vault.unlock(`wrong-${String(i)}-xxxxxxx`))).toBe(
        'VAULT_WRONG_PASSPHRASE',
      );
    expect((await vault.status()).waitUntil).toBeUndefined();

    const expectedWaits = [30, 60, 300, 900, 900];
    for (const wait of expectedWaits) {
      const error = await errorOf(vault.unlock('wrong-again-xxxxxxx'));
      expect(error.code).toBe('VAULT_WRONG_PASSPHRASE');
      expect(error.safeDetails['waitUntil']).toBe(now.t + wait * 1000);
      // While waiting, even the correct passphrase is refused without deriving.
      const derivationsBefore = spy.derivations.length;
      const waiting = await errorOf(vault.unlock(PASS));
      expect(spy.derivations.length).toBe(derivationsBefore); // Step 2.7: claim now asserted
      expect(waiting.code).toBe('VAULT_WAIT');
      expect(waiting.safeDetails['until']).toBe(now.t + wait * 1000);
      now.t += wait * 1000;
    }
    await vault.unlock(PASS);
    expect((await vault.status()).unlocked).toBe(true);
    expect(await vault.status()).not.toHaveProperty('waitUntil');
  });

  it('the attempt counter survives a service-worker restart (storage.local)', async () => {
    const { vault, make, areas } = setup();
    await vault.createVault(PASS);
    await vault.lock();
    await codeOf(vault.unlock('wrong-passphrase-1'));
    await codeOf(make().unlock('wrong-passphrase-2'));
    expect(areas.local.data.get('vault.attempts')).toMatchObject({ failures: 2 });
  });
});

describe('concurrency (Step 2.7 review)', () => {
  it('parallel wrong unlocks cannot skip the wait and lose no failures', async () => {
    const { vault, areas } = setup();
    await vault.createVault(PASS);
    await vault.lock();
    const codes = await Promise.all(
      Array.from({ length: 8 }, (_, i) => codeOf(vault.unlock(`wrong-parallel-${String(i)}-xx`))),
    );
    // 5 free attempts are used (the 5th sets the wait); the other 3 are refused without deriving.
    expect(codes.filter((c) => c === 'VAULT_WRONG_PASSPHRASE')).toHaveLength(5);
    expect(codes.filter((c) => c === 'VAULT_WAIT')).toHaveLength(3);
    expect(areas.local.data.get('vault.attempts')).toMatchObject({ failures: 5 });
  });

  it('putSecret racing changePassphrase never leaves a slot sealed with the old key', async () => {
    const { vault } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    await Promise.all([
      vault.changePassphrase(PASS, PASS2),
      vault.putSecret('gemini', GEMINI),
      vault.putSecret('kite', KITE),
    ]);
    expect(await vault.getSecret('kite')).toEqual(KITE);
    expect(await vault.getSecret('gemini')).toEqual(GEMINI);
    await vault.lock();
    await vault.unlock(PASS2);
    expect(await vault.getSecret('gemini')).toEqual(GEMINI);
  });

  it('removeSecret needs an unlocked vault', async () => {
    const { vault, areas } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    await vault.lock();
    expect(await codeOf(vault.removeSecret('kite'))).toBe('VAULT_LOCKED');
    expect(areas.local.data.has('vault.kite')).toBe(true);
    await vault.unlock(PASS);
    await vault.removeSecret('kite');
    expect(areas.local.data.has('vault.kite')).toBe(false);
  });
});

describe('tampering (AES-GCM auth tag)', () => {
  const flip = (b64: string, index = 5): string => {
    const chars = b64.split('');
    const c = chars[index] ?? 'A';
    chars[index] = c === 'A' ? 'B' : 'A';
    return chars.join('');
  };

  it('a changed ciphertext byte is detected: VAULT_CORRUPT, no plaintext returned', async () => {
    const { vault, areas } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    const blob = areas.local.data.get('vault.kite') as VaultBlob;
    areas.local.data.set('vault.kite', { ...blob, ct: flip(blob.ct) });
    expect(await codeOf(vault.getSecret('kite'))).toBe('VAULT_CORRUPT');
  });

  it('a changed IV is detected', async () => {
    const { vault, areas } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    const blob = areas.local.data.get('vault.kite') as VaultBlob;
    areas.local.data.set('vault.kite', { ...blob, iv: flip(blob.iv, 2) });
    expect(await codeOf(vault.getSecret('kite'))).toBe('VAULT_CORRUPT');
  });

  it('a blob moved into another slot fails (AAD binds slot)', async () => {
    const { vault, areas } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('gemini', GEMINI);
    areas.local.data.set('vault.kite', areas.local.data.get('vault.gemini'));
    expect(await codeOf(vault.getSecret('kite'))).toBe('VAULT_CORRUPT');
  });

  it('a changed KDF parameter in a slot is detected', async () => {
    const { vault, areas } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    const blob = areas.local.data.get('vault.kite') as VaultBlob;
    areas.local.data.set('vault.kite', { ...blob, kdf: { ...blob.kdf, iterations: 1 } });
    expect(await codeOf(vault.getSecret('kite'))).toBe('VAULT_CORRUPT');
  });

  it('a tampered check value makes unlock fail (cannot be told apart from a wrong passphrase)', async () => {
    const { vault, areas } = setup();
    await vault.createVault(PASS);
    await vault.lock();
    const meta = areas.local.data.get('vault.meta') as VaultMeta;
    areas.local.data.set('vault.meta', {
      ...meta,
      check: { ...meta.check, ct: flip(meta.check.ct) },
    });
    expect(await codeOf(vault.unlock(PASS))).toBe('VAULT_WRONG_PASSPHRASE');
  });

  it('a structurally broken blob is refused by the storage schema', async () => {
    const { vault, areas } = setup();
    await vault.createVault(PASS);
    areas.local.data.set('vault.kite', { v: 1, iv: 'x', ct: 'y' });
    expect(await codeOf(vault.getSecret('kite'))).toBe('STORAGE_INVALID_VALUE');
  });
});

describe('salt and IV uniqueness', () => {
  it('two vaults get different 16-byte salts', async () => {
    const salts = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const { vault, areas } = setup();
      await vault.createVault(PASS); // same passphrase every time
      const meta = areas.local.data.get('vault.meta') as VaultMeta;
      expect(meta.kdf.salt).toHaveLength(22); // 16 bytes base64url
      salts.add(meta.kdf.salt);
    }
    expect(salts.size).toBe(5);
  });

  it('changing the passphrase picks a new salt; every encryption uses a fresh IV', async () => {
    const { vault, areas, spy } = setup();
    await vault.createVault(PASS);
    const before = (areas.local.data.get('vault.meta') as VaultMeta).kdf.salt;
    for (let i = 0; i < 10; i++) await vault.putSecret('kite', KITE);
    await vault.changePassphrase(PASS, PASS2);
    const after = (areas.local.data.get('vault.meta') as VaultMeta).kdf.salt;
    expect(after).not.toBe(before);
    expect(spy.ivs.length).toBeGreaterThanOrEqual(13);
    expect(new Set(spy.ivs).size).toBe(spy.ivs.length);
  });
});

describe('iteration count', () => {
  it('is honoured: derivation and stored blob use the configured count', async () => {
    const { vault, areas, spy } = setup({ config: testVaultConfig({ iterations: 1234 }) });
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    expect(spy.derivations.map((d) => d.iterations)).toEqual([1234]);
    expect((areas.local.data.get('vault.meta') as VaultMeta).kdf.iterations).toBe(1234);
    expect((areas.local.data.get('vault.kite') as VaultBlob).kdf.iterations).toBe(1234);
  });

  it('unlock derives with the count stored in the vault, then upgrades to a higher configured count', async () => {
    const { vault, make, areas, spy } = setup({ config: testVaultConfig({ iterations: 1000 }) });
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    await vault.lock();
    spy.derivations.length = 0;
    const upgraded = make(testVaultConfig({ iterations: 2000 }));
    await upgraded.unlock(PASS);
    // first with the stored 1000 (to verify), then 2000 for the re-encryption
    expect(spy.derivations.map((d) => d.iterations)).toEqual([1000, 2000]);
    expect((areas.local.data.get('vault.meta') as VaultMeta).kdf.iterations).toBe(2000);
    expect((areas.local.data.get('vault.kite') as VaultBlob).kdf.iterations).toBe(2000);
    expect(await upgraded.getSecret('kite')).toEqual(KITE);
    await upgraded.lock();
    await upgraded.unlock(PASS);
    expect(await upgraded.getSecret('kite')).toEqual(KITE);
  });

  it('config refuses fewer than 600,000 iterations (floor) and the default is 600,000', () => {
    expect(DEFAULT_VAULT_CONFIG.iterations).toBe(600_000);
    expect(PBKDF2_ITERATIONS_FLOOR).toBe(600_000);
    expect(() => parseVaultConfig({ ...DEFAULT_VAULT_CONFIG, iterations: 599_999 })).toThrow();
    expect(parseVaultConfig({ ...DEFAULT_VAULT_CONFIG, iterations: 700_000 }).iterations).toBe(
      700_000,
    );
  });

  it('works end to end at the real 600,000 iterations (production default)', async () => {
    const { vault, spy, make } = setup({ config: DEFAULT_VAULT_CONFIG });
    const started = performance.now();
    await vault.createVault(PASS);
    const createMs = performance.now() - started;
    await vault.putSecret('kite', KITE);
    await vault.lock();
    await make().unlock(PASS);
    expect(await make().getSecret('kite')).toEqual(KITE);
    expect(spy.derivations.map((d) => d.iterations)).toEqual([600_000, 600_000]);
    // Recorded for the report (KITE 2.2 budget vault.pbkdf2.maxUnlockMs = 3000 ms).
    console.info(`PBKDF2 600k derive+create in Node: ${createMs.toFixed(0)} ms`);
  }, 30_000);
});

describe('auto-lock', () => {
  it('locks after the idle limit; each vault use pushes the idle deadline', async () => {
    const now = { t: 1_764_400_000_000 };
    const { vault } = setup({
      now,
      config: testVaultConfig({ autoLock: { idleMinutes: 60, maxHours: 12 } }),
    });
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    now.t += 59 * 60_000;
    expect(await vault.autoLock()).toBe(false);
    expect(await vault.getSecret('kite')).toEqual(KITE); // a use: idle deadline moves
    now.t += 59 * 60_000;
    expect(await vault.autoLock()).toBe(false);
    now.t += 61 * 60_000;
    expect(await vault.autoLock()).toBe(true);
    expect((await vault.status()).unlocked).toBe(false);
  });

  it('locks at the absolute limit even when used constantly', async () => {
    const now = { t: 1_764_400_000_000 };
    const { vault } = setup({
      now,
      config: testVaultConfig({ autoLock: { idleMinutes: 60, maxHours: 2 } }),
    });
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    for (let i = 0; i < 3; i++) {
      now.t += 30 * 60_000;
      await vault.getSecret('kite');
    }
    expect((await vault.status()).autoLockAt).toBe(1_764_400_000_000 + 2 * 3_600_000);
    now.t += 31 * 60_000; // 2 h 1 min after unlock
    expect(await codeOf(vault.getSecret('kite'))).toBe('VAULT_LOCKED'); // checked on access too
    expect(await vault.autoLock()).toBe(false); // already locked
  });
});

describe('changePassphrase', () => {
  it('re-encrypts every slot; old passphrase stops working, new one works', async () => {
    const { vault } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    await vault.putSecret('gemini', GEMINI);
    await vault.changePassphrase(PASS, PASS2);
    expect(await vault.getSecret('kite')).toEqual(KITE); // still unlocked with the new key
    await vault.lock();
    expect(await codeOf(vault.unlock(PASS))).toBe('VAULT_WRONG_PASSPHRASE');
    await vault.unlock(PASS2);
    expect(await vault.getSecret('kite')).toEqual(KITE);
    expect(await vault.getSecret('gemini')).toEqual(GEMINI);
  });

  it('requires the current passphrase and a valid new one; nothing changes on failure', async () => {
    const { vault, areas } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    const snapshot = areas.local.dump();
    expect(await codeOf(vault.changePassphrase('wrong passphrase!!', PASS2))).toBe(
      'VAULT_WRONG_PASSPHRASE',
    );
    expect(await codeOf(vault.changePassphrase(PASS, 'short'))).toBe('VAULT_WEAK_PASSPHRASE');
    const after = JSON.parse(areas.local.dump()) as Record<string, unknown>;
    delete after['vault.attempts'];
    const before = JSON.parse(snapshot) as Record<string, unknown>;
    expect(after).toEqual(before);
  });
});

describe('wipe', () => {
  it('removes every vault key from local and session storage', async () => {
    const { vault, areas, storage } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    await vault.putSecret('gemini', GEMINI);
    await codeOf(vault.unlock('wrong passphrase!!'));
    await storage.set(VAULT_KEYS.attempts, { v: 1, failures: 1, lastFailureAt: 1, waitUntil: 0 });
    await vault.wipe();
    expect([...areas.local.data.keys()]).toEqual([]);
    expect([...areas.session.data.keys()]).toEqual([]);
    expect(await vault.status()).toMatchObject({ exists: false, unlocked: false });
    await vault.createVault(PASS2); // can start over
  });
});

describe('nothing stored in plaintext (scan)', () => {
  const encodings = (value: string): string[] => {
    const bytes = new TextEncoder().encode(value);
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    const b64 = btoa(String.fromCharCode(...bytes));
    return [
      value,
      value.toLowerCase(),
      hex,
      b64.replace(/=+$/, ''),
      toB64Url(bytes),
      JSON.stringify(value),
    ];
  };

  it('no passphrase or secret appears in any stored value, in any common encoding', async () => {
    const { vault, areas, log } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    await vault.putSecret('gemini', GEMINI);
    await vault.changePassphrase(PASS, PASS2);
    await vault.lock();
    await codeOf(vault.unlock('wrong passphrase!!'));
    await vault.unlock(PASS2);
    const stored = areas.local.dump() + areas.session.dump();
    const logs = log.text();
    const needles = [PASS, PASS2, KITE.apiKey, KITE.apiSecret, GEMINI.apiKey, 'wrong passphrase!!'];
    for (const needle of needles) {
      for (const form of encodings(needle)) {
        expect(stored.includes(form), `storage contains ${needle}`).toBe(false);
        expect(logs.includes(form), `logs contain ${needle}`).toBe(false);
      }
    }
    // Sanity: the scan looks at real data.
    expect(stored).toContain('vault.kite');
    expect(stored).toContain('PBKDF2-SHA-256');
  });

  it('stored vault values parse with their declared schemas only (no extra fields)', async () => {
    const { vault, storage } = setup();
    await vault.createVault(PASS);
    await vault.putSecret('kite', KITE);
    expect(await storage.get(VAULT_KEYS.meta)).toBeDefined();
    expect(await storage.get(VAULT_KEYS.slots.kite)).toBeDefined();
    expect(await storage.get(VAULT_KEYS.unlocked)).toBeDefined();
    expect(isAppError(new AppError('VAULT_LOCKED'), 'VAULT_LOCKED')).toBe(true);
  });
});
