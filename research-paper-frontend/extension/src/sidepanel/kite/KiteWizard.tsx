// Kite setup wizard (Step 4.1; KITE_INTEGRATION_DESIGN 1, FRONTEND_DESIGN 3.7): five steps, all in
// the browser. Keys and passphrase stay in this component's state until the service worker seals
// them into the local vault, then they are cleared. No network request is made by the wizard.
import { zodResolver } from '@hookform/resolvers/zod';
import { AppError, KiteApiKey, KiteApiSecret } from '@ocl/shared';
import { useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { connectPriceText, KITE_CONFIG, type KiteConfig } from '../../config/kiteConfig';
import { DEFAULT_VAULT_CONFIG } from '../../core/vault/config';
import { Field, Notice, SubmitButton } from '../account/forms';
import { useKiteSetup } from './kiteSetupApi';
import { passphraseStrength } from './strength';

export const WIZARD_STEPS = [
  'About Kite Connect',
  'Create your app',
  'API key and secret',
  'Vault passphrase',
  'Save',
] as const;

interface Keys {
  apiKey: string;
  apiSecret: string;
}

export function KiteWizard({
  onDone,
  onCancel,
  config = KITE_CONFIG,
  minPassphraseLength = DEFAULT_VAULT_CONFIG.minPassphraseLength,
}: {
  onDone: () => void;
  onCancel: () => void;
  config?: KiteConfig;
  minPassphraseLength?: number;
}): React.JSX.Element {
  const [step, setStep] = useState(0);
  const [keys, setKeys] = useState<Keys | null>(null);
  const [passphrase, setPassphrase] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const back = (): void => {
    setStep((s) => Math.max(0, s - 1));
  };

  return (
    <section aria-labelledby="kite-wizard-title" className="wizard">
      <h2 id="kite-wizard-title">Set up Kite connection</h2>
      {saved ? null : (
        <p className="muted" data-testid="wizard-progress">
          Step {step + 1} of {WIZARD_STEPS.length}: {WIZARD_STEPS[step]}
        </p>
      )}
      {saved ? (
        <SavedStep onDone={onDone} />
      ) : step === 0 ? (
        <AboutStep
          config={config}
          onNext={() => {
            setStep(1);
          }}
          onCancel={onCancel}
        />
      ) : step === 1 ? (
        <CreateAppStep
          config={config}
          onNext={() => {
            setStep(2);
          }}
          onBack={back}
        />
      ) : step === 2 ? (
        <KeysStep
          initial={keys}
          onNext={(k) => {
            setKeys(k);
            setStep(3);
          }}
          onBack={back}
        />
      ) : step === 3 ? (
        <PassphraseStep
          minLength={minPassphraseLength}
          onNext={(p) => {
            setPassphrase(p);
            setStep(4);
          }}
          onBack={back}
        />
      ) : (
        <SaveStep
          keys={keys}
          passphrase={passphrase}
          onSaved={() => {
            setKeys(null); // drop the secrets from UI memory
            setPassphrase(null);
            setSaved(true);
          }}
          onBack={back}
        />
      )}
    </section>
  );
}

function Nav({
  onBack,
  next,
}: {
  onBack?: (() => void) | undefined;
  next: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="actions">
      {onBack === undefined ? null : (
        <button type="button" onClick={onBack}>
          Back
        </button>
      )}
      {next}
    </div>
  );
}

// ---------------------------------------------------------------- 1 About + plan

function AboutStep({
  config,
  onNext,
  onCancel,
}: {
  config: KiteConfig;
  onNext: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  const [plan, setPlan] = useState<'yes' | 'no' | null>(null);
  const [error, setError] = useState(false);
  const c = config.plans.connect;
  return (
    <div>
      <p>
        <strong>Kite Connect</strong> is Zerodha&apos;s official API. With your own Kite Connect app
        this tool can show your option-chain data. It is educational and read-only: it{' '}
        <strong>never places orders</strong> and gives no buy/sell advice.
      </p>
      <p data-testid="plan-price">
        Live prices need a paid <strong>Kite Connect</strong> app (about {connectPriceText(config)}{' '}
        per month
        {c.perApp ? ' per app' : ''} as of {c.checkedOn}
        {c.gstIncluded === null
          ? '; GST not confirmed'
          : c.gstIncluded
            ? ', incl. GST'
            : ', plus GST'}
        ).{' '}
        <a href={c.priceCheckUrl} target="_blank" rel="noopener noreferrer">
          Verify the current price on Zerodha&apos;s site
        </a>
        . The free Personal plan has no live data.
      </p>
      <fieldset aria-describedby={error ? 'plan-error' : undefined}>
        <legend>Do you have a Kite Connect app?</legend>
        <label>
          <input
            type="radio"
            name="plan"
            checked={plan === 'yes'}
            onChange={() => {
              setPlan('yes');
            }}
          />{' '}
          I have a Connect app
        </label>
        <label>
          <input
            type="radio"
            name="plan"
            checked={plan === 'no'}
            onChange={() => {
              setPlan('no');
            }}
          />{' '}
          Not yet
        </label>
      </fieldset>
      {plan === 'no' ? (
        <p className="hint">
          No problem - the next step shows how to create one on Zerodha&apos;s developer site.
        </p>
      ) : null}
      {error ? (
        <p id="plan-error" className="error" role="alert">
          Please choose one option.
        </p>
      ) : null}
      <Nav
        onBack={onCancel}
        next={
          <button
            type="button"
            onClick={() => {
              if (plan === null) setError(true);
              else onNext();
            }}
          >
            Next
          </button>
        }
      />
    </div>
  );
}

// ---------------------------------------------------------------- 2 Create the app

function CreateAppStep({
  config,
  onNext,
  onBack,
}: {
  config: KiteConfig;
  onNext: () => void;
  onBack: () => void;
}): React.JSX.Element {
  const { redirectUrl, copyText } = useKiteSetup();
  const url = redirectUrl();
  const inputId = useId();
  const [copied, setCopied] = useState<'ok' | 'error' | null>(null);
  const copy = async (): Promise<void> => {
    try {
      await copyText(url);
      setCopied('ok');
    } catch {
      setCopied('error');
    }
  };
  return (
    <div>
      <ol>
        <li>
          Open the{' '}
          <a href={config.developerConsoleUrl} target="_blank" rel="noopener noreferrer">
            Kite developer console
          </a>{' '}
          and sign in with your Zerodha account.
        </li>
        <li>
          Create a new app of type Connect. Any app name works, e.g. &quot;Option Chain Learning
          Tool&quot;.
        </li>
        <li>
          Paste this <strong>redirect URL exactly</strong>, including the trailing slash:
        </li>
      </ol>
      <div className="field">
        <label htmlFor={inputId}>Redirect URL</label>
        <div className="field-row">
          <input
            id={inputId}
            readOnly
            value={url}
            data-testid="redirect-url"
            onFocus={(e) => {
              e.currentTarget.select();
            }}
          />
          <button type="button" onClick={() => void copy()}>
            Copy
          </button>
        </div>
      </div>
      {copied === 'ok' ? <Notice kind="ok">Redirect URL copied.</Notice> : null}
      {copied === 'error' ? (
        <Notice kind="error">Could not copy. Select the URL and copy it by hand.</Notice>
      ) : null}
      <p className="hint">
        The console also asks for an IP address. That rule is for placing orders, which this tool
        never does; enter your current public IP if the console requires one.
      </p>
      <p className="hint">
        When the app is created, the console shows its API key and API secret - you need them next.
      </p>
      <Nav
        onBack={onBack}
        next={
          <button type="button" onClick={onNext}>
            Next
          </button>
        }
      />
    </div>
  );
}

// ---------------------------------------------------------------- 3 Keys

const KeysForm = z.object({ apiKey: KiteApiKey, apiSecret: KiteApiSecret });
type KeysForm = z.input<typeof KeysForm>;

function KeysStep({
  initial,
  onNext,
  onBack,
}: {
  initial: Keys | null;
  onNext: (keys: Keys) => void;
  onBack: () => void;
}): React.JSX.Element {
  const { register, handleSubmit, formState } = useForm<
    KeysForm,
    unknown,
    z.output<typeof KeysForm>
  >({
    resolver: zodResolver(KeysForm),
    defaultValues: initial ?? { apiKey: '', apiSecret: '' },
  });
  return (
    <form
      noValidate
      aria-label="Kite API key and secret"
      onSubmit={(e) =>
        void handleSubmit((v) => {
          onNext(v);
        })(e)
      }
    >
      <p>Copy both values from your app in the Kite developer console. Pasting is fine.</p>
      <Field
        label="API key"
        autoComplete="off"
        spellCheck={false}
        registration={register('apiKey')}
        error={formState.errors.apiKey}
      />
      <Field
        label="API secret"
        type="password"
        autoComplete="off"
        spellCheck={false}
        hint="Kept only in this browser, encrypted with your vault passphrase."
        registration={register('apiSecret')}
        error={formState.errors.apiSecret}
      />
      <Nav onBack={onBack} next={<SubmitButton busy={false}>Next</SubmitButton>} />
    </form>
  );
}

// ---------------------------------------------------------------- 4 Passphrase

function PassphraseStep({
  minLength,
  onNext,
  onBack,
}: {
  minLength: number;
  onNext: (passphrase: string) => void;
  onBack: () => void;
}): React.JSX.Element {
  const Form = z
    .object({
      passphrase: z
        .string()
        .refine(
          (v) => Array.from(v).length >= minLength,
          `Use at least ${String(minLength)} characters.`,
        ),
      repeat: z.string(),
      understood: z.boolean().refine((v) => v, 'Please confirm that you understand this.'),
    })
    .refine((v) => v.passphrase === v.repeat, {
      path: ['repeat'],
      message: 'The two passphrases are not the same.',
    });
  type Form = z.infer<typeof Form>;
  const { register, handleSubmit, watch, formState } = useForm<Form>({
    resolver: zodResolver(Form),
    defaultValues: { passphrase: '', repeat: '', understood: false },
  });
  const value = watch('passphrase');
  const strength = passphraseStrength(value, minLength);
  const meterId = useId();
  return (
    <form
      noValidate
      aria-label="Choose a vault passphrase"
      onSubmit={(e) =>
        void handleSubmit((v) => {
          onNext(v.passphrase);
        })(e)
      }
    >
      <p>
        Choose a passphrase for the vault in this browser. It encrypts your Kite API key and secret.
        It is never stored and never sent anywhere.
      </p>
      <Field
        label="Vault passphrase"
        type="password"
        autoComplete="new-password"
        registration={register('passphrase')}
        error={formState.errors.passphrase}
      />
      <div className="strength" id={meterId}>
        <meter
          min={0}
          max={4}
          value={strength.score}
          aria-label="Passphrase strength"
          aria-valuetext={strength.label}
          data-testid="strength-meter"
        />
        <span data-testid="strength-label">{value === '' ? 'Strength' : strength.label}</span>
        <p className="hint">{strength.hint}</p>
      </div>
      <Field
        label="Repeat passphrase"
        type="password"
        autoComplete="new-password"
        registration={register('repeat')}
        error={formState.errors.repeat}
      />
      <p className="warning" role="note">
        <strong>We cannot recover this passphrase.</strong> If you forget it, the vault has to be
        reset and you enter your Kite keys again.
      </p>
      <div className="field check">
        <input
          id={`${meterId}-ok`}
          type="checkbox"
          aria-invalid={formState.errors.understood === undefined ? undefined : true}
          aria-describedby={
            formState.errors.understood === undefined ? undefined : `${meterId}-ok-error`
          }
          {...register('understood')}
        />
        <label htmlFor={`${meterId}-ok`}>
          I understand that this passphrase cannot be recovered
        </label>
        {formState.errors.understood?.message === undefined ? null : (
          <p id={`${meterId}-ok-error`} className="error" role="alert">
            {formState.errors.understood.message}
          </p>
        )}
      </div>
      <Nav onBack={onBack} next={<SubmitButton busy={false}>Next</SubmitButton>} />
    </form>
  );
}

// ---------------------------------------------------------------- 5 Save + confirmation

function SaveStep({
  keys,
  passphrase,
  onSaved,
  onBack,
}: {
  keys: Keys | null;
  passphrase: string | null;
  onSaved: () => void;
  onBack: () => void;
}): React.JSX.Element {
  const { request } = useKiteSetup();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (keys === null || passphrase === null)
    return <Notice kind="error">Please go back and fill in the steps.</Notice>;
  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await request('kite.saveCredentials', {
        apiKey: keys.apiKey,
        apiSecret: keys.apiSecret,
        passphrase,
      });
      onSaved();
    } catch (raw: unknown) {
      const e = AppError.from(raw);
      setError(
        e.code === 'VAULT_EXISTS'
          ? 'A vault already exists in this browser. Unlocking or resetting it comes with the vault screen.'
          : e.userMessage,
      );
      setBusy(false);
    }
  };
  return (
    <div>
      <p>Ready to save:</p>
      <dl>
        <dt>API key</dt>
        <dd data-testid="summary-key">{maskMiddle(keys.apiKey)}</dd>
        <dt>API secret</dt>
        <dd>•••••••• (hidden)</dd>
      </dl>
      <p>
        Saving encrypts both values with your passphrase (AES-256, key derived with PBKDF2) and
        stores them in this browser only. This can take a few seconds.
      </p>
      {error === null ? null : <Notice kind="error">{error}</Notice>}
      <Nav
        onBack={busy ? undefined : onBack}
        next={
          <button type="button" disabled={busy} aria-busy={busy} onClick={() => void save()}>
            {busy ? 'Encrypting...' : 'Save to vault'}
          </button>
        }
      />
    </div>
  );
}

function SavedStep({ onDone }: { onDone: () => void }): React.JSX.Element {
  return (
    <div>
      <Notice kind="ok">
        Your Kite API key and secret are saved in this browser&apos;s encrypted vault.
      </Notice>
      <p data-testid="nothing-left">
        <strong>Nothing left this browser.</strong> The keys and your passphrase were not sent to
        our server, to Zerodha or anywhere else. Connecting to Kite (signing in on Zerodha&apos;s
        own login page) is the next step.
      </p>
      <button type="button" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

/** "abcd…wxyz" - enough to recognise the key, not the whole value. */
export function maskMiddle(value: string): string {
  return value.length <= 8 ? '•'.repeat(value.length) : `${value.slice(0, 4)}…${value.slice(-4)}`;
}
