// Side-panel "Vault" card (Step 4.5; KITE_INTEGRATION_DESIGN 2.3-2.5): lock state and auto-lock
// time, unlock (with the visible attempt limit), lock now, auto-lock idle choice, change the
// passphrase, and wipe everything (also when locked - the "forgot passphrase" path).
// The service worker does all crypto; this page only sends passphrases once over the bus.
import { zodResolver } from '@hookform/resolvers/zod';
import { AppError, type VaultStatusResponse } from '@ocl/shared';
import { useCallback, useEffect, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { DEFAULT_VAULT_CONFIG } from '../../core/vault/config';
import { Field, Notice, SubmitButton } from '../account/forms';
import { useKiteConnection } from '../kite/kiteConnectionContext';
import { useKiteSetup } from '../kite/kiteSetupApi';
import { passphraseStrength } from '../kite/strength';
import { VaultUnlockForm } from './VaultUnlockForm';
import { useDialogFocus } from '../../shared/components';

const clock = (ms: number): string =>
  new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

const minutesText = (m: number): string =>
  m % 60 === 0 ? `${String(m / 60)} hour${m === 60 ? '' : 's'}` : `${String(m)} minutes`;

export function VaultSection({
  minPassphraseLength = DEFAULT_VAULT_CONFIG.minPassphraseLength,
}: {
  minPassphraseLength?: number;
}): React.JSX.Element | null {
  const { request, subscribeVault } = useKiteSetup();
  const kite = useKiteConnection();
  const [status, setStatus] = useState<VaultStatusResponse | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [panel, setPanel] = useState<'none' | 'change' | 'wipe'>('none');

  const load = useCallback(async () => {
    try {
      setStatus(await request('vault.status', {}));
    } catch (raw: unknown) {
      setNotice({ kind: 'error', text: AppError.from(raw).userMessage });
    }
  }, [request]);
  useEffect(() => {
    void load();
    return subscribeVault?.(() => {
      void load();
    });
  }, [load, subscribeVault]);

  const after = async (text: string): Promise<void> => {
    setNotice({ kind: 'ok', text });
    await load();
    await kite.refresh();
  };

  if (!status?.exists) return null;

  return (
    <section aria-labelledby="vault-title" className="card">
      <h2 id="vault-title">Vault</h2>
      {status.unlocked ? (
        <>
          <p data-testid="vault-state">
            Unlocked.
            {status.autoLockAt === null ? null : (
              <> Locks automatically at {clock(status.autoLockAt)}</>
            )}{' '}
            or after {minutesText(status.idleMinutes)} without use.
          </p>
          <button
            type="button"
            onClick={() => {
              void request('vault.lock', {}).then(
                () => after('Vault locked.'),
                (raw: unknown) => {
                  setNotice({ kind: 'error', text: AppError.from(raw).userMessage });
                },
              );
            }}
          >
            Lock now
          </button>
          <AutoLockChoice status={status} onSaved={() => after('Auto-lock updated.')} />
          {panel === 'change' ? (
            <ChangePassphraseForm
              minLength={minPassphraseLength}
              onDone={() => {
                setPanel('none');
                void after('Passphrase changed. Use the new passphrase from now on.');
              }}
              onCancel={() => {
                setPanel('none');
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setNotice(null);
                setPanel('change');
              }}
            >
              Change passphrase
            </button>
          )}
        </>
      ) : (
        <>
          <p data-testid="vault-state">
            Locked. Your keys stay encrypted until you unlock with your passphrase.
          </p>
          <VaultUnlockForm
            unlock={async (passphrase) => {
              await request('vault.unlock', { passphrase });
            }}
            submitLabel="Unlock vault"
            hint="Unlocking does not connect Kite by itself."
            initialWaitUntil={status.waitUntil}
            onUnlocked={() => void after('Vault unlocked.')}
          />
        </>
      )}
      {panel === 'wipe' ? (
        <WipeDialog
          onCancel={() => {
            setPanel('none');
          }}
          onWiped={(remoteFailed) => {
            setPanel('none');
            void after(
              remoteFailed
                ? 'Everything in the vault was removed. Kite could not be reached to end the session; it ends by itself at the daily expiry time.'
                : 'Everything in the vault was removed from this browser.',
            );
          }}
        />
      ) : null}
      <button
        type="button"
        className="link"
        aria-haspopup="dialog"
        aria-expanded={panel === 'wipe'}
        onClick={() => {
          if (panel !== 'wipe') {
            setNotice(null);
            setPanel('wipe');
          }
        }}
      >
        {status.unlocked ? 'Wipe vault' : 'Forgot passphrase? Wipe vault'}
      </button>
      {notice === null ? null : <Notice kind={notice.kind}>{notice.text}</Notice>}
    </section>
  );
}

function AutoLockChoice({
  status,
  onSaved,
}: {
  status: VaultStatusResponse;
  onSaved: () => Promise<void>;
}): React.JSX.Element {
  const { request } = useKiteSetup();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="field">
      <label htmlFor={id}>Lock automatically after</label>
      <select
        id={id}
        value={status.idleMinutes}
        onChange={(e) => {
          setError(null);
          request('vault.setAutoLock', { idleMinutes: Number(e.target.value) }).then(
            onSaved,
            (raw: unknown) => {
              setError(AppError.from(raw).userMessage);
            },
          );
        }}
      >
        {status.idleChoicesMinutes.map((m) => (
          <option key={m} value={m}>
            {minutesText(m)} without use
          </option>
        ))}
      </select>
      {error === null ? null : <p className="error">{error}</p>}
    </div>
  );
}

function ChangePassphraseForm({
  minLength,
  onDone,
  onCancel,
}: {
  minLength: number;
  onDone: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  const { request } = useKiteSetup();
  const Schema = z
    .object({
      current: z.string().min(1, 'Enter your current passphrase.'),
      // Length in code points after NFKC, like the vault's own check.
      next: z.string().refine((v) => Array.from(v.normalize('NFKC')).length >= minLength, {
        message: `Use at least ${String(minLength)} characters.`,
      }),
      repeat: z.string(),
    })
    .refine((v) => v.next === v.repeat, {
      path: ['repeat'],
      message: 'The two new passphrases are not the same.',
    })
    .refine((v) => v.next !== v.current, {
      path: ['next'],
      message: 'The new passphrase must be different.',
    });
  type Values = z.infer<typeof Schema>;
  const { register, handleSubmit, setError, watch, formState } = useForm<Values>({
    resolver: zodResolver(Schema),
    defaultValues: { current: '', next: '', repeat: '' },
  });
  const value = watch('next');
  const strength = passphraseStrength(value, minLength);

  const onSubmit = async (v: Values): Promise<void> => {
    try {
      await request('vault.changePassphrase', {
        currentPassphrase: v.current,
        newPassphrase: v.next,
      });
      onDone();
    } catch (raw: unknown) {
      const e = AppError.from(raw);
      if (e.code === 'VAULT_WEAK_PASSPHRASE')
        setError('next', { type: 'server', message: e.userMessage });
      else setError('current', { type: 'server', message: e.userMessage });
    }
  };

  return (
    <form
      noValidate
      aria-label="Change vault passphrase"
      onSubmit={(e) => void handleSubmit(onSubmit)(e)}
    >
      <Field
        label="Current passphrase"
        type="password"
        autoComplete="current-password"
        registration={register('current')}
        error={formState.errors.current}
      />
      <Field
        label="New passphrase"
        type="password"
        autoComplete="new-password"
        registration={register('next')}
        error={formState.errors.next}
      />
      <div className="strength">
        <meter
          min={0}
          max={4}
          value={strength.score}
          aria-label="New passphrase strength"
          aria-valuetext={strength.label}
        />
        <span>{value === '' ? 'Strength' : strength.label}</span>
      </div>
      <Field
        label="Repeat new passphrase"
        type="password"
        autoComplete="new-password"
        registration={register('repeat')}
        error={formState.errors.repeat}
      />
      <p className="hint">
        Everything in the vault is re-encrypted with the new passphrase in one step. If anything
        fails, the old passphrase keeps working.
      </p>
      <SubmitButton busy={formState.isSubmitting}>Change passphrase</SubmitButton>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

function WipeDialog({
  onCancel,
  onWiped,
}: {
  onCancel: () => void;
  onWiped: (remoteFailed: boolean) => void;
}): React.JSX.Element {
  const { request } = useKiteSetup();
  const titleId = useId();
  const descId = useId();
  const inputId = useId();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogFocus = useDialogFocus(true, onCancel);
  return (
    <div
      ref={dialogFocus.dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      tabIndex={-1}
      onKeyDown={dialogFocus.onKeyDown}
    >
      <p id={titleId}>
        <strong>Wipe the vault?</strong>
      </p>
      <p id={descId}>
        This deletes your Kite API key and secret (and the AI key, if saved) from this browser and
        disconnects Kite. It cannot be undone - you will set up Kite again. Use this if you forgot
        the passphrase.
      </p>
      <label htmlFor={inputId}>Type RESET to confirm</label>
      <input
        id={inputId}
        value={typed}
        autoComplete="off"
        onChange={(e) => {
          setTyped(e.target.value);
        }}
      />
      <button
        type="button"
        disabled={typed !== 'RESET' || busy}
        aria-busy={busy}
        onClick={() => {
          setBusy(true);
          request('vault.reset', { confirm: 'RESET' }).then(
            (r) => {
              onWiped(r.remote === 'FAILED');
            },
            (raw: unknown) => {
              setBusy(false);
              setError(AppError.from(raw).userMessage);
            },
          );
        }}
      >
        Wipe everything
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      {error === null ? null : <p className="error">{error}</p>}
    </div>
  );
}
