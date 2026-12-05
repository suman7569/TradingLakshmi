import { z } from 'zod';
import aiConfigJson from '../../config/ai.v1.json';
import { AI_MODEL_ID_PATTERN } from '@ocl/shared';

const AiConfigSchema = z.strictObject({
  version: z.literal(1),
  api: z.strictObject({
    baseUrl: z.url({ protocol: /^https$/ }),
    apiVersion: z.string().regex(/^[a-z0-9]+$/),
    generatePath: z.string().startsWith('/'),
    streamPath: z.string().startsWith('/'),
    getModelPath: z.string().startsWith('/'),
    source: z.string().min(1),
    checkedOn: z.iso.date(),
  }),
  model: z.strictObject({
    id: z.string().regex(new RegExp(AI_MODEL_ID_PATTERN)),
    idPattern: z.literal(AI_MODEL_ID_PATTERN),
    source: z.string().min(1),
    checkedOn: z.iso.date(),
  }),
  generation: z.strictObject({
    temperature: z.number().min(0).max(2),
    maxOutputTokens: z.number().int().positive(),
  }),
  freeTierWarning: z.strictObject({
    textVersion: z.string().min(1).max(32),
    termsUrl: z.url({ protocol: /^https$/ }),
    termsEffectiveOn: z.iso.date(),
    checkedOn: z.iso.date(),
  }),
  limits: z.strictObject({
    perDayRequests: z.number().int().positive(),
    perMinuteRequests: z.number().int().positive(),
    perMinuteWindowSeconds: z.number().int().positive(),
    requestDebounceMs: z.number().int().positive(),
    perDayTokens: z.number().int().positive(),
    charsPerTokenEstimate: z.number().int().positive(),
    dayBoundary: z.strictObject({
      timeZone: z.string().min(1),
      resetAt: z.string().regex(/^[0-2][0-9]:[0-5][0-9]$/),
    }),
    maxContextChars: z.number().int().positive(),
    maxQuestionChars: z.number().int().positive(),
    maxHistoryTurns: z.number().int().nonnegative(),
  }),
  cooldown: z.strictObject({
    failuresBeforeCooldown: z.number().int().positive(),
    windowSeconds: z.number().int().positive(),
    cooldownSeconds: z.array(z.number().int().positive()).min(1),
  }),
  guard: z.strictObject({
    mode: z.enum(['warn', 'block']),
    configPath: z.string().min(1),
    adviceRefusalText: z.string().min(1).max(300),
    blockedOutputText: z.string().min(1).max(300),
  }),
  whatChanged: z
    .strictObject({
      windowsMinutes: z.array(z.number().int().positive()).min(1),
      defaultMinutes: z.number().int().positive(),
    })
    .refine((value) => value.windowsMinutes.includes(value.defaultMinutes), {
      message: 'Default what-changed window must be configured.',
    }),
  prompts: z.strictObject({
    version: z.string().regex(/^[a-z0-9.-]{1,20}$/),
    manifestPath: z.string().min(1),
  }),
  disclaimer: z.strictObject({
    textVersion: z.string().min(1).max(32),
    text: z.string().min(1).max(300),
  }),
  timeouts: z.strictObject({
    firstByteMs: z.number().int().positive(),
    idleBetweenChunksMs: z.number().int().positive(),
    totalMs: z.number().int().positive(),
  }),
  retry: z.strictObject({
    maxRetriesBeforeFirstChunk: z.number().int().nonnegative(),
    retryStatuses: z.array(z.number().int().positive()).min(1),
    backoffMs: z.number().int().nonnegative(),
  }),
});

export const AI_CONFIG = AiConfigSchema.parse(aiConfigJson);
