// Signed-out screens (FRONTEND_DESIGN 3.1-3.5): Welcome, Register, Verify notice, Login, Forgot,
// Reset (deep link / pasted link), Cancel deletion. React Hook Form + zod rules that mirror the
// backend (packages/shared/src/api/schemas.ts); the backend stays the authority.
import { zodResolver } from '@hookform/resolvers/zod';
import {
  containsEmailLocalPart,
  CurrentPassword,
  DisplayName,
  Email,
  LinkToken,
  NewPassword,
  type UserSummary,
} from '@ocl/shared';
import { useEffect, useState } from 'react';
import { useForm, type UseFormRegisterReturn } from 'react-hook-form';
import { z } from 'zod';
import { asAppError, useAccountApi } from './accountApi';
import { applyFieldErrors, Field, Notice, retryText, SubmitButton } from './forms';
import { maskEmail, type Navigate, tokenFromInput } from './navigation';

// ---------------------------------------------------------------- Welcome

export function WelcomeScreen({ navigate }: { navigate: Navigate }): React.JSX.Element {
  return (
    <section aria-labelledby="welcome-title">
      <h2 id="welcome-title">Welcome</h2>
      <p>
        Learn to read option chains with your own Kite data. Educational only. This tool never
        places orders and gives no buy/sell advice.
      </p>
      <div className="actions">
        <button
          type="button"
          onClick={() => {
            navigate({ name: 'login' });
          }}
        >
          Sign in
        </button>
        <button
          type="button"
          onClick={() => {
            navigate({ name: 'register' });
          }}
        >
          Create account
        </button>
      </div>
      <p className="muted">An account only syncs preferences. Everything else works without one.</p>
    </section>
  );
}

// ---------------------------------------------------------------- Register

const RegisterForm = z
  .object({
    email: Email,
    password: NewPassword,
    displayName: DisplayName,
    acceptTerms: z.boolean().refine((v) => v, 'Please accept the Terms.'),
    acceptPrivacy: z.boolean().refine((v) => v, 'Please accept the Privacy Policy.'),
  })
  .superRefine((v, ctx) => {
    if (containsEmailLocalPart(v.password, v.email)) {
      ctx.addIssue({
        code: 'custom',
        path: ['password'],
        message: 'The password must not contain your email address.',
      });
    }
  });
type RegisterForm = z.infer<typeof RegisterForm>;

export function RegisterScreen({ navigate }: { navigate: Navigate }): React.JSX.Element {
  const request = useAccountApi();
  const [versions, setVersions] = useState({
    terms: __OCL_TERMS_VERSION__,
    privacy: __OCL_PRIVACY_VERSION__,
  });
  const [notice, setNotice] = useState<string | null>(null);
  const form = useForm<RegisterForm>({
    resolver: zodResolver(RegisterForm),
    defaultValues: {
      email: '',
      password: '',
      displayName: '',
      acceptTerms: false,
      acceptPrivacy: false,
    },
  });
  const { register, handleSubmit, setError, setValue, formState } = form;

  const onSubmit = async (values: RegisterForm): Promise<void> => {
    setNotice(null);
    try {
      await request('account.register', {
        email: values.email,
        password: values.password,
        ...(values.displayName === '' ? {} : { displayName: values.displayName }),
        acceptedTermsVersion: versions.terms,
        acceptedPrivacyVersion: versions.privacy,
      });
      navigate({ name: 'verify', email: values.email });
    } catch (raw: unknown) {
      const error = asAppError(raw);
      if (error.code === 'CONSENT_OUTDATED') {
        const terms = error.safeDetails['termsVersion'];
        const privacy = error.safeDetails['privacyVersion'];
        if (typeof terms === 'string' && typeof privacy === 'string')
          setVersions({ terms, privacy });
        setValue('acceptTerms', false);
        setValue('acceptPrivacy', false);
        setNotice(error.userMessage);
        return;
      }
      if (applyFieldErrors(error, setError, ['email', 'password', 'displayName'])) return;
      setNotice(error.userMessage + retryText(error));
    }
  };

  return (
    <section aria-labelledby="register-title">
      <h2 id="register-title">Create account</h2>
      <form
        noValidate
        aria-busy={formState.isSubmitting}
        onSubmit={(e) => void handleSubmit(onSubmit)(e)}
      >
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          registration={register('email')}
          error={formState.errors.email}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="12-128 characters. Spaces allowed. Avoid common passwords."
          registration={register('password')}
          error={formState.errors.password}
        />
        <Field
          label="Display name (optional)"
          autoComplete="nickname"
          registration={register('displayName')}
          error={formState.errors.displayName}
        />
        <CheckField
          label={`I accept the Terms (${versions.terms})`}
          registration={register('acceptTerms')}
          error={formState.errors.acceptTerms?.message}
        />
        <CheckField
          label={`I accept the Privacy Policy (${versions.privacy})`}
          registration={register('acceptPrivacy')}
          error={formState.errors.acceptPrivacy?.message}
        />
        {notice === null ? null : <Notice kind="error">{notice}</Notice>}
        <SubmitButton busy={formState.isSubmitting}>Create account</SubmitButton>
      </form>
      <p>
        Already have one?{' '}
        <button
          type="button"
          className="link"
          onClick={() => {
            navigate({ name: 'login' });
          }}
        >
          Sign in
        </button>
      </p>
    </section>
  );
}

function CheckField({
  label,
  registration,
  error,
}: {
  label: string;
  registration: UseFormRegisterReturn;
  error: string | undefined;
}): React.JSX.Element {
  const id = `chk-${registration.name}`;
  return (
    <div className="field check">
      <input
        id={id}
        type="checkbox"
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? undefined : `${id}-error`}
        {...registration}
      />
      <label htmlFor={id}>{label}</label>
      {error === undefined ? null : (
        <p id={`${id}-error`} className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Verify notice

const RESEND_COOLDOWN_S = 60;

export function VerifyNoticeScreen({
  email,
  navigate,
}: {
  email: string;
  navigate: Navigate;
}): React.JSX.Element {
  const request = useAccountApi();
  const [wait, setWait] = useState(RESEND_COOLDOWN_S);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => {
      setWait((w) => w - 1);
    }, 1000);
    return () => {
      clearTimeout(t);
    };
  }, [wait]);

  const resend = async (): Promise<void> => {
    setBusy(true);
    setMessage(null);
    try {
      await request('account.resendVerification', { email });
      setMessage({ kind: 'ok', text: 'If this email can be used, a new link is on its way.' });
      setWait(RESEND_COOLDOWN_S);
    } catch (raw: unknown) {
      const error = asAppError(raw);
      setMessage({ kind: 'error', text: error.userMessage + retryText(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="verify-title">
      <h2 id="verify-title">Check your inbox</h2>
      <p>
        If this email can be used, we sent a link to <strong>{maskEmail(email)}</strong>. Open it
        and press Confirm.
      </p>
      <div className="actions">
        <button
          type="button"
          onClick={() => {
            navigate({ name: 'login' });
          }}
        >
          I&apos;ve verified - continue
        </button>
        <button
          type="button"
          disabled={busy || wait > 0}
          aria-busy={busy}
          onClick={() => void resend()}
        >
          {wait > 0 ? `Resend link (available in ${String(wait)} s)` : 'Resend link'}
        </button>
      </div>
      {message === null ? null : <Notice kind={message.kind}>{message.text}</Notice>}
      <p>
        Wrong address?{' '}
        <button
          type="button"
          className="link"
          onClick={() => {
            navigate({ name: 'register' });
          }}
        >
          Start again
        </button>
      </p>
    </section>
  );
}

// ---------------------------------------------------------------- Login

const LoginForm = z.object({ email: Email, password: CurrentPassword });
type LoginForm = z.infer<typeof LoginForm>;

export function LoginScreen({
  navigate,
  notice: initialNotice,
  onSignedIn,
}: {
  navigate: Navigate;
  notice?: string | undefined;
  onSignedIn: (user: UserSummary | null) => void;
}): React.JSX.Element {
  const request = useAccountApi();
  const [notice, setNotice] = useState<{
    kind: 'ok' | 'error';
    text: string;
    unverified?: boolean;
  } | null>(initialNotice === undefined ? null : { kind: 'ok', text: initialNotice });
  const { register, handleSubmit, formState, getValues } = useForm<LoginForm>({
    resolver: zodResolver(LoginForm),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = async (values: LoginForm): Promise<void> => {
    setNotice(null);
    try {
      const status = await request('account.login', values);
      onSignedIn(status.user);
    } catch (raw: unknown) {
      const error = asAppError(raw);
      if (error.code === 'ACCOUNT_DELETION_PENDING') {
        navigate({ name: 'cancelDeletion', email: values.email });
        return;
      }
      setNotice({
        kind: 'error',
        text: error.userMessage + retryText(error),
        unverified: error.code === 'EMAIL_NOT_VERIFIED',
      });
    }
  };

  return (
    <section aria-labelledby="login-title">
      <h2 id="login-title">Sign in</h2>
      <form
        noValidate
        aria-busy={formState.isSubmitting}
        onSubmit={(e) => void handleSubmit(onSubmit)(e)}
      >
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          registration={register('email')}
          error={formState.errors.email}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          registration={register('password')}
          error={formState.errors.password}
        />
        {notice === null ? null : <Notice kind={notice.kind}>{notice.text}</Notice>}
        {notice?.unverified === true ? (
          <button
            type="button"
            onClick={() => {
              navigate({ name: 'verify', email: getValues('email') });
            }}
          >
            Get a new link
          </button>
        ) : null}
        <SubmitButton busy={formState.isSubmitting}>Sign in</SubmitButton>
      </form>
      <div className="actions">
        <button
          type="button"
          className="link"
          onClick={() => {
            navigate({ name: 'forgot' });
          }}
        >
          Forgot password?
        </button>
        <button
          type="button"
          className="link"
          onClick={() => {
            navigate({ name: 'register' });
          }}
        >
          Create account
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- Forgot

const EmailForm = z.object({ email: Email });
type EmailForm = z.infer<typeof EmailForm>;

export function ForgotScreen({ navigate }: { navigate: Navigate }): React.JSX.Element {
  const request = useAccountApi();
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const { register, handleSubmit, formState } = useForm<EmailForm>({
    resolver: zodResolver(EmailForm),
    defaultValues: { email: '' },
  });
  const onSubmit = async (values: EmailForm): Promise<void> => {
    setNotice(null);
    try {
      await request('account.forgotPassword', values);
      // Same text whether or not the account exists (no enumeration).
      setNotice({ kind: 'ok', text: 'If an account exists for this email, we sent a reset link.' });
    } catch (raw: unknown) {
      const error = asAppError(raw);
      setNotice({ kind: 'error', text: error.userMessage + retryText(error) });
    }
  };
  return (
    <section aria-labelledby="forgot-title">
      <h2 id="forgot-title">Reset password</h2>
      <form
        noValidate
        aria-busy={formState.isSubmitting}
        onSubmit={(e) => void handleSubmit(onSubmit)(e)}
      >
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          registration={register('email')}
          error={formState.errors.email}
        />
        {notice === null ? null : <Notice kind={notice.kind}>{notice.text}</Notice>}
        <SubmitButton busy={formState.isSubmitting}>Send reset link</SubmitButton>
      </form>
      <div className="actions">
        <button
          type="button"
          className="link"
          onClick={() => {
            navigate({ name: 'reset', token: '' });
          }}
        >
          I have a reset link
        </button>
        <button
          type="button"
          className="link"
          onClick={() => {
            navigate({ name: 'login' });
          }}
        >
          Back to sign in
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- Reset (deep link)

const ResetForm = z
  .object({
    link: z.string().min(1, 'Paste the link from the email.'),
    newPassword: NewPassword,
    repeat: z.string(),
  })
  .superRefine((v, ctx) => {
    if (!LinkToken.safeParse(tokenFromInput(v.link)).success) {
      ctx.addIssue({
        code: 'custom',
        path: ['link'],
        message: 'This link is not complete. Paste the whole link.',
      });
    }
    if (v.newPassword !== v.repeat) {
      ctx.addIssue({
        code: 'custom',
        path: ['repeat'],
        message: 'The two passwords are not the same.',
      });
    }
  });
type ResetForm = z.infer<typeof ResetForm>;

export function ResetScreen({
  token,
  navigate,
}: {
  token: string;
  navigate: Navigate;
}): React.JSX.Element {
  const request = useAccountApi();
  const [notice, setNotice] = useState<string | null>(null);
  const { register, handleSubmit, setError, formState } = useForm<ResetForm>({
    resolver: zodResolver(ResetForm),
    defaultValues: { link: token, newPassword: '', repeat: '' },
  });
  const onSubmit = async (values: ResetForm): Promise<void> => {
    setNotice(null);
    try {
      await request('account.resetPassword', {
        token: tokenFromInput(values.link),
        newPassword: values.newPassword,
      });
      navigate({
        name: 'login',
        notice: 'Password changed. All devices were signed out - sign in with the new password.',
      });
    } catch (raw: unknown) {
      const error = asAppError(raw);
      if (applyFieldErrors(error, setError, ['newPassword'])) return;
      setNotice(error.userMessage + retryText(error));
    }
  };
  return (
    <section aria-labelledby="reset-title">
      <h2 id="reset-title">Choose a new password</h2>
      <form
        noValidate
        aria-busy={formState.isSubmitting}
        onSubmit={(e) => void handleSubmit(onSubmit)(e)}
      >
        <Field
          label="Reset link from the email"
          autoComplete="off"
          registration={register('link')}
          error={formState.errors.link}
        />
        <Field
          label="New password"
          type="password"
          autoComplete="new-password"
          registration={register('newPassword')}
          error={formState.errors.newPassword}
        />
        <Field
          label="Repeat new password"
          type="password"
          autoComplete="new-password"
          registration={register('repeat')}
          error={formState.errors.repeat}
        />
        {notice === null ? null : <Notice kind="error">{notice}</Notice>}
        <SubmitButton busy={formState.isSubmitting}>Set new password</SubmitButton>
      </form>
      <button
        type="button"
        className="link"
        onClick={() => {
          navigate({ name: 'login' });
        }}
      >
        Back to sign in
      </button>
    </section>
  );
}

// ---------------------------------------------------------------- Cancel deletion

const CancelForm = z.object({ email: Email, password: CurrentPassword });
type CancelForm = z.infer<typeof CancelForm>;

export function CancelDeletionScreen({
  email,
  navigate,
}: {
  email: string;
  navigate: Navigate;
}): React.JSX.Element {
  const request = useAccountApi();
  const [notice, setNotice] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<CancelForm>({
    resolver: zodResolver(CancelForm),
    defaultValues: { email, password: '' },
  });
  const onSubmit = async (values: CancelForm): Promise<void> => {
    setNotice(null);
    try {
      await request('account.cancelDeletion', values);
      navigate({ name: 'login', notice: 'Deletion cancelled. You can sign in again.' });
    } catch (raw: unknown) {
      const error = asAppError(raw);
      setNotice(error.userMessage + retryText(error));
    }
  };
  return (
    <section aria-labelledby="cancel-title">
      <h2 id="cancel-title">Account scheduled for deletion</h2>
      <p>This account will be deleted soon. Enter your password to cancel the deletion.</p>
      <form
        noValidate
        aria-busy={formState.isSubmitting}
        onSubmit={(e) => void handleSubmit(onSubmit)(e)}
      >
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          registration={register('email')}
          error={formState.errors.email}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          registration={register('password')}
          error={formState.errors.password}
        />
        {notice === null ? null : <Notice kind="error">{notice}</Notice>}
        <SubmitButton busy={formState.isSubmitting}>Cancel deletion</SubmitButton>
      </form>
      <button
        type="button"
        className="link"
        onClick={() => {
          navigate({ name: 'login' });
        }}
      >
        Back to sign in
      </button>
    </section>
  );
}
