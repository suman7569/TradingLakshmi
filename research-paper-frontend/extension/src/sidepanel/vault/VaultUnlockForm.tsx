// Vault unlock form with the local attempt limit made visible (Step 4.5; KITE_INTEGRATION_DESIGN
// 2.4). The service worker enforces the limit (5 free attempts, then 30 s / 1 min / 5 min / 15 min
// waits, stored in storage.local so a restart does not reset it); this form only shows it: a
// wrong passphrase says so, and during a wait the button is disabled with a live countdown.
//
// React note: the countdown is a 1-second interval that re-renders only this form.
import { zodResolver } from '@hookform/resolvers/zod';
import { AppError } from '@ocl/shared';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Field, SubmitButton } from '../account/forms';

const Schema = z.object({ passphrase: z.string().min(1, 'Enter your vault passphrase.') });
type Values = z.infer<typeof Schema>;

export function waitText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60))}:${String(s % 60).padStart(2, '0')}`;
}

/** waitUntil carried by VAULT_WAIT {until} or VAULT_WRONG_PASSPHRASE {waitUntil}. */
function waitFrom(e: AppError): number | null {
  const v = e.safeDetails['until'] ?? e.safeDetails['waitUntil'];
  return typeof v === 'number' ? v : null;
}

export function VaultUnlockForm({
  unlock,
  submitLabel,
  hint,
  onUnlocked,
  onCancel,
  initialWaitUntil = null,
  now = Date.now,
}: {
  unlock: (passphrase: string) => Promise<void>;
  submitLabel: string;
  hint: string;
  onUnlocked?: () => void;
  onCancel?: () => void;
  initialWaitUntil?: number | null;
  now?: () => number;
}): React.JSX.Element {
  const [waitUntil, setWaitUntil] = useState<number | null>(initialWaitUntil);
  const [, tick] = useState(0);
  const { register, handleSubmit, setError, reset, formState } = useForm<Values>({
    resolver: zodResolver(Schema),
    defaultValues: { passphrase: '' },
  });
  const remaining = waitUntil === null ? 0 : waitUntil - now();
  const waiting = remaining > 0;

  useEffect(() => {
    setWaitUntil(initialWaitUntil);
  }, [initialWaitUntil]);
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => {
      tick((n) => n + 1);
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [waiting]);

  const onSubmit = async (v: Values): Promise<void> => {
    try {
      await unlock(v.passphrase);
      reset();
      onUnlocked?.();
    } catch (raw: unknown) {
      const e = AppError.from(raw);
      const until = waitFrom(e);
      if (until !== null) setWaitUntil(until);
      setError('passphrase', { type: 'server', message: e.userMessage });
    }
  };

  return (
    <form noValidate aria-label="Unlock vault" onSubmit={(e) => void handleSubmit(onSubmit)(e)}>
      <Field
        label="Vault passphrase"
        type="password"
        autoComplete="current-password"
        hint={hint}
        registration={register('passphrase')}
        error={formState.errors.passphrase}
      />
      {waiting ? (
        <p role="status" data-testid="vault-wait">
          Too many wrong passphrases. You can try again in {waitText(remaining)}.
        </p>
      ) : null}
      <SubmitButton busy={formState.isSubmitting} disabled={waiting}>
        {submitLabel}
      </SubmitButton>
      {onCancel === undefined ? null : (
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      )}
    </form>
  );
}
