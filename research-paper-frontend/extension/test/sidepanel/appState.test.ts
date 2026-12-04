import { describe, expect, it } from 'vitest';
import {
  APP_SCREENS,
  APP_STATES,
  isLiveEligible,
  liveIndicatorText,
  resolveAppState,
  stateEffect,
  type StateFacts,
} from '../../src/shared/appState';

describe('central application state policy', () => {
  it('defines an effect for every state on every documented screen', () => {
    for (const screen of APP_SCREENS) {
      for (const state of APP_STATES) {
        expect(stateEffect(screen, state), `${screen} / ${state}`).toBeTruthy();
      }
    }
  });

  it('uses the documented precedence when multiple global states apply', () => {
    const facts: StateFacts = {
      online: false,
      kite: 'LOCKED',
      market: 'holiday',
      stale: true,
      backend: 'down',
      loading: true,
      empty: true,
      screenError: true,
    };
    expect(resolveAppState(facts)).toBe('offline');
    expect(resolveAppState({ ...facts, online: true })).toBe('vault-locked');
    expect(
      resolveAppState({
        ...facts,
        online: true,
        kite: 'CONNECTED',
        market: 'open',
        stale: false,
        backend: 'ok',
        loading: false,
        empty: false,
        screenError: false,
      }),
    ).toBeNull();
  });

  it('does not let backend or Kite failures disable the other feature area', () => {
    expect(stateEffect('chain', 'backend-down')).toBe('banner');
    expect(stateEffect('kite-wizard', 'backend-down')).toBe('normal');
    expect(stateEffect('account', 'disconnected')).toBe('normal');
  });

  it('marks LIVE only when all three independent conditions are true', () => {
    for (let mask = 0; mask < 8; mask++) {
      const eligibility = {
        websocketConnected: (mask & 1) !== 0,
        marketOpen: (mask & 2) !== 0,
        dataFresh: (mask & 4) !== 0,
      };
      const expected = mask === 7;
      expect(isLiveEligible(eligibility), `combination ${String(mask)}`).toBe(expected);
      expect(liveIndicatorText(eligibility)).toBe(expected ? 'LIVE: ON' : 'LIVE: OFF');
    }
  });
});
