// Step 4.3: Kite connection state machine - every transition, including every illegal one.
// The expected table below is written out independently of src (a second, readable copy of
// KITE_INTEGRATION_DESIGN 4.1 as adapted in ADR-041); the test walks all 7 x 12 pairs.
import { KITE_CONNECTION_STATES, type KiteConnectionState } from '@ocl/shared';
import { describe, expect, it } from 'vitest';
import {
  type ConnectionFacts,
  KITE_CONNECTION_EVENTS,
  type KiteConnectionEvent,
  nextState,
  reconcileEvent,
} from '../../src/core/kite/connectionMachine';

const LEGAL: Record<string, KiteConnectionState> = {
  'NOT_CONFIGURED + CREDENTIALS_SAVED': 'DISCONNECTED',

  'LOCKED + VAULT_UNLOCKED': 'DISCONNECTED',
  'LOCKED + VAULT_RESET': 'NOT_CONFIGURED',

  'DISCONNECTED + VAULT_LOCKED': 'LOCKED',
  'DISCONNECTED + CONNECT_REQUESTED': 'CONNECTING',
  'DISCONNECTED + CREDENTIALS_FORGOTTEN': 'NOT_CONFIGURED',
  'DISCONNECTED + VAULT_RESET': 'NOT_CONFIGURED',

  'CONNECTING + LOGIN_SUCCEEDED': 'CONNECTED',
  'CONNECTING + LOGIN_FAILED': 'DISCONNECTED',
  'CONNECTING + VAULT_LOCKED': 'LOCKED',
  'CONNECTING + VAULT_RESET': 'NOT_CONFIGURED',

  'CONNECTED + SESSION_EXPIRED': 'EXPIRED',
  'CONNECTED + KITE_FAILED': 'ERROR',
  'CONNECTED + DISCONNECT': 'DISCONNECTED',
  'CONNECTED + VAULT_RESET': 'NOT_CONFIGURED',

  'EXPIRED + CONNECT_REQUESTED': 'CONNECTING',
  'EXPIRED + DISCONNECT': 'DISCONNECTED',
  'EXPIRED + VAULT_LOCKED': 'LOCKED',
  'EXPIRED + VAULT_RESET': 'NOT_CONFIGURED',

  'ERROR + KITE_RECOVERED': 'CONNECTED',
  'ERROR + SESSION_EXPIRED': 'EXPIRED',
  'ERROR + DISCONNECT': 'DISCONNECTED',
  'ERROR + VAULT_RESET': 'NOT_CONFIGURED',
};

const ALL_PAIRS: [KiteConnectionState, KiteConnectionEvent][] = KITE_CONNECTION_STATES.flatMap(
  (s) => KITE_CONNECTION_EVENTS.map((e): [KiteConnectionState, KiteConnectionEvent] => [s, e]),
);

describe('state machine: every (state, event) pair', () => {
  it('covers 7 states x 12 events = 84 pairs, 23 legal', () => {
    expect(KITE_CONNECTION_STATES).toHaveLength(7);
    expect(KITE_CONNECTION_EVENTS).toHaveLength(12);
    expect(ALL_PAIRS).toHaveLength(84);
    expect(Object.keys(LEGAL)).toHaveLength(23);
    // every key in the expected table names a real state and event
    for (const key of Object.keys(LEGAL)) {
      const [s, e] = key.split(' + ');
      expect(KITE_CONNECTION_STATES).toContain(s);
      expect(KITE_CONNECTION_EVENTS).toContain(e);
    }
  });

  it.each(ALL_PAIRS.filter(([s, e]) => `${s} + ${e}` in LEGAL))('legal: %s + %s', (s, e) => {
    expect(nextState(s, e)).toBe(LEGAL[`${s} + ${e}`]);
  });

  it.each(ALL_PAIRS.filter(([s, e]) => !(`${s} + ${e}` in LEGAL)))(
    'illegal (refused): %s + %s',
    (s, e) => {
      expect(nextState(s, e)).toBeNull();
    },
  );

  it('key rules hold', () => {
    // A live session is never replaced by a new login without ending it first.
    expect(nextState('CONNECTED', 'CONNECT_REQUESTED')).toBeNull();
    // Locking the vault does not end a Kite session (KITE 2.3).
    expect(nextState('CONNECTED', 'VAULT_LOCKED')).toBeNull();
    expect(nextState('ERROR', 'VAULT_LOCKED')).toBeNull();
    // Keys can only be forgotten after disconnecting.
    expect(nextState('CONNECTED', 'CREDENTIALS_FORGOTTEN')).toBeNull();
    // An ended session can only be resumed by a new login (one click), never silently.
    expect(nextState('EXPIRED', 'KITE_RECOVERED')).toBeNull();
    expect(nextState('EXPIRED', 'LOGIN_SUCCEEDED')).toBeNull();
    // Every state can reach CONNECTED through legal steps (no dead ends except by design).
    const reach = (from: KiteConnectionState, seen = new Set<KiteConnectionState>()): boolean => {
      if (from === 'CONNECTED') return true;
      seen.add(from);
      return KITE_CONNECTION_EVENTS.some((e) => {
        const n = nextState(from, e);
        return n !== null && !seen.has(n) && reach(n, seen);
      });
    };
    for (const s of KITE_CONNECTION_STATES) expect(reach(s), s).toBe(true);
  });
});

describe('reconcileEvent: stored state vs facts (worker restart, auto-lock, missed alarm)', () => {
  const base: ConnectionFacts = {
    configured: true,
    vaultUnlocked: true,
    hasSession: false,
    sessionExpiredByClock: false,
    connectingTimedOut: false,
  };
  const cases: [
    string,
    KiteConnectionState,
    Partial<ConnectionFacts>,
    KiteConnectionEvent | null,
  ][] = [
    ['keys gone while connected', 'CONNECTED', { configured: false }, 'VAULT_RESET'],
    ['keys gone while locked', 'LOCKED', { configured: false }, 'VAULT_RESET'],
    ['not configured stays', 'NOT_CONFIGURED', { configured: false }, null],
    ['keys appeared (wizard)', 'NOT_CONFIGURED', {}, 'CREDENTIALS_SAVED'],
    [
      'token time passed',
      'CONNECTED',
      { hasSession: true, sessionExpiredByClock: true },
      'SESSION_EXPIRED',
    ],
    [
      'token time passed in ERROR',
      'ERROR',
      { hasSession: true, sessionExpiredByClock: true },
      'SESSION_EXPIRED',
    ],
    ['token still valid', 'CONNECTED', { hasSession: true }, null],
    ['token vanished', 'CONNECTED', { hasSession: false }, 'DISCONNECT'],
    [
      'locked vault keeps a live session',
      'CONNECTED',
      { hasSession: true, vaultUnlocked: false },
      null,
    ],
    ['login window abandoned', 'CONNECTING', { connectingTimedOut: true }, 'LOGIN_FAILED'],
    ['login in progress', 'CONNECTING', {}, null],
    ['auto-lock while disconnected', 'DISCONNECTED', { vaultUnlocked: false }, 'VAULT_LOCKED'],
    ['auto-lock while expired', 'EXPIRED', { vaultUnlocked: false }, 'VAULT_LOCKED'],
    ['unlocked elsewhere', 'LOCKED', {}, 'VAULT_UNLOCKED'],
    ['still locked', 'LOCKED', { vaultUnlocked: false }, null],
    ['expired stays expired (no silent retry)', 'EXPIRED', {}, null],
  ];
  it.each(cases)('%s', (_name, state, facts, expected) => {
    const event = reconcileEvent(state, { ...base, ...facts });
    expect(event).toBe(expected);
    // whatever it proposes is itself a legal transition
    if (event !== null) expect(nextState(state, event)).not.toBeNull();
  });
});
