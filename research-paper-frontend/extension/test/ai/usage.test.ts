import { describe, expect, it } from 'vitest';
import { AI_CONFIG } from '../../src/config/aiConfig';
import type { GeminiGenerateContentRequest } from '../../src/core/ai/geminiClient';
import {
  AI_USAGE_KEY,
  checkAiUsageLimit,
  createAiUsageRepository,
  estimateAiRequestTokens,
  isAiRequestDebounced,
  normalizeAiUsage,
  recordAiUsage,
} from '../../src/core/ai/usage';
import { createTypedStorage } from '../../src/core/storage/chromeStorage';
import { fakeStorageAreas } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';

describe('AI usage meter', () => {
  it('resets at the configured Asia/Kolkata day boundary and prunes the minute window', () => {
    const beforeMidnight = Date.parse('2026-12-05T18:29:00.000Z');
    const nextDay = Date.parse('2026-12-05T18:30:00.000Z');
    const stored = {
      v: 1 as const,
      day: '2026-12-05',
      requests: 2,
      tokensActual: 100,
      tokensEstimated: 40,
      minuteWindow: [beforeMidnight - AI_CONFIG.limits.perMinuteWindowSeconds * 1000],
    };

    expect(normalizeAiUsage(stored, beforeMidnight).minuteWindow).toEqual([]);
    expect(normalizeAiUsage(stored, nextDay)).toEqual({
      v: 1,
      day: '2026-12-06',
      requests: 0,
      tokensActual: 0,
      tokensEstimated: 0,
      minuteWindow: [],
    });
  });

  it('persists zeroed counters when the configured usage day changes', async () => {
    const areas = fakeStorageAreas();
    const { logger } = captureLogger();
    const storage = createTypedStorage(areas, logger);
    const beforeMidnight = Date.parse('2026-12-05T18:29:00.000Z');
    const afterMidnight = Date.parse('2026-12-05T18:30:00.000Z');
    await storage.set(AI_USAGE_KEY, {
      v: 1,
      day: '2026-12-05',
      requests: 9,
      tokensActual: 900,
      tokensEstimated: 100,
      minuteWindow: [beforeMidnight],
    });
    const repository = createAiUsageRepository(storage, () => afterMidnight);
    const nextDay = await repository.read();

    expect(nextDay).toEqual({
      v: 1,
      day: '2026-12-06',
      requests: 0,
      tokensActual: 0,
      tokensEstimated: 0,
      minuteWindow: [],
    });
    expect(await storage.get(AI_USAGE_KEY)).toEqual(nextDay);
  });

  it('estimates input plus configured output and reports every configured cap', () => {
    const request: GeminiGenerateContentRequest = {
      systemInstruction: { parts: [{ text: 'abcd' }] },
      contents: [{ parts: [{ text: 'efgh' }] }],
    };
    const estimate = estimateAiRequestTokens(request);
    expect(estimate).toBe(
      Math.ceil(8 / AI_CONFIG.limits.charsPerTokenEstimate) + AI_CONFIG.generation.maxOutputTokens,
    );

    const now = Date.parse('2026-12-05T09:00:00.000Z');
    const base = normalizeAiUsage(undefined, now);
    expect(
      checkAiUsageLimit({ ...base, requests: AI_CONFIG.limits.perDayRequests }, estimate),
    ).toBe('daily-requests');
    expect(
      checkAiUsageLimit(
        {
          ...base,
          minuteWindow: Array.from({ length: AI_CONFIG.limits.perMinuteRequests }, () => now),
        },
        estimate,
      ),
    ).toBe('per-minute');
    expect(
      checkAiUsageLimit({ ...base, tokensActual: AI_CONFIG.limits.perDayTokens }, estimate),
    ).toBe('daily-tokens');
  });

  it('allows the exact daily cap boundary and rejects the next request or token', () => {
    const now = Date.parse('2026-12-05T09:00:00.000Z');
    const base = normalizeAiUsage(undefined, now);
    const estimate = 123;

    expect(
      checkAiUsageLimit({ ...base, requests: AI_CONFIG.limits.perDayRequests - 1 }, estimate),
    ).toBeNull();
    expect(
      checkAiUsageLimit({ ...base, requests: AI_CONFIG.limits.perDayRequests }, estimate),
    ).toBe('daily-requests');
    expect(
      checkAiUsageLimit(
        { ...base, tokensActual: AI_CONFIG.limits.perDayTokens - estimate },
        estimate,
      ),
    ).toBeNull();
    expect(
      checkAiUsageLimit(
        { ...base, tokensActual: AI_CONFIG.limits.perDayTokens - estimate + 1 },
        estimate,
      ),
    ).toBe('daily-tokens');
  });

  it('debounces duplicate request submissions at the configured interval', () => {
    const submittedAt = Date.parse('2026-12-05T09:00:00.000Z');
    expect(
      isAiRequestDebounced(submittedAt, submittedAt + AI_CONFIG.limits.requestDebounceMs - 1),
    ).toBe(true);
    expect(
      isAiRequestDebounced(submittedAt, submittedAt + AI_CONFIG.limits.requestDebounceMs),
    ).toBe(false);
    expect(isAiRequestDebounced(submittedAt, submittedAt - 1)).toBe(false);
  });

  it('records actual usage when present and falls back to the estimate otherwise', () => {
    const now = Date.parse('2026-12-05T09:00:00.000Z');
    const base = normalizeAiUsage(undefined, now);
    expect(recordAiUsage(base, now, 900, 123)).toMatchObject({
      requests: 1,
      tokensActual: 123,
      tokensEstimated: 0,
      minuteWindow: [now],
    });
    expect(recordAiUsage(base, now, 900)).toMatchObject({
      requests: 1,
      tokensActual: 0,
      tokensEstimated: 900,
    });
  });
});
