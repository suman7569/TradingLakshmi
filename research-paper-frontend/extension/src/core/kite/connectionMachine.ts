// Kite connection state machine (Step 4.3; KITE_INTEGRATION_DESIGN 4.1, ADR-041). Pure: no chrome,
// no clock, no I/O - the service in kiteConnection.ts applies it and persists the result.
//
// Spring analogy: like a Spring Statemachine configuration reduced to one lookup table - every
// allowed (state, event) pair is listed; anything not listed is an illegal transition.
import type { KiteConnectionState } from '@ocl/shared';

export type KiteConnectionEvent =
  /** The setup wizard saved the Kite keys into a new (unlocked) vault. */
  | 'CREDENTIALS_SAVED'
  | 'VAULT_LOCKED'
  | 'VAULT_UNLOCKED'
  /** The user clicked Connect / Reconnect. */
  | 'CONNECT_REQUESTED'
  | 'LOGIN_SUCCEEDED'
  /** Login window closed, redirect rejected, token exchange failed, or it took too long. */
  | 'LOGIN_FAILED'
  /** TokenException / HTTP 403, or the daily expiry time passed (KITE 4.2). */
  | 'SESSION_EXPIRED'
  /** Unexpected Kite / parse error while connected (KITE 5.4). */
  | 'KITE_FAILED'
  /** A later Kite call worked again. */
  | 'KITE_RECOVERED'
  | 'DISCONNECT'
  /** The user removed the Kite keys from the vault (after disconnecting). */
  | 'CREDENTIALS_FORGOTTEN'
  /** The vault or the Kite keys are gone (vault reset, storage cleared). */
  | 'VAULT_RESET';

export const KITE_CONNECTION_EVENTS: readonly KiteConnectionEvent[] = [
  'CREDENTIALS_SAVED',
  'VAULT_LOCKED',
  'VAULT_UNLOCKED',
  'CONNECT_REQUESTED',
  'LOGIN_SUCCEEDED',
  'LOGIN_FAILED',
  'SESSION_EXPIRED',
  'KITE_FAILED',
  'KITE_RECOVERED',
  'DISCONNECT',
  'CREDENTIALS_FORGOTTEN',
  'VAULT_RESET',
];

type Table = Readonly<
  Record<KiteConnectionState, Readonly<Partial<Record<KiteConnectionEvent, KiteConnectionState>>>>
>;

/**
 * The only allowed transitions. Notes:
 * - Locking the vault does NOT end a Kite session (KITE 2.3): CONNECTED / ERROR ignore VAULT_LOCKED
 *   (the status carries vaultUnlocked=false instead).
 * - CONNECTED -> CONNECTING is illegal: a new login needs Disconnect first (or the session to end).
 * - Forgetting the keys needs DISCONNECTED first (the service disconnects, then forgets).
 */
export const TRANSITIONS: Table = {
  NOT_CONFIGURED: { CREDENTIALS_SAVED: 'DISCONNECTED' },
  LOCKED: { VAULT_UNLOCKED: 'DISCONNECTED', VAULT_RESET: 'NOT_CONFIGURED' },
  DISCONNECTED: {
    VAULT_LOCKED: 'LOCKED',
    CONNECT_REQUESTED: 'CONNECTING',
    CREDENTIALS_FORGOTTEN: 'NOT_CONFIGURED',
    VAULT_RESET: 'NOT_CONFIGURED',
  },
  CONNECTING: {
    LOGIN_SUCCEEDED: 'CONNECTED',
    LOGIN_FAILED: 'DISCONNECTED',
    VAULT_LOCKED: 'LOCKED',
    VAULT_RESET: 'NOT_CONFIGURED',
  },
  CONNECTED: {
    SESSION_EXPIRED: 'EXPIRED',
    KITE_FAILED: 'ERROR',
    DISCONNECT: 'DISCONNECTED',
    VAULT_RESET: 'NOT_CONFIGURED',
  },
  EXPIRED: {
    CONNECT_REQUESTED: 'CONNECTING',
    DISCONNECT: 'DISCONNECTED',
    VAULT_LOCKED: 'LOCKED',
    VAULT_RESET: 'NOT_CONFIGURED',
  },
  ERROR: {
    KITE_RECOVERED: 'CONNECTED',
    SESSION_EXPIRED: 'EXPIRED',
    DISCONNECT: 'DISCONNECTED',
    VAULT_RESET: 'NOT_CONFIGURED',
  },
};

/** Next state, or null when the event is not allowed in this state. */
export function nextState(
  state: KiteConnectionState,
  event: KiteConnectionEvent,
): KiteConnectionState | null {
  return TRANSITIONS[state][event] ?? null;
}

/** States in which a Kite access token may exist (live data may flow). */
export const SESSION_STATES: ReadonlySet<KiteConnectionState> = new Set(['CONNECTED', 'ERROR']);

/** What the service worker knows when it (re)starts or is asked for the status. */
export interface ConnectionFacts {
  /** Vault exists AND holds the Kite keys. */
  configured: boolean;
  vaultUnlocked: boolean;
  /** storage.session holds an access token. */
  hasSession: boolean;
  /** The daily expiry time of that token has passed. */
  sessionExpiredByClock: boolean;
  /** CONNECTING for longer than the login state is valid (the side panel went away). */
  connectingTimedOut: boolean;
}

/**
 * Events that bring a stored state in line with the facts (e.g. after a browser restart, a vault
 * auto-lock, or an expiry that happened while the worker was asleep). Applied one at a time
 * through nextState, so reconciliation can never make an illegal jump.
 */
export function reconcileEvent(
  state: KiteConnectionState,
  facts: ConnectionFacts,
): KiteConnectionEvent | null {
  if (!facts.configured) return state === 'NOT_CONFIGURED' ? null : 'VAULT_RESET';
  if (state === 'NOT_CONFIGURED') return 'CREDENTIALS_SAVED';
  if (SESSION_STATES.has(state)) {
    if (!facts.hasSession) return 'DISCONNECT';
    if (facts.sessionExpiredByClock) return 'SESSION_EXPIRED';
    return null;
  }
  if (state === 'CONNECTING' && facts.connectingTimedOut) return 'LOGIN_FAILED';
  if (state === 'LOCKED') return facts.vaultUnlocked ? 'VAULT_UNLOCKED' : null;
  if (!facts.vaultUnlocked && (state === 'DISCONNECTED' || state === 'EXPIRED'))
    return 'VAULT_LOCKED';
  return null;
}
