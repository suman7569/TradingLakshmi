import { z } from 'zod';
import { defineMessage, defineRegistry } from '../bus/contract';

export const AI_MODEL_ID_PATTERN = '^[a-z0-9][a-z0-9.\\-]{2,63}$';
export const AiTierSchema = z.enum(['FREE', 'PAID', 'NOT_SURE']);
export type AiTier = z.infer<typeof AiTierSchema>;

const AiModelId = z.string().regex(new RegExp(AI_MODEL_ID_PATTERN));

export const AiSettingsSchema = z.strictObject({
  v: z.literal(1),
  enabled: z.boolean(),
  killSwitch: z.boolean(),
  tier: AiTierSchema,
  modelId: AiModelId,
  freeTierWarningVersion: z.string().max(32).nullable(),
  freeTierWarningAckAt: z.iso.datetime().nullable(),
  excludeRawPrices: z.boolean(),
  keyLast4: z.string().max(4).nullable(),
});
export type AiSettings = z.infer<typeof AiSettingsSchema>;

export const AiSetupStatusSchema = z.strictObject({
  settings: AiSettingsSchema,
  hasKey: z.boolean(),
  vaultUnlocked: z.boolean(),
});
export type AiSetupStatus = z.infer<typeof AiSetupStatusSchema>;

const AiEnablePayload = z.strictObject({
  apiKey: z.string().trim().min(1).max(256),
  modelId: AiModelId,
  tier: AiTierSchema,
  freeTierWarningVersion: z.string().min(1).max(32),
  consentConfirmed: z.literal(true),
});
export type AiEnablePayload = z.infer<typeof AiEnablePayload>;

export const aiMessages = defineRegistry({
  'ai.setup.status': defineMessage({
    type: 'ai.setup.status',
    payload: z.strictObject({}),
    response: AiSetupStatusSchema,
    from: ['OPTIONS', 'SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
  'ai.getKey': defineMessage({
    type: 'ai.getKey',
    payload: z.strictObject({}),
    response: z.strictObject({ apiKey: z.string().min(1).max(256) }),
    from: ['SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: true,
  }),
  'ai.setup.enable': defineMessage({
    type: 'ai.setup.enable',
    payload: AiEnablePayload,
    response: AiSetupStatusSchema,
    from: ['OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 15_000,
    sensitive: true,
  }),
  'ai.setup.disable': defineMessage({
    type: 'ai.setup.disable',
    payload: z.strictObject({}),
    response: AiSetupStatusSchema,
    from: ['OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
  'ai.setup.setKillSwitch': defineMessage({
    type: 'ai.setup.setKillSwitch',
    payload: z.strictObject({ enabled: z.boolean() }),
    response: AiSetupStatusSchema,
    from: ['OPTIONS', 'SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 5_000,
    sensitive: false,
  }),
  'ai.setup.removeKey': defineMessage({
    type: 'ai.setup.removeKey',
    payload: z.strictObject({ confirm: z.literal('REMOVE') }),
    response: AiSetupStatusSchema,
    from: ['OPTIONS'],
    to: 'SERVICE_WORKER',
    timeoutMs: 15_000,
    sensitive: false,
  }),
});
