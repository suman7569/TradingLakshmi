// Step 4.1: config (price from config only), passphrase strength, and the service-worker handler
// that seals the keys into the vault - locally, without any network call (A1).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isAppError, KiteApiKey, KiteApiSecret } from '@ocl/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectPriceText, KITE_CONFIG, KiteConfigSchema } from '../../src/config/kiteConfig';
import { createKiteConnectionService, NO_LIVE_DATA_YET } from '../../src/core/kite/kiteConnection';
import { createKiteSetupHandlers } from '../../src/core/kite/kiteSetupHandlers';
import { createTypedStorage } from '../../src/core/storage/chromeStorage';
import { createVaultService } from '../../src/core/vault/vault';
import { passphraseStrength } from '../../src/sidepanel/kite/strength';
import { fakeStorageAreas } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';
import { testVaultConfig } from '../fakes/vaultConfig.fake';

const API_KEY = 'kitetestkey1234';
const API_SECRET = ['kite', 'test', 'secret', 'value', '9876'].join('');
const PASSPHRASE = 'four unrelated words here';

describe('Kite config (A5: price from config, never in UI strings)', () => {
  it('the shipped config is valid and the price text comes from it', () => {
    expect(KiteConfigSchema.parse(KITE_CONFIG)).toEqual(KITE_CONFIG);
    expect(connectPriceText()).toBe(`Rs ${String(KITE_CONFIG.plans.connect.monthlyPriceInr)}`);
    expect(KITE_CONFIG.plans.connect.priceCheckUrl).toMatch(/^https:\/\//);
  });

  it('rejects http links and a missing price', () => {
    const bad = structuredClone(KITE_CONFIG) as unknown as {
      plans: { connect: Record<string, unknown> };
    };
    bad.plans.connect['priceCheckUrl'] = 'http://example.com/';
    expect(KiteConfigSchema.safeParse(bad).success).toBe(false);
    delete bad.plans.connect['monthlyPriceInr'];
    expect(KiteConfigSchema.safeParse(bad).success).toBe(false);
  });

  it('no UI source file contains a currency amount (KITE_INTEGRATION_DESIGN 1.2)', () => {
    const root = join(__dirname, '../../src/sidepanel');
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(tsx?|html)$/.test(name)) files.push(path);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(5);
    for (const file of files)
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/Rs\.?\s?\d|₹\s?\d|INR\s?\d/);
  });
});

describe('key format validation (format only)', () => {
  it.each([
    ['', false],
    ['abc', false],
    ['has space inside', false],
    ['  kitetestkey1234  ', true], // trimmed (paste with spaces around)
    [API_KEY, true],
  ])('%j -> %s', (value, ok) => {
    expect(KiteApiKey.safeParse(value).success).toBe(ok);
    expect(KiteApiSecret.safeParse(value).success).toBe(ok);
  });
});

describe('passphrase strength (advisory)', () => {
  it('rates by length, variety and patterns; short is never more than weak', () => {
    expect(passphraseStrength('', 12).score).toBe(0);
    expect(passphraseStrength('aaaaaaaaaaaaaaaa', 12).score).toBeLessThanOrEqual(1);
    expect(passphraseStrength('password1234', 12).score).toBeLessThanOrEqual(1);
    expect(passphraseStrength('Short1!', 12).score).toBeLessThanOrEqual(1);
    expect(passphraseStrength('Short1!', 12).hint).toBe('Use at least 12 characters.');
    expect(passphraseStrength(PASSPHRASE, 12).score).toBeGreaterThanOrEqual(3);
    expect(passphraseStrength('Tr0mbone!Lantern#Quiet7River', 12).label).toBe('Very strong');
  });
});

describe('kite.saveCredentials handler (service worker)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function setup() {
    const areas = fakeStorageAreas();
    const log = captureLogger();
    const storage = createTypedStorage(areas, log.logger);
    const vault = createVaultService({ storage, config: testVaultConfig(), logger: log.logger });
    // Step 4.3: setup also updates the connection status (real service; Kite client must not be used).
    const connection = createKiteConnectionService({
      vault,
      storage,
      client: {
        getProfile: () => Promise.reject(new Error('no Kite call during setup')),
        invalidateToken: () => Promise.reject(new Error('no Kite call during setup')),
      },
      config: { expiresAtLocal: '06:00', timeZone: 'Asia/Kolkata', loginStateTtlSeconds: 600 },
      logger: log.logger,
      liveData: NO_LIVE_DATA_YET,
      indicator: { show: () => Promise.resolve() },
      alarm: { schedule: () => Promise.resolve(), clear: () => Promise.resolve() },
    });
    const handlers = createKiteSetupHandlers({
      vault,
      login: {} as unknown as Parameters<typeof createKiteSetupHandlers>[0]['login'], // not used here
      connection,
      logger: log.logger,
    });
    return { areas, log, vault, handlers };
  }
  const ctx = { sender: 'SIDE_PANEL' as const, id: 'x' };

  it('creates the vault, seals the keys, keeps no plaintext in storage and makes no network call', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { areas, log, vault, handlers } = setup();
    expect(await handlers['vault.status']({}, ctx)).toMatchObject({
      exists: false,
      unlocked: false,
    });

    await handlers['kite.saveCredentials'](
      { apiKey: API_KEY, apiSecret: API_SECRET, passphrase: PASSPHRASE },
      ctx,
    );

    expect(fetchSpy).not.toHaveBeenCalled(); // nothing left the browser
    expect(await handlers['vault.status']({}, ctx)).toMatchObject({ exists: true, unlocked: true });
    expect(await vault.getSecret('kite')).toEqual({ apiKey: API_KEY, apiSecret: API_SECRET });
    const stored = JSON.stringify([...areas.local.data.entries(), ...areas.session.data.entries()]);
    expect(stored).not.toContain(API_SECRET);
    expect(stored).not.toContain(API_KEY);
    expect(stored).not.toContain(PASSPHRASE);
    expect(log.text()).not.toMatch(new RegExp(`${API_SECRET}|${PASSPHRASE}`));

    // the passphrase really unlocks it again
    await vault.lock();
    await vault.unlock(PASSPHRASE);
    expect((await vault.getSecret('kite'))?.apiSecret).toBe(API_SECRET);
  });

  it('refuses when a vault already exists (no overwrite)', async () => {
    const { vault, handlers } = setup();
    await handlers['kite.saveCredentials'](
      { apiKey: API_KEY, apiSecret: API_SECRET, passphrase: PASSPHRASE },
      ctx,
    );
    await expect(
      Promise.resolve(
        handlers['kite.saveCredentials'](
          { apiKey: 'otherkey123', apiSecret: 'othersecret123', passphrase: PASSPHRASE },
          ctx,
        ),
      ),
    ).rejects.toSatisfy((e) => isAppError(e, 'VAULT_EXISTS'));
    expect((await vault.getSecret('kite'))?.apiKey).toBe(API_KEY);
  });

  it('a passphrase below the vault minimum is refused and no vault is created', async () => {
    const { handlers } = setup();
    await expect(
      Promise.resolve(
        handlers['kite.saveCredentials'](
          { apiKey: API_KEY, apiSecret: API_SECRET, passphrase: 'short' },
          ctx,
        ),
      ),
    ).rejects.toSatisfy((e) => isAppError(e, 'VAULT_WEAK_PASSPHRASE'));
    expect(await handlers['vault.status']({}, ctx)).toMatchObject({
      exists: false,
      unlocked: false,
    });
  });

  it('the bus message carrying the keys is marked sensitive (never logged)', async () => {
    const { kiteMessages } = await import('@ocl/shared');
    expect(kiteMessages['kite.saveCredentials'].sensitive).toBe(true);
    expect(kiteMessages['kite.saveCredentials'].from).toEqual(['SIDE_PANEL']);
  });
});
