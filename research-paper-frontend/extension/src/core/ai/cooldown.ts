import { z } from 'zod';
import { AI_CONFIG } from '../../config/aiConfig';
import { defineStorageKey, type TypedStorage } from '../storage/chromeStorage';

export const AiCooldownSchema = z.strictObject({
  v: z.literal(1),
  failures: z.array(z.number().int().nonnegative()),
  until: z.number().int().nonnegative(),
  level: z.number().int().nonnegative(),
});
export type AiCooldown = z.infer<typeof AiCooldownSchema>;

export const AI_COOLDOWN_KEY = defineStorageKey('session', 'ai.cooldown', AiCooldownSchema);

export interface AiCooldownRepository {
  read: () => Promise<AiCooldown>;
  save: (cooldown: AiCooldown) => Promise<void>;
}

export const EMPTY_AI_COOLDOWN: AiCooldown = {
  v: 1,
  failures: [],
  until: 0,
  level: 0,
};

export function normalizeAiCooldown(cooldown: AiCooldown | undefined, now: number): AiCooldown {
  const current = cooldown ?? EMPTY_AI_COOLDOWN;
  const windowMs = AI_CONFIG.cooldown.windowSeconds * 1000;
  return {
    ...current,
    failures: current.failures.filter(
      (failureAt) => failureAt <= now && now - failureAt < windowMs,
    ),
    until: current.until > now ? current.until : 0,
  };
}

export function isAiCooldownActive(cooldown: AiCooldown, now: number): boolean {
  return normalizeAiCooldown(cooldown, now).until > now;
}

export function recordAiFailure(cooldown: AiCooldown | undefined, now: number): AiCooldown {
  const current = normalizeAiCooldown(cooldown, now);
  if (current.until > now) return current;

  const failures = [...current.failures, now];
  if (failures.length < AI_CONFIG.cooldown.failuresBeforeCooldown) return { ...current, failures };

  const level = Math.min(current.level, AI_CONFIG.cooldown.cooldownSeconds.length - 1);
  const cooldownSeconds = AI_CONFIG.cooldown.cooldownSeconds[level];
  if (cooldownSeconds === undefined) return { ...current, failures };

  return {
    v: 1,
    failures: [],
    until: now + cooldownSeconds * 1000,
    level: Math.min(level + 1, AI_CONFIG.cooldown.cooldownSeconds.length - 1),
  };
}

export function resetAiCooldown(): AiCooldown {
  return { ...EMPTY_AI_COOLDOWN };
}

export function countsTowardAiCooldown(code: string): boolean {
  return [
    'AI_QUOTA_EXCEEDED',
    'AI_SERVER_ERROR',
    'AI_SERVICE_BUSY',
    'AI_SERVER_TIMEOUT',
    'AI_NETWORK_ERROR',
    'AI_TIMEOUT',
  ].includes(code);
}

export function createAiCooldownRepository(
  storage: Pick<TypedStorage, 'get' | 'set'>,
  now: () => number = Date.now,
): AiCooldownRepository {
  return {
    async read() {
      return normalizeAiCooldown(await storage.get(AI_COOLDOWN_KEY), now());
    },
    save(cooldown) {
      return storage.set(AI_COOLDOWN_KEY, AiCooldownSchema.parse(cooldown));
    },
  };
}
