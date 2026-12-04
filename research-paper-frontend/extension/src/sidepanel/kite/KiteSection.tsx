// Side-panel Kite card (FRONTEND_DESIGN 3.1/3.7): set up (Step 4.1), connect (Step 4.2), and the
// connection lifecycle (Step 4.3): reconnect, check, disconnect, forget the keys.
import type { KiteStatus } from '@ocl/shared';
import { useId, useState } from 'react';
import { Notice } from '../account/forms';
import { VaultUnlockForm } from '../vault/VaultUnlockForm';
import { useKiteConnection } from './kiteConnectionContext';
import { KiteWizard } from './KiteWizard';
import { useDialogFocus } from '../../shared/components';

function cardText(s: KiteStatus): React.JSX.Element {
  switch (s.state) {
    case 'CONNECTED':
    case 'ERROR':
      return (
        <>
          Connected to Kite as <strong data-testid="kite-user">{s.userIdMasked}</strong>.
          {s.state === 'ERROR' ? ' The last Kite request failed.' : null}
        </>
      );
    case 'EXPIRED':
      return (
        <>
          Your Kite session has ended. Kite sessions end every morning and when you log out of Kite
          elsewhere. Reconnect to continue.
        </>
      );
    case 'LOCKED':
      return (
        <>Your Kite keys are saved in this browser&apos;s encrypted vault. The vault is locked.</>
      );
    case 'CONNECTING':
      return <>Finish the login in the Kite window.</>;
    default:
      return <>Your Kite keys are saved in this browser&apos;s encrypted vault. Not connected.</>;
  }
}

export function KiteSection({
  onWizard,
}: {
  onWizard: (open: boolean) => void;
}): React.JSX.Element {
  const k = useKiteConnection();
  const [open, setOpen] = useState(false);
  const [confirmForget, setConfirmForget] = useState(false);
  const forgetDialogFocus = useDialogFocus(confirmForget, () => {
    setConfirmForget(false);
  });
  const titleId = useId();
  const descId = useId();

  const toggle = (next: boolean): void => {
    setOpen(next);
    onWizard(next);
    if (!next) void k.refresh();
  };

  if (open) {
    return (
      <KiteWizard
        onDone={() => {
          toggle(false);
        }}
        onCancel={() => {
          toggle(false);
        }}
      />
    );
  }
  const s = k.status;
  const canConnect =
    s !== null && (s.state === 'DISCONNECTED' || s.state === 'LOCKED' || s.state === 'EXPIRED');
  const hasSession = s !== null && (s.state === 'CONNECTED' || s.state === 'ERROR');
  const connectLabel =
    s?.state === 'EXPIRED'
      ? s.userIdMasked === null
        ? 'Reconnect'
        : `Reconnect as ${s.userIdMasked}`
      : 'Connect Kite';

  return (
    <section aria-labelledby="kite-title" className="card">
      <h2 id="kite-title">Kite connection</h2>
      {s === null ? null : s.state === 'NOT_CONFIGURED' ? (
        <>
          <p data-testid="kite-status">
            Not set up yet. Your Kite keys stay in this browser - never on our server.
          </p>
          <button
            type="button"
            onClick={() => {
              toggle(true);
            }}
          >
            Set up Kite connection
          </button>
        </>
      ) : (
        <>
          <p data-testid="kite-status">{cardText(s)}</p>
          {k.unlockFor !== null ? (
            <UnlockForm
              purpose={k.unlockFor}
              onUnlocked={(purpose) => {
                if (purpose === 'forget') setConfirmForget(true);
              }}
            />
          ) : null}
          {canConnect && k.unlockFor === null ? (
            <button
              type="button"
              disabled={k.busy !== null}
              aria-busy={k.busy === 'connect'}
              onClick={() => void k.connect()}
            >
              {k.busy === 'connect' ? 'Waiting for Kite login...' : connectLabel}
            </button>
          ) : null}
          {s.state === 'CONNECTING' ? (
            <button type="button" disabled aria-busy="true">
              Waiting for Kite login...
            </button>
          ) : null}
          {hasSession ? (
            <button
              type="button"
              disabled={k.busy !== null}
              aria-busy={k.busy === 'check'}
              onClick={() => void k.check()}
            >
              Check connection
            </button>
          ) : null}
          {hasSession || s.state === 'EXPIRED' ? (
            <button
              type="button"
              disabled={k.busy !== null}
              aria-busy={k.busy === 'disconnect'}
              onClick={() => void k.disconnect()}
            >
              Disconnect
            </button>
          ) : null}
          {canConnect ? (
            <p className="hint">
              Kite opens its own login window. Your Zerodha password is typed there, never here.
            </p>
          ) : null}
          <button
            type="button"
            className="link"
            aria-haspopup="dialog"
            aria-expanded={confirmForget}
            disabled={k.busy !== null}
            onClick={() => {
              if (!confirmForget && k.requestForget()) setConfirmForget(true);
            }}
          >
            Forget Kite keys
          </button>
          {confirmForget ? (
            <div
              ref={forgetDialogFocus.dialogRef}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={titleId}
              aria-describedby={descId}
              tabIndex={-1}
              onKeyDown={forgetDialogFocus.onKeyDown}
            >
              <p id={titleId}>
                <strong>Forget your Kite keys?</strong>
              </p>
              <p id={descId}>
                This removes your Kite API key and secret from this browser and disconnects Kite. To
                use Kite again you will enter them again. Your Kite account itself is not changed.
              </p>
              <button
                type="button"
                disabled={k.busy !== null}
                aria-busy={k.busy === 'forget'}
                onClick={() => {
                  setConfirmForget(false);
                  void k.forget();
                }}
              >
                Yes, forget my Kite keys
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmForget(false);
                }}
              >
                Cancel
              </button>
            </div>
          ) : null}
        </>
      )}
      {k.notice === null ? null : <Notice kind={k.notice.kind}>{k.notice.text}</Notice>}
    </section>
  );
}

/** KITE 2.3: unlock the vault first (wrong passphrase / wait handled by the vault, shown here). */
function UnlockForm({
  purpose,
  onUnlocked,
}: {
  purpose: 'connect' | 'forget';
  onUnlocked: (purpose: 'connect' | 'forget') => void;
}): React.JSX.Element {
  const { unlock, cancelUnlock } = useKiteConnection();
  return (
    <VaultUnlockForm
      unlock={unlock}
      submitLabel={purpose === 'connect' ? 'Unlock and connect' : 'Unlock'}
      hint={
        purpose === 'connect'
          ? 'Your vault is locked. Unlock it to connect.'
          : 'Your vault is locked. Unlock it to remove the Kite keys.'
      }
      onUnlocked={() => {
        onUnlocked(purpose);
      }}
      onCancel={cancelUnlock}
    />
  );
}
