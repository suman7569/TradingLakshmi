import { z } from 'zod';
import { AI_CONFIG } from '../../config/aiConfig';
import { defineStorageKey, type TypedStorage } from '../storage/chromeStorage';
import type { GeminiGenerateContentRequest } from './geminiClient';

export const AiUsageSchema = z.strictObject({
  v: z.literal(1),
  day: z.iso.date(),
  requests: z.number().int().nonnegative(),
  tokensActual: z.number().int().nonnegative(),
  tokensEstimated: z.number().int().nonnegative(),
  minuteWindow: z.array(z.number().int().nonnegative()),
});
export type AiUsage = z.infer<typeof AiUsageSchema>;

export const AI_USAGE_KEY = defineStorageKey('local', 'ai.usage', AiUsageSchema);

export type AiUsageLimit = 'daily-requests' | 'per-minute' | 'daily-tokens';

export interface AiUsageRepository {
  read(): Promise<AiUsage>;
  save(usage: AiUsage): Promise<void>;
}

export function isAiRequestDebounced(lastRequestAt: number | null, now: number): boolean {
  return (
    lastRequestAt !== null &&
    now >= lastRequestAt &&
    now - lastRequestAt < AI_CONFIG.limits.requestDebounceMs
  );
}

function usageDay(now: number): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: AI_CONFIG.limits.dayBoundary.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (year === undefined || month === undefined || day === undefined)
    throw new Error('Could not determine the configured AI usage day.');
  return `${year}-${month}-${day}`;
}

export function normalizeAiUsage(usage: AiUsage | undefined, now: number): AiUsage {
  const day = usageDay(now);
  if (usage?.day !== day) {
    return {
      v: 1,
      day,
      requests: 0,
      tokensActual: 0,
      tokensEstimated: 0,
      minuteWindow: [],
    };
  }
  const windowMs = AI_CONFIG.limits.perMinuteWindowSeconds * 1000;
  const minuteWindow = usage.minuteWindow.filter(
    (timestamp) => timestamp <= now && now - timestamp < windowMs,
  );
  return { ...usage, minuteWindow };
}

export function createAiUsageRepository(
  storage: Pick<TypedStorage, 'get' | 'set'>,
  now: () => number = Date.now,
): AiUsageRepository {
  return {
    async read() {
      const stored = await storage.get(AI_USAGE_KEY);
      const normalized = normalizeAiUsage(stored, now());
      if (stored?.day !== normalized.day) await storage.set(AI_USAGE_KEY, normalized);
      return normalized;
    },
    save(usage) {
      return storage.set(AI_USAGE_KEY, AiUsageSchema.parse(usage));
    },
  };
}

export function estimateAiRequestTokens(request: GeminiGenerateContentRequest): number {
  const requestText = [
    ...(request.systemInstruction?.parts.map((part) => part.text) ?? []),
    ...request.contents.flatMap((content) => content.parts.map((part) => part.text)),
  ].join('');
  return (
    Math.ceil(requestText.length / AI_CONFIG.limits.charsPerTokenEstimate) +
    AI_CONFIG.generation.maxOutputTokens
  );
}

export function checkAiUsageLimit(usage: AiUsage, estimatedTokens: number): AiUsageLimit | null {
  if (usage.requests >= AI_CONFIG.limits.perDayRequests) return 'daily-requests';
  if (usage.minuteWindow.length >= AI_CONFIG.limits.perMinuteRequests) return 'per-minute';
  if (usage.tokensActual + usage.tokensEstimated + estimatedTokens > AI_CONFIG.limits.perDayTokens)
    return 'daily-tokens';
  return null;
}

export function recordAiUsage(
  usage: AiUsage,
  now: number,
  estimatedTokens: number,
  actualTokens?: number,
): AiUsage {
  const current = normalizeAiUsage(usage, now);
  return AiUsageSchema.parse({
    ...current,
    requests: current.requests + 1,
    tokensActual: current.tokensActual + (actualTokens ?? 0),
    tokensEstimated: current.tokensEstimated + (actualTokens === undefined ? estimatedTokens : 0),
    minuteWindow: [...current.minuteWindow, now],
  });
}
