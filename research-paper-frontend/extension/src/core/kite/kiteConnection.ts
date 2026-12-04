// Kite connection lifecycle in the service worker (Step 4.3; KITE_INTEGRATION_DESIGN 3.4, 4, ADR-041).
// Applies the pure state machine (connectionMachine.ts), persists the status in storage.session
// 'kite.status', and performs the side effects of each transition:
// - EXPIRED (TokenException/403 or the daily expiry time): stop live data, drop the access token,
//   keep the user id for "Reconnect as ...", mark data stale. Never retries, never opens a login
//   window by itself (KITE 4.2 rule 6).
// - Disconnect: local removal first, then ONE DELETE /session/token attempt (KITE-06).
// - Forget: disconnect, then remove the Kite keys from the vault (KITE-07).
// Every operation runs one at a time (alarm, pages and login can race in the worker).
import {
  AppError,
  type KiteConnectionState,
  type KiteStatus,
  KiteConnectionState as KiteConnectionStateSchema,
  KiteStatusReason,
  type Logger,
} from '@ocl/shared';
import { z } from 'zod';
import { defineStorageKey, type TypedStorage } from '../storage/chromeStorage';
import type { Vault } from '../vault/vault';
import {
  type ConnectionFacts,
  type KiteConnectionEvent,
  nextState,
  reconcileEvent,
  SESSION_STATES,
} from './connectionMachine';
import type { KiteClient } from './kiteClient';
import { KITE_LOGIN_STATE_KEY, KITE_SESSION_KEY, maskKiteUserId } from './kiteLogin';
import { isKiteServiceFault } from './rest/errorMap';
import { nextDailyExpiry } from './sessionExpiry';

/** storage.session 'kite.status' (DATA_DESIGN 4.1 memory-only area; cleared on browser restart). */
export const KITE_STATUS_KEY = defineStorageKey(
  'session',
  'kite.status',
  z.strictObject({
    v: z.literal(1),
    state: KiteConnectionStateSchema,
    since: z.int().nonnegative(),
    kiteUserId: z.string().min(1).max(32).nullable(),
    shortName: z.string().max(100).nullable(),
    expiresAt: z.int().nonnegative().nullable(),
    staleSince: z.int().nonnegative().nullable(),
    reason: KiteStatusReason.nullable(),
  }),
);
type StatusRecord = z.infer<typeof KITE_STATUS_KEY.schema>;

/** The live-data pipeline (offscreen WebSocket, Phase 5) - stopped when the session ends. */
export interface LiveDataControl {
  stop(reason: 'EXPIRED' | 'DISCONNECTED'): Promise<void>;
}

/**
 * Step 4.3 gap (reported): no WebSocket or poller exists before Phase 5, so there is nothing to
 * stop yet. Step 5.x replaces this with the offscreen WebSocket control; the call sites and the
 * tests (spy) are already in place.
 */
export const NO_LIVE_DATA_YET: LiveDataControl = { stop: () => Promise.resolve() };

/** Shows the status outside the pages (extension badge). */
export interface StatusIndicator {
  show(status: KiteStatus): Promise<void>;
}

/** One-shot timer that survives the worker being stopped (chrome.alarms in production). */
export interface ExpiryAlarm {
  schedule(at: number): Promise<void>;
  clear(): Promise<void>;
}

export interface KiteConnectionDeps {
  vault: Vault;
  storage: TypedStorage;
  client: Pick<KiteClient, 'getProfile' | 'invalidateToken'>;
  config: { expiresAtLocal: string; timeZone: string; loginStateTtlSeconds: number };
  logger: Logger;
  liveData: LiveDataControl;
  indicator: StatusIndicator;
  alarm: ExpiryAlarm;
  clock?: () => number;
}

export interface DisconnectResult {
  status: KiteStatus;
  remote: 'INVALIDATED' | 'FAILED' | 'NOT_NEEDED';
}

const EMPTY: Omit<StatusRecord, 'state' | 'since'> = {
  v: 1,
  kiteUserId: null,
  shortName: null,
  expiresAt: null,
  staleSince: null,
  reason: null,
};

export function createKiteConnectionService(deps: KiteConnectionDeps) {
  const { vault, storage, client, config, logger, liveData, indicator, alarm } = deps;
  const clock = deps.clock ?? Date.now;

  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const run = queue.then(operation, operation);
    queue = run.catch(() => undefined);
    return run;
  };

  const expiryFor = (loginAt: number): number =>
    nextDailyExpiry(loginAt, config.expiresAtLocal, config.timeZone);

  /** The single place a state changes: illegal transitions are refused (and logged). */
  const apply = (
    record: StatusRecord,
    event: KiteConnectionEvent,
    patch: Partial<Omit<StatusRecord, 'v' | 'state' | 'since'>> = {},
  ): StatusRecord => {
    const next = nextState(record.state, event);
    if (next === null) {
      logger.warn('kite: illegal transition refused', { state: record.state, event });
      throw new AppError('KITE_STATE_CONFLICT', { safeDetails: { state: record.state, event } });
    }
    logger.info('kite: state change', { from: record.state, event, to: next });
    return { ...record, ...patch, state: next, since: clock() };
  };

  const view = (record: StatusRecord, vaultUnlocked: boolean): KiteStatus => ({
    state: record.state,
    since: record.since,
    userIdMasked: record.kiteUserId === null ? null : maskKiteUserId(record.kiteUserId),
    shortName: record.shortName,
    vaultUnlocked,
    expiresAt: record.state === 'CONNECTED' ? record.expiresAt : null,
    staleSince: record.staleSince,
    reason: record.reason,
  });

  /** Best-effort DELETE /session/token for a token we are discarding (review K-3). */
  const invalidateQuietly = async (apiKey: string, accessToken: string): Promise<void> => {
    try {
      await client.invalidateToken(apiKey, accessToken);
    } catch (error: unknown) {
      logger.warn('kite: could not invalidate a discarded token', {
        code: AppError.from(error).code,
      });
    }
  };

  /** Ends the Kite session locally (live data stopped, token dropped, alarm cleared). */
  const dropSession = async (why: 'EXPIRED' | 'DISCONNECTED'): Promise<void> => {
    await liveData.stop(why);
    await storage.remove(KITE_SESSION_KEY);
    await alarm.clear();
  };

  const facts = async (record: StatusRecord): Promise<ConnectionFacts> => {
    const v = await vault.status();
    const configured = v.exists && (await vault.hasSecret('kite'));
    const session = await storage.get(KITE_SESSION_KEY);
    const now = clock();
    return {
      configured,
      vaultUnlocked: v.unlocked,
      hasSession: session !== undefined,
      sessionExpiredByClock:
        session !== undefined && now >= (record.expiresAt ?? expiryFor(session.loginAt)),
      connectingTimedOut:
        record.state === 'CONNECTING' && now - record.since > config.loginStateTtlSeconds * 1000,
    };
  };

  /** Stored record, or the initial one derived from storage (first start / browser restart). */
  const load = async (): Promise<StatusRecord> => {
    const stored = await storage.get(KITE_STATUS_KEY);
    if (stored !== undefined) return stored;
    // A session without a status record = logged in by Step 4.2 code before this record existed.
    const session = await storage.get(KITE_SESSION_KEY);
    if (session !== undefined && (await vault.hasSecret('kite')))
      return {
        ...EMPTY,
        state: 'CONNECTED',
        since: session.loginAt,
        kiteUserId: session.kiteUserId,
        expiresAt: expiryFor(session.loginAt),
      };
    return { ...EMPTY, state: 'NOT_CONFIGURED', since: clock() };
  };

  const save = async (
    before: StatusRecord | undefined,
    record: StatusRecord,
    vaultUnlocked: boolean,
  ): Promise<KiteStatus> => {
    if (before === undefined || JSON.stringify(before) !== JSON.stringify(record))
      await storage.set(KITE_STATUS_KEY, record);
    const status = view(record, vaultUnlocked);
    try {
      await indicator.show(status);
    } catch (error: unknown) {
      logger.warn('kite: status indicator failed', { error }); // cosmetic, never blocks
    }
    return status;
  };

  /** Brings the stored state in line with the facts, one legal transition at a time. */
  const reconcile = async (): Promise<{ record: StatusRecord; vaultUnlocked: boolean }> => {
    const stored = await storage.get(KITE_STATUS_KEY);
    let record = stored ?? (await load());
    let f = await facts(record);
    for (let i = 0; i < 6; i++) {
      const event = reconcileEvent(record.state, f);
      if (event === null) break;
      if (event === 'SESSION_EXPIRED') {
        await dropSession('EXPIRED');
        record = apply(record, event, { reason: 'DAILY_EXPIRY', staleSince: clock() });
      } else if (event === 'VAULT_RESET') {
        await storage.remove(KITE_SESSION_KEY, KITE_LOGIN_STATE_KEY);
        await alarm.clear();
        record = { ...apply(record, event), ...EMPTY };
      } else if (event === 'DISCONNECT') {
        // The token vanished underneath us (storage cleared): nothing to invalidate.
        await alarm.clear();
        record = apply(record, event, { staleSince: record.staleSince ?? clock() });
      } else if (event === 'LOGIN_FAILED') {
        await storage.remove(KITE_LOGIN_STATE_KEY);
        record = apply(record, event, { reason: 'LOGIN_FAILED' });
      } else {
        record = apply(record, event);
      }
      f = await facts(record);
    }
    // Review K-1: a token may only exist in CONNECTED / ERROR (or briefly while CONNECTING).
    // Anything else is an orphan from an interrupted login: remove it.
    if (f.hasSession && !SESSION_STATES.has(record.state) && record.state !== 'CONNECTING') {
      const orphan = await storage.get(KITE_SESSION_KEY);
      await storage.remove(KITE_SESSION_KEY);
      logger.warn('kite: orphan session removed', { state: record.state });
      if (orphan !== undefined) await invalidateQuietly(orphan.apiKey, orphan.accessToken);
      f = await facts(record);
    }
    if (record.state === 'CONNECTED' && record.expiresAt !== null)
      await alarm.schedule(record.expiresAt);
    await save(stored, record, f.vaultUnlocked);
    return { record, vaultUnlocked: f.vaultUnlocked };
  };

  const persist = async (record: StatusRecord): Promise<KiteStatus> => {
    const v = await vault.status();
    return save(undefined, record, v.unlocked);
  };

  /** Idempotent: a second expiry signal for an already ended session changes nothing. */
  const expireLocked = async (
    record: StatusRecord,
    reason: 'TOKEN_REJECTED' | 'DAILY_EXPIRY',
  ): Promise<StatusRecord> => {
    if (!SESSION_STATES.has(record.state)) return record;
    await dropSession('EXPIRED');
    logger.info('kite: session ended', { reason });
    return apply(record, 'SESSION_EXPIRED', { reason, staleSince: clock() });
  };

  const disconnectLocked = async (
    record: StatusRecord,
  ): Promise<{ record: StatusRecord; remote: DisconnectResult['remote'] }> => {
    if (record.state === 'DISCONNECTED') return { record, remote: 'NOT_NEEDED' };
    if (!SESSION_STATES.has(record.state) && record.state !== 'EXPIRED')
      throw new AppError('KITE_STATE_CONFLICT', {
        safeDetails: { state: record.state, event: 'DISCONNECT' },
      });
    const session = await storage.get(KITE_SESSION_KEY);
    // KITE 3.4: local removal FIRST - the user is disconnected even if Kite cannot be reached.
    await dropSession('DISCONNECTED');
    const next = apply(record, 'DISCONNECT', {
      reason: 'USER_DISCONNECTED',
      staleSince: record.staleSince ?? clock(),
    });
    await persist(next);
    if (session === undefined) return { record: next, remote: 'NOT_NEEDED' };
    try {
      await client.invalidateToken(session.apiKey, session.accessToken);
      return { record: next, remote: 'INVALIDATED' };
    } catch (error: unknown) {
      // An already dead token is the goal anyway.
      if (error instanceof AppError && error.code === 'KITE_SESSION_EXPIRED')
        return { record: next, remote: 'INVALIDATED' };
      logger.warn('kite: remote invalidation failed', { code: AppError.from(error).code });
      return { record: next, remote: 'FAILED' };
    }
  };

  const requireSessionRecord = async (): Promise<StatusRecord> => {
    const { record } = await reconcile();
    if (!SESSION_STATES.has(record.state))
      throw new AppError('KITE_STATE_CONFLICT', { safeDetails: { state: record.state } });
    return record;
  };

  return {
    /**
     * Review K-1: credentials for REST calls ONLY while the state machine says a session exists
     * (CONNECTED / ERROR). Read-only and cheap (no reconcile) - called before every Kite request.
     */
    activeSession: async (): Promise<{
      apiKey: string;
      accessToken: string;
      /** Identifies the session (review K-5: errors from an older session are ignored). */
      loginAt: number;
    } | null> => {
      const record = await storage.get(KITE_STATUS_KEY);
      if (record === undefined || !SESSION_STATES.has(record.state)) return null;
      const session = await storage.get(KITE_SESSION_KEY);
      return session === undefined
        ? null
        : { apiKey: session.apiKey, accessToken: session.accessToken, loginAt: session.loginAt };
    },

    status: (): Promise<KiteStatus> =>
      serial(async () => {
        const { record, vaultUnlocked } = await reconcile();
        return view(record, vaultUnlocked);
      }),

    /** Click on Connect / Reconnect (before the login URL is built). */
    beginConnect: (): Promise<KiteStatus> =>
      serial(async () => {
        const { record } = await reconcile();
        if (record.state === 'NOT_CONFIGURED') throw new AppError('KITE_NOT_SET_UP');
        if (record.state === 'LOCKED') throw new AppError('VAULT_LOCKED');
        // A second click while a login window is open restarts the attempt (same state).
        const next =
          record.state === 'CONNECTING'
            ? { ...record, since: clock() }
            : apply(record, 'CONNECT_REQUESTED', { reason: null });
        return persist(next);
      }),

    /** After kiteLogin.complete() stored the session. */
    loginSucceeded: (shortName: string | null): Promise<KiteStatus> =>
      serial(async () => {
        const record = (await storage.get(KITE_STATUS_KEY)) ?? (await load());
        const session = await storage.get(KITE_SESSION_KEY);
        if (session === undefined) throw new AppError('KITE_LOGIN_FAILED');
        const expiresAt = expiryFor(session.loginAt);
        try {
          const next = apply(record, 'LOGIN_SUCCEEDED', {
            kiteUserId: session.kiteUserId,
            shortName,
            expiresAt,
            staleSince: null,
            reason: null,
          });
          await alarm.schedule(expiresAt);
          return await persist(next);
        } catch (error: unknown) {
          // Review K-1/K-3: ANY failure to commit (attempt timed out / cancelled meanwhile,
          // alarm or storage error) leaves no token behind - locally removed AND ended at Kite.
          await storage.remove(KITE_SESSION_KEY);
          await invalidateQuietly(session.apiKey, session.accessToken);
          throw error;
        }
      }),

    /** Login window closed / redirect rejected / exchange failed. No-op unless CONNECTING. */
    loginFailed: (): Promise<KiteStatus> =>
      serial(async () => {
        const record = (await storage.get(KITE_STATUS_KEY)) ?? (await load());
        await storage.remove(KITE_LOGIN_STATE_KEY);
        if (record.state !== 'CONNECTING') return persist(record);
        return persist(apply(record, 'LOGIN_FAILED', { reason: 'LOGIN_FAILED' }));
      }),

    /** Every Kite REST error passes through here (KITE 5.4): 403 TokenException -> EXPIRED. */
    reportKiteError: (error: unknown): Promise<KiteStatus> =>
      serial(async () => {
        const { record } = await reconcile();
        const e = AppError.from(error);
        let next = record;
        if (e.code === 'KITE_SESSION_EXPIRED') next = await expireLocked(record, 'TOKEN_REJECTED');
        else if (isKiteServiceFault(e.code) && record.state === 'CONNECTED')
          next = apply(record, 'KITE_FAILED', { reason: 'KITE_ERROR' });
        // Network trouble (KITE_UNAVAILABLE) is not a Kite verdict on the session: state kept.
        return persist(next);
      }),

    /** A Kite call succeeded: ERROR -> CONNECTED. */
    reportKiteOk: (): Promise<KiteStatus | null> =>
      serial(async () => {
        // Called after every successful Kite call (Step 4.4 observer): only ERROR needs work.
        const stored = await storage.get(KITE_STATUS_KEY);
        if (stored?.state !== 'ERROR') return null;
        const { record } = await reconcile();
        return persist(
          record.state === 'ERROR' ? apply(record, 'KITE_RECOVERED', { reason: null }) : record,
        );
      }),

    /** chrome.alarms fired (the worker may have been asleep; the clock decides). */
    onExpiryAlarm: (): Promise<KiteStatus> =>
      serial(async () => {
        const { record, vaultUnlocked } = await reconcile(); // expires it when the time has come
        return view(record, vaultUnlocked);
      }),

    /** "Check connection" (KITE 3.5): GET /user/profile with the current token. */
    checkConnection: (): Promise<KiteStatus> =>
      serial(async () => {
        const record = await requireSessionRecord();
        const session = await storage.get(KITE_SESSION_KEY);
        if (session === undefined) throw new AppError('KITE_STATE_CONFLICT');
        let next: StatusRecord;
        try {
          const profile = await client.getProfile(session.apiKey, session.accessToken);
          if (profile.user_id !== session.kiteUserId) {
            // Another Kite account behind the same token cannot happen; treat as a Kite error.
            next = record.state === 'CONNECTED' ? apply(record, 'KITE_FAILED') : record;
          } else {
            next =
              record.state === 'ERROR' ? apply(record, 'KITE_RECOVERED', { reason: null }) : record;
          }
        } catch (error: unknown) {
          const e = AppError.from(error);
          if (e.code === 'KITE_SESSION_EXPIRED')
            next = await expireLocked(record, 'TOKEN_REJECTED');
          else if (isKiteServiceFault(e.code) && record.state === 'CONNECTED')
            next = apply(record, 'KITE_FAILED', { reason: 'KITE_ERROR' });
          else throw e; // network trouble: shown to the user, state kept
        }
        return persist(next);
      }),

    disconnect: (): Promise<DisconnectResult> =>
      serial(async () => {
        const { record, vaultUnlocked } = await reconcile();
        const result = await disconnectLocked(record);
        return { status: view(result.record, vaultUnlocked), remote: result.remote };
      }),

    /** KITE-07: confirmed in the UI; needs an unlocked vault (like any change to the vault). */
    forget: (): Promise<KiteStatus> =>
      serial(async () => {
        let { record } = await reconcile();
        if (record.state === 'NOT_CONFIGURED') return persist(record);
        const v = await vault.status();
        if (!v.unlocked) throw new AppError('VAULT_LOCKED');
        if (record.state === 'CONNECTING') {
          await storage.remove(KITE_LOGIN_STATE_KEY);
          record = apply(record, 'LOGIN_FAILED');
        }
        if (record.state !== 'DISCONNECTED') record = (await disconnectLocked(record)).record;
        // The vault holds only the Kite keys unless the AI key was added (Phase 10): then only
        // the Kite slot goes and the vault (and its passphrase) stays for the AI key.
        if (await vault.hasSecret('gemini')) await vault.removeSecret('kite');
        else await vault.wipe();
        logger.info('kite: credentials forgotten');
        const next = { ...apply(record, 'CREDENTIALS_FORGOTTEN'), ...EMPTY };
        return save(undefined, next, (await vault.status()).unlocked);
      }),

    /**
     * Step 4.5 wipe-all (KITE 2.5): works while LOCKED (forgot passphrase). An active Kite session
     * is disconnected first (one invalidate attempt), then every vault key goes.
     */
    resetAll: (): Promise<DisconnectResult> =>
      serial(async () => {
        let { record } = await reconcile();
        let remote: DisconnectResult['remote'] = 'NOT_NEEDED';
        if (SESSION_STATES.has(record.state) || record.state === 'EXPIRED') {
          const result = await disconnectLocked(record);
          record = result.record;
          remote = result.remote;
        }
        await storage.remove(KITE_SESSION_KEY, KITE_LOGIN_STATE_KEY);
        await alarm.clear();
        await vault.wipe();
        logger.warn('kite: vault wiped (wipe-all)');
        const next =
          record.state === 'NOT_CONFIGURED'
            ? { ...record, ...EMPTY }
            : { ...apply(record, 'VAULT_RESET'), ...EMPTY };
        return { status: await save(undefined, next, false), remote };
      }),
  };
}
export type KiteConnectionService = ReturnType<typeof createKiteConnectionService>;

export type { KiteConnectionState };
