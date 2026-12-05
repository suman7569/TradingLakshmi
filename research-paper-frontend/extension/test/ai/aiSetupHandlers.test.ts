import { aiMessages, type AiEnablePayload } from '@ocl/shared';
import { describe, expect, it } from 'vitest';
import { AI_CONFIG } from '../../src/config/aiConfig';
import { createAiSetupHandlers } from '../../src/core/ai/aiSetupHandlers';
import { AI_SETTINGS_KEY } from '../../src/core/ai/settings';
import { createTypedStorage } from '../../src/core/storage/chromeStorage';
import { createVaultService } from '../../src/core/vault/vault';
import { fakeStorageAreas } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';
import { testVaultConfig } from '../fakes/vaultConfig.fake';

const TEST_KEY = 'gemini-test-key-1234';
const PASSPHRASE = 'local test passphrase';
const context = { sender: 'OPTIONS' as const, id: 'ai-setup-test' };
const sidePanelContext = { sender: 'SIDE_PANEL' as const, id: 'ai-panel-test' };

function setup(now = Date.parse('2026-12-04T12:00:00.000Z')) {
  const areas = fakeStorageAreas();
  const log = captureLogger();
  const storage = createTypedStorage(areas, log.logger);
  const vault = createVaultService({ storage, config: testVaultConfig(), logger: log.logger });
  const handlers = createAiSetupHandlers({
    storage,
    vault,
    logger: log.logger,
    now: () => now,
  });
  return { areas, storage, vault, handlers };
}

function enablePayload(overrides: Partial<AiEnablePayload> = {}): AiEnablePayload {
  return {
    apiKey: TEST_KEY,
    modelId: AI_CONFIG.model.id,
    tier: 'FREE',
    freeTierWarningVersion: AI_CONFIG.freeTierWarning.textVersion,
    consentConfirmed: true,
    ...overrides,
  };
}

describe('AI setup service-worker handlers', () => {
  it('defaults off with the versioned model and reports vault state without returning secrets', async () => {
    const { handlers } = setup();
    const status = await handlers['ai.setup.status']({}, context);
    expect(status.settings).toMatchObject({
      enabled: false,
      modelId: AI_CONFIG.model.id,
      freeTierWarningAckAt: null,
      keyLast4: null,
    });
    expect(status).toMatchObject({ hasKey: false, vaultUnlocked: false });
    expect(JSON.stringify(status)).not.toContain(TEST_KEY);
    expect(Object.hasOwn(aiMessages, 'ai.setup.status')).toBe(true);
  });

  it('stores the key only in the encrypted vault and records opt-in time and warning version', async () => {
    const { areas, storage, vault, handlers } = setup();
    await vault.createVault(PASSPHRASE);

    const status = await handlers['ai.setup.enable'](enablePayload(), context);
    expect(await vault.getSecret('gemini')).toEqual({ apiKey: TEST_KEY });
    expect(status.settings).toMatchObject({
      enabled: true,
      tier: 'FREE',
      modelId: AI_CONFIG.model.id,
      freeTierWarningVersion: 'ftw-v1',
      freeTierWarningAckAt: '2026-12-04T12:00:00.000Z',
      keyLast4: '1234',
    });
    expect(status).toMatchObject({ hasKey: true, vaultUnlocked: true });

    const persistedSettings = await storage.get(AI_SETTINGS_KEY);
    expect(JSON.stringify(persistedSettings)).not.toContain(TEST_KEY);
    expect(JSON.stringify([...areas.local.data.entries()])).not.toContain(TEST_KEY);
  });

  it('returns the Gemini key only to an enabled side panel while the vault is unlocked', async () => {
    const { vault, handlers } = setup();
    await expect(handlers['ai.getKey']({}, sidePanelContext)).rejects.toMatchObject({
      code: 'AI_DISABLED',
    });
    await vault.createVault(PASSPHRASE);
    await handlers['ai.setup.enable'](enablePayload(), context);

    await expect(handlers['ai.getKey']({}, sidePanelContext)).resolves.toEqual({
      apiKey: TEST_KEY,
    });
    await vault.lock();
    await expect(handlers['ai.getKey']({}, sidePanelContext)).rejects.toMatchObject({
      code: 'VAULT_LOCKED',
    });
  });

  it('persists the emergency kill switch and blocks key access until it is cleared', async () => {
    const { storage, vault, handlers } = setup();
    await vault.createVault(PASSPHRASE);
    await handlers['ai.setup.enable'](enablePayload(), context);

    const stopped = await handlers['ai.setup.setKillSwitch']({ enabled: true }, sidePanelContext);
    expect(stopped.settings.killSwitch).toBe(true);
    expect((await storage.get(AI_SETTINGS_KEY))?.killSwitch).toBe(true);
    await expect(handlers['ai.getKey']({}, sidePanelContext)).rejects.toMatchObject({
      code: 'AI_DISABLED',
    });

    const resumed = await handlers['ai.setup.setKillSwitch']({ enabled: false }, sidePanelContext);
    expect(resumed.settings.killSwitch).toBe(false);
    await expect(handlers['ai.getKey']({}, sidePanelContext)).resolves.toEqual({
      apiKey: TEST_KEY,
    });
  });

  it('rejects stale warning acknowledgement and removes only the Gemini slot', async () => {
    const { vault, handlers, storage } = setup();
    await vault.createVault(PASSPHRASE);
    await expect(
      handlers['ai.setup.enable'](
        enablePayload({ freeTierWarningVersion: 'old-warning' }),
        context,
      ),
    ).rejects.toThrow();
    expect(await vault.hasSecret('gemini')).toBe(false);

    await handlers['ai.setup.enable'](enablePayload(), context);
    const removed = await handlers['ai.setup.removeKey']({ confirm: 'REMOVE' }, context);
    expect(removed).toMatchObject({
      settings: { enabled: false, keyLast4: null },
      hasKey: false,
    });
    expect((await storage.get(AI_SETTINGS_KEY))?.freeTierWarningAckAt).not.toBeNull();
  });
});
