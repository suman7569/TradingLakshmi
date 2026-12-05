import { defineStorageKey } from '../storage/chromeStorage';
import { AI_CONFIG } from '../../config/aiConfig';
import { AiSettingsSchema, type AiSettings } from '@ocl/shared';

export const AI_SETTINGS_KEY = defineStorageKey('local', 'ai.settings', AiSettingsSchema);

export function defaultAiSettings(): AiSettings {
  return {
    v: 1,
    enabled: false,
    killSwitch: false,
    tier: 'NOT_SURE',
    modelId: AI_CONFIG.model.id,
    freeTierWarningVersion: null,
    freeTierWarningAckAt: null,
    excludeRawPrices: true,
    keyLast4: null,
  };
}
