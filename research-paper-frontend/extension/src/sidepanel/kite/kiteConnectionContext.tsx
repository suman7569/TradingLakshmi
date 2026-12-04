// Side-panel view of the Kite connection (Step 4.3). One provider holds the status from the worker
// and the actions, so the status bar and the Kite card always agree.
//
// React note for the owner: a "context" is like a request-scoped bean that several components can
// inject (useKiteConnection) instead of passing it down by hand.
import { AppError, createLogger, redactString, type KiteStatus } from '@ocl/shared';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { useKiteSetup } from './kiteSetupApi';

export type KiteBusy = 'connect' | 'disconnect' | 'forget' | 'check' | null;
export interface KiteNotice {
  kind: 'ok' | 'error';
  text: string;
}

export interface KiteConnectionView {
  status: KiteStatus | null;
  busy: KiteBusy;
  notice: KiteNotice | null;
  /** Which action waits for the vault passphrase (null = no unlock form). */
  unlockFor: 'connect' | 'forget' | null;
  refresh: () => Promise<void>;
  connect: () => Promise<void>;
  unlock: (passphrase: string) => Promise<void>;
  cancelUnlock: () => void;
  disconnect: () => Promise<void>;
  forget: () => Promise<void>;
  check: () => Promise<void>;
  /** Asks for the passphrase before "Forget" when the vault is locked. */
  requestForget: () => boolean;
}

const Ctx = createContext<KiteConnectionView | null>(null);
const logger = createLogger({ scope: 'sidepanel:kite' });

export function useKiteConnection(): KiteConnectionView {
  const value = useContext(Ctx);
  if (value === null) throw new Error('KiteConnectionProvider missing');
  return value;
}

const DISCONNECT_TEXT = {
  INVALIDATED: 'Disconnected. Kite has ended this session.',
  FAILED:
    'Disconnected in this browser. Kite could not be reached to end the session; it ends by itself at the daily expiry time.',
  NOT_NEEDED: 'Disconnected.',
} as const;
const NOT_KITE_WEB = 'This does not log you out of Kite web or the Kite app.';

export function KiteConnectionProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const { request, launchWebAuthFlow, subscribeStatus } = useKiteSetup();
  const [status, setStatus] = useState<KiteStatus | null>(null);
  const [busy, setBusy] = useState<KiteBusy>(null);
  const [notice, setNotice] = useState<KiteNotice | null>(null);
  const [unlockFor, setUnlockFor] = useState<'connect' | 'forget' | null>(null);

  const fail = useCallback((raw: unknown) => {
    setNotice({ kind: 'error', text: AppError.from(raw).userMessage });
  }, []);

  const refresh = useCallback(async () => {
    try {
      setStatus(await request('kite.status', {}));
    } catch (raw: unknown) {
      fail(raw);
    }
  }, [request, fail]);

  useEffect(() => {
    void refresh();
    return subscribeStatus?.(() => {
      void refresh();
    });
  }, [refresh, subscribeStatus]);

  /** prepare (worker) -> Kite login window (needs the user's click) -> complete. */
  const runLogin = useCallback(async () => {
    setBusy('connect');
    try {
      const { loginUrl } = await request('kite.login.prepare', {});
      let finalUrl: string | undefined;
      let launchError: unknown;
      try {
        finalUrl = await launchWebAuthFlow(loginUrl);
      } catch (raw: unknown) {
        launchError = raw;
        const cancelled = isAuthFlowCancellation(raw);
        logger.warn('kite: auth window did not return a redirect', {
          reason: cancelled ? 'user-cancelled' : 'launch-failed',
          detail: authFlowErrorDetail(raw),
        });
      }
      if (finalUrl === undefined) {
        setStatus(await request('kite.login.cancel', {}));
        if (launchError === undefined || isAuthFlowCancellation(launchError))
          throw new AppError('KITE_LOGIN_CANCELLED');
        throw new AppError('KITE_LOGIN_FAILED', {
          userMessage: `Chrome could not open the Kite login window. Check the extension window and try again. (AUTH_WINDOW_LAUNCH_FAILED: ${authFlowErrorDetail(launchError)})`,
        });
      }

      const next = await request('kite.login.complete', { finalUrl });
      setStatus(next);
      setNotice({
        kind: 'ok',
        text: `Connected to Kite as ${next.userIdMasked ?? 'your account'}.`,
      });
    } catch (raw: unknown) {
      const e = AppError.from(raw);
      if (e.code === 'VAULT_LOCKED') setUnlockFor('connect');
      else fail(e);
      await refresh();
    } finally {
      setBusy(null);
    }
  }, [request, launchWebAuthFlow, fail, refresh]);

  /** Connect / Reconnect: one click (asks for the passphrase first only if the vault is locked). */
  const connect = useCallback(async () => {
    setNotice(null);
    if (status?.state === 'LOCKED') {
      setUnlockFor('connect');
      return;
    }
    await runLogin();
  }, [status, runLogin]);

  const unlock = useCallback(
    async (passphrase: string) => {
      await request('vault.unlock', { passphrase }); // errors go to the form field
      const pending = unlockFor;
      setUnlockFor(null);
      setStatus(await request('kite.status', {}));
      // Continue the original action (the unlock click is the gesture for the login window).
      if (pending === 'connect') await runLogin();
    },
    [request, unlockFor, runLogin],
  );

  const disconnect = useCallback(async () => {
    setNotice(null);
    setBusy('disconnect');
    try {
      const result = await request('kite.disconnect', {});
      setStatus(result.status);
      setNotice({
        kind: result.remote === 'FAILED' ? 'error' : 'ok',
        text: `${DISCONNECT_TEXT[result.remote]} ${NOT_KITE_WEB}`,
      });
    } catch (raw: unknown) {
      fail(raw);
      await refresh();
    } finally {
      setBusy(null);
    }
  }, [request, fail, refresh]);

  const requestForget = useCallback((): boolean => {
    if (status !== null && !status.vaultUnlocked) {
      setUnlockFor('forget');
      return false;
    }
    return true;
  }, [status]);

  const forget = useCallback(async () => {
    setNotice(null);
    setBusy('forget');
    try {
      setStatus(await request('kite.forget', { confirm: 'FORGET' }));
      setNotice({ kind: 'ok', text: 'Your Kite keys were removed from this browser.' });
    } catch (raw: unknown) {
      const e = AppError.from(raw);
      if (e.code === 'VAULT_LOCKED') setUnlockFor('forget');
      else fail(e);
      await refresh();
    } finally {
      setBusy(null);
    }
  }, [request, fail, refresh]);

  const check = useCallback(async () => {
    setNotice(null);
    setBusy('check');
    try {
      const next = await request('kite.checkConnection', {});
      setStatus(next);
      if (next.state === 'CONNECTED') setNotice({ kind: 'ok', text: 'Kite connection works.' });
    } catch (raw: unknown) {
      fail(raw);
      await refresh();
    } finally {
      setBusy(null);
    }
  }, [request, fail, refresh]);

  const value: KiteConnectionView = {
    status,
    busy,
    notice,
    unlockFor,
    refresh,
    connect,
    unlock,
    cancelUnlock: () => {
      setUnlockFor(null);
    },
    disconnect,
    forget,
    check,
    requestForget,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function isAuthFlowCancellation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('message' in error)) return false;
  return (
    typeof error.message === 'string' && /the user did not approve access/i.test(error.message)
  );
}

function authFlowErrorDetail(error: unknown): string {
  if (!(error instanceof Error) || error.message.trim() === '')
    return 'No browser error details were provided';
  const withoutUrls = error.message.replace(/https?:\/\/\S+/gi, '[URL]');
  const safeMessage = redactString(withoutUrls).replace(/\s+/g, ' ').trim();
  return safeMessage.slice(0, 180);
}
