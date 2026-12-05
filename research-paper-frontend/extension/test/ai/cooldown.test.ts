import { describe, expect, it } from 'vitest';
import { AI_CONFIG } from '../../src/config/aiConfig';
import {
  countsTowardAiCooldown,
  isAiCooldownActive,
  normalizeAiCooldown,
  recordAiFailure,
  resetAiCooldown,
} from '../../src/core/ai/cooldown';

describe('AI failure cooldown', () => {
  it('starts cooldown after the configured failure threshold within its time window', () => {
    const start = Date.parse('2026-12-05T09:00:00.000Z');
    const firstDuration = AI_CONFIG.cooldown.cooldownSeconds[0];
    if (firstDuration === undefined) throw new Error('First cooldown duration is required.');
    let cooldown = normalizeAiCooldown(undefined, start);
    for (let index = 0; index < AI_CONFIG.cooldown.failuresBeforeCooldown - 1; index++) {
      cooldown = recordAiFailure(cooldown, start + index * 1000);
    }
    expect(cooldown.until).toBe(0);

    cooldown = recordAiFailure(
      cooldown,
      start + (AI_CONFIG.cooldown.failuresBeforeCooldown - 1) * 1000,
    );
    expect(cooldown.until).toBe(
      start + (AI_CONFIG.cooldown.failuresBeforeCooldown - 1) * 1000 + firstDuration * 1000,
    );
    expect(isAiCooldownActive(cooldown, cooldown.until - 1)).toBe(true);
    expect(isAiCooldownActive(cooldown, cooldown.until)).toBe(false);
  });

  it('escalates cooldowns after repeated failure bursts and resets on success', () => {
    const start = Date.parse('2026-12-05T09:00:00.000Z');
    const firstDuration = AI_CONFIG.cooldown.cooldownSeconds[0];
    const secondDuration = AI_CONFIG.cooldown.cooldownSeconds[1];
    if (firstDuration === undefined || secondDuration === undefined)
      throw new Error('The first two cooldown durations are required.');
    const triggerCooldown = (initial: ReturnType<typeof resetAiCooldown>, at: number) => {
      let next = initial;
      for (let index = 0; index < AI_CONFIG.cooldown.failuresBeforeCooldown; index++)
        next = recordAiFailure(next, at + index * 1000);
      return next;
    };

    const first = triggerCooldown(resetAiCooldown(), start);
    const second = triggerCooldown(first, first.until + 1);
    expect(first.until - start - (AI_CONFIG.cooldown.failuresBeforeCooldown - 1) * 1000).toBe(
      firstDuration * 1000,
    );
    expect(
      second.until - first.until - 1 - (AI_CONFIG.cooldown.failuresBeforeCooldown - 1) * 1000,
    ).toBe(secondDuration * 1000);
    expect(resetAiCooldown()).toEqual({ v: 1, failures: [], until: 0, level: 0 });
  });

  it('counts only retryable provider, transport, and timeout failures', () => {
    expect(countsTowardAiCooldown('AI_QUOTA_EXCEEDED')).toBe(true);
    expect(countsTowardAiCooldown('AI_SERVER_ERROR')).toBe(true);
    expect(countsTowardAiCooldown('AI_SERVICE_BUSY')).toBe(true);
    expect(countsTowardAiCooldown('AI_TIMEOUT')).toBe(true);
    expect(countsTowardAiCooldown('AI_KEY_INVALID')).toBe(false);
    expect(countsTowardAiCooldown('AI_CANCELLED')).toBe(false);
    expect(countsTowardAiCooldown('AI_OUTPUT_BLOCKED')).toBe(false);
  });
});
