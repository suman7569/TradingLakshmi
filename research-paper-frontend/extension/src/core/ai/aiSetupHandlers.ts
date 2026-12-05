import { AppError } from '@ocl/shared';
import type { AiEnablePayload, AiSettings, Logger, aiMessages } from '@ocl/shared';
import type { Handlers } from '../bus/server';
import type { TypedStorage } from '../storage/chromeStorage';
import type { Vault } from '../vault/vault';
import { AI_CONFIG } from '../../config/aiConfig';
import { AI_SETTINGS_KEY, defaultAiSettings } from './settings';

type AiVault = Pick<Vault, 'status' | 'hasSecret' | 'getSecret' | 'putSecret' | 'removeSecret'>;

export function createAiSetupHandlers(deps: {
  storage: TypedStorage;
  vault: AiVault;
  logger: Logger;
  now?: () => number;
}): Handlers<typeof aiMessages, 'SERVICE_WORKER'> {
  const { storage, vault, logger } = deps;
  const now = deps.now ?? Date.now;

  const readSettings = async (): Promise<AiSettings> =>
    (await storage.get(AI_SETTINGS_KEY)) ?? defaultAiSettings();

  const getStatus = async () => {
    let settings = await readSettings();
    if (
      settings.enabled &&
      settings.freeTierWarningVersion !== AI_CONFIG.freeTierWarning.textVersion
    ) {
      settings = { ...settings, enabled: false };
      await storage.set(AI_SETTINGS_KEY, settings);
    }
    const [vaultStatus, hasKey] = await Promise.all([vault.status(), vault.hasSecret('gemini')]);
    return { settings, hasKey, vaultUnlocked: vaultStatus.unlocked };
  };

  const saveEnabledSettings = async (payload: AiEnablePayload): Promise<AiSettings> => {
    if (payload.freeTierWarningVersion !== AI_CONFIG.freeTierWarning.textVersion)
      throw new AppError('INVALID_MESSAGE');

    const vaultStatus = await vault.status();
    if (!vaultStatus.unlocked) throw new AppError('VAULT_LOCKED');

    const apiKey = payload.apiKey.trim();
    await vault.putSecret('gemini', { apiKey });
    const previous = await readSettings();
    const settings: AiSettings = {
      ...previous,
      enabled: true,
      killSwitch: false,
      tier: payload.tier,
      modelId: payload.modelId,
      freeTierWarningVersion: AI_CONFIG.freeTierWarning.textVersion,
      freeTierWarningAckAt: new Date(now()).toISOString(),
      keyLast4: apiKey.slice(-4),
    };
    await storage.set(AI_SETTINGS_KEY, settings);
    logger.info('ai: setup enabled and Gemini key sealed in local vault');
    return settings;
  };

  return {
    'ai.setup.status': () => getStatus(),
    'ai.getKey': async () => {
      const settings = await readSettings();
      if (!settings.enabled || settings.killSwitch) throw new AppError('AI_DISABLED');
      const vaultStatus = await vault.status();
      if (!vaultStatus.unlocked) throw new AppError('VAULT_LOCKED');
      const secret = await vault.getSecret('gemini');
      if (secret === null) throw new AppError('AI_KEY_MISSING');
      return { apiKey: secret.apiKey };
    },
    'ai.setup.enable': async (payload) => {
      await saveEnabledSettings(payload);
      return getStatus();
    },
    'ai.setup.disable': async () => {
      const settings = { ...(await readSettings()), enabled: false };
      await storage.set(AI_SETTINGS_KEY, settings);
      return getStatus();
    },
    'ai.setup.setKillSwitch': async ({ enabled }) => {
      const settings = { ...(await readSettings()), killSwitch: enabled };
      await storage.set(AI_SETTINGS_KEY, settings);
      return getStatus();
    },
    'ai.setup.removeKey': async () => {
      await vault.removeSecret('gemini');
      const settings = {
        ...(await readSettings()),
        enabled: false,
        keyLast4: null,
      };
      await storage.set(AI_SETTINGS_KEY, settings);
      logger.info('ai: Gemini key removed from local vault');
      return getStatus();
    },
  };
}
