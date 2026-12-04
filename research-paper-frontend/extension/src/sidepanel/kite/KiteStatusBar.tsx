// Side-panel status bar for the Kite connection (Step 4.3, KITE-08; FRONTEND_DESIGN 2/4.1).
// One line of words + one action. aria-live="polite" announces state changes (not ticks).
import type { KiteStatus } from '@ocl/shared';
import { KITE_CONFIG } from '../../config/kiteConfig';
import { useKiteConnection } from './kiteConnectionContext';

const time = (ms: number): string =>
  new Date(ms).toLocaleString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: 'short',
  });

/** "06:00 (Asia/Kolkata)" - from config, never hardcoded (A5). */
export const dailyExpiryText = (): string =>
  `${KITE_CONFIG.session.expiresAtLocal} (${KITE_CONFIG.session.timeZone})`;

export function statusLine(s: KiteStatus): string {
  const who = s.userIdMasked === null ? '' : ` as ${s.userIdMasked}`;
  switch (s.state) {
    case 'NOT_CONFIGURED':
      return 'Kite not set up.';
    case 'LOCKED':
      // Overnight both happen: the session expired and the vault auto-locked (LOCKED wins).
      return s.reason === 'DAILY_EXPIRY' || s.reason === 'TOKEN_REJECTED'
        ? 'Kite session ended and the vault is locked.'
        : 'Vault locked. Kite not connected.';
    case 'DISCONNECTED':
      return 'Kite not connected.';
    case 'CONNECTING':
      return 'Waiting for the Kite login...';
    case 'CONNECTED':
      return (
        `Kite connected${who}` +
        (s.expiresAt === null ? '.' : ` until ${time(s.expiresAt)}.`) +
        (s.vaultUnlocked ? '' : ' Vault locked.')
      );
    case 'EXPIRED':
      return s.reason === 'DAILY_EXPIRY'
        ? `Kite session ended at the daily expiry time ${dailyExpiryText()}.`
        : 'Kite ended the session (daily expiry, or you logged out of Kite elsewhere).';
    case 'ERROR':
      return 'Kite reported a problem with the connection.';
  }
}

export function KiteStatusBar(): React.JSX.Element | null {
  const { status, busy, unlockFor, connect, check } = useKiteConnection();
  if (status === null) return null;
  const stale = status.staleSince !== null && status.state !== 'CONNECTED';
  const reconnectLabel =
    status.userIdMasked === null ? 'Reconnect' : `Reconnect as ${status.userIdMasked}`;
  let action: React.JSX.Element | null = null;
  if (status.state === 'EXPIRED')
    action = (
      <button type="button" disabled={busy !== null} onClick={() => void connect()}>
        {reconnectLabel}
      </button>
    );
  else if (status.state === 'DISCONNECTED' || status.state === 'LOCKED')
    action = (
      <button type="button" disabled={busy !== null} onClick={() => void connect()}>
        {status.state === 'LOCKED' ? 'Unlock' : 'Connect'}
      </button>
    );
  else if (status.state === 'ERROR')
    action = (
      <button type="button" disabled={busy !== null} onClick={() => void check()}>
        Check again
      </button>
    );
  return (
    <section
      aria-label="Kite connection status"
      className={`statusbar statusbar-${status.state.toLowerCase()}`}
      data-testid="kite-statusbar"
      data-state={status.state}
    >
      <p aria-live="polite" data-testid="kite-statusbar-text">
        {statusLine(status)}
        {stale ? (
          <span className="muted" data-testid="kite-stale">
            {' '}
            Data shown is from {time(status.staleSince ?? 0)} and is not updating.
          </span>
        ) : null}
      </p>
      {/* While the unlock form is open in the Kite card, it is the one place to act. */}
      {unlockFor === null ? action : null}
    </section>
  );
}
