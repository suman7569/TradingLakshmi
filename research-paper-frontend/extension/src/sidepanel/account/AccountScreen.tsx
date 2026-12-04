// Signed-in Account screen (FRONTEND_DESIGN 3.6; ACC-08, -09, -12..-16): profile, change password,
// change email, sessions with revoke, security events, data export, account deletion.
// No 2FA section: TOTP is not in the first release (U-6 / D3).
import { zodResolver } from '@hookform/resolvers/zod';
import type { AppError } from '@ocl/shared';
import {
  CurrentPassword,
  Email,
  type MeResponse,
  NewPassword,
  type SecurityEventDto,
  type SessionDto,
} from '@ocl/shared';
import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { asAppError, useAccountApi } from './accountApi';
import { applyFieldErrors, Field, Notice, retryText, SubmitButton } from './forms';

export interface AccountScreenProps {
  /** Signed out (logout, deletion, or the session ended): back to the signed-out screens. */
  onSignedOut: (notice?: string) => void;
}

const SESSION_GONE = new Set(['SESSION_EXPIRED', 'NOT_SIGNED_IN']);

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const when = (iso: string): string => dateTime.format(new Date(iso));

/** Plain names for security event types (AUTH_DESIGN 13). */
const EVENT_LABELS: Readonly<Record<string, string>> = {
  REGISTERED: 'Account created',
  EMAIL_VERIFIED: 'Email confirmed',
  LOGIN_SUCCESS: 'Signed in',
  LOGIN_FAILED: 'Failed sign-in',
  ACCOUNT_LOCKED_TEMPORARILY: 'Sign-in paused after failed attempts',
  REFRESH_TOKEN_REUSE: 'Device signed out for safety',
  LOGOUT: 'Signed out',
  LOGOUT_ALL: 'Signed out everywhere',
  SESSION_REVOKED: 'Device signed out',
  PASSWORD_RESET_REQUESTED: 'Password reset requested',
  PASSWORD_RESET: 'Password reset',
  PASSWORD_CHANGED: 'Password changed',
  EMAIL_CHANGE_REQUESTED: 'Email change requested',
  EMAIL_CHANGED: 'Email changed',
  DATA_EXPORTED: 'Data downloaded',
  ACCOUNT_DELETION_REQUESTED: 'Deletion requested',
  ACCOUNT_DELETION_CANCELLED: 'Deletion cancelled',
};

export function AccountScreen({ onSignedOut }: AccountScreenProps): React.JSX.Element {
  const request = useAccountApi();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Ends the screen when the session is gone; otherwise returns the message to show. */
  const handle = useCallback(
    (raw: unknown): AppError => {
      const e = asAppError(raw);
      if (SESSION_GONE.has(e.code)) onSignedOut(e.userMessage);
      return e;
    },
    [onSignedOut],
  );

  useEffect(() => {
    request('account.me', {}).then(setMe, (raw: unknown) => {
      setError(handle(raw).userMessage);
    });
  }, [request, handle]);

  const logout = async (): Promise<void> => {
    await request('account.logout', {}).catch(() => undefined); // clears locally regardless
    onSignedOut('You are signed out.');
  };

  return (
    <section aria-labelledby="account-title">
      <div className="title-row">
        <h2 id="account-title">Account</h2>
        <button type="button" onClick={() => void logout()}>
          Sign out
        </button>
      </div>
      {error === null ? null : <Notice kind="error">{error}</Notice>}
      <Profile me={me} />
      <ChangePassword handle={handle} />
      <ChangeEmail handle={handle} />
      <Sessions handle={handle} onSignedOut={onSignedOut} />
      <SecurityEvents handle={handle} />
      <DangerZone handle={handle} onSignedOut={onSignedOut} />
    </section>
  );
}

type Handle = (raw: unknown) => AppError;

function Profile({ me }: { me: MeResponse | null }): React.JSX.Element {
  return (
    <section aria-labelledby="profile-title" className="card">
      <h3 id="profile-title">Profile</h3>
      {me === null ? (
        <p aria-busy="true">Loading...</p>
      ) : (
        <dl>
          <dt>Display name</dt>
          <dd data-testid="profile-name">{me.displayName ?? '-'}</dd>
          <dt>Email</dt>
          <dd data-testid="profile-email">{me.email}</dd>
          <dt>Member since</dt>
          <dd>{when(me.createdAt)}</dd>
        </dl>
      )}
    </section>
  );
}

const PasswordForm = z
  .object({ currentPassword: CurrentPassword, newPassword: NewPassword, repeat: z.string() })
  .refine((v) => v.newPassword === v.repeat, {
    path: ['repeat'],
    message: 'The two passwords are not the same.',
  });
type PasswordForm = z.infer<typeof PasswordForm>;

function ChangePassword({ handle }: { handle: Handle }): React.JSX.Element {
  const request = useAccountApi();
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const { register, handleSubmit, setError, reset, formState } = useForm<PasswordForm>({
    resolver: zodResolver(PasswordForm),
    defaultValues: { currentPassword: '', newPassword: '', repeat: '' },
  });
  const onSubmit = async (v: PasswordForm): Promise<void> => {
    setNotice(null);
    try {
      await request('account.changePassword', {
        currentPassword: v.currentPassword,
        newPassword: v.newPassword,
      });
      reset();
      setNotice({ kind: 'ok', text: 'Password changed. Your other devices were signed out.' });
    } catch (raw: unknown) {
      const e = handle(raw);
      if (e.code === 'INVALID_CREDENTIALS') {
        setError('currentPassword', { type: 'server', message: 'Current password is incorrect.' });
        return;
      }
      if (applyFieldErrors(e, setError, ['newPassword'])) return;
      setNotice({ kind: 'error', text: e.userMessage + retryText(e) });
    }
  };
  return (
    <section aria-labelledby="pw-title" className="card">
      <h3 id="pw-title">Change password</h3>
      <form
        noValidate
        aria-busy={formState.isSubmitting}
        onSubmit={(e) => void handleSubmit(onSubmit)(e)}
      >
        <Field
          label="Current password"
          type="password"
          autoComplete="current-password"
          registration={register('currentPassword')}
          error={formState.errors.currentPassword}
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
        {notice === null ? null : <Notice kind={notice.kind}>{notice.text}</Notice>}
        <SubmitButton busy={formState.isSubmitting}>Change password</SubmitButton>
      </form>
    </section>
  );
}

const EmailChangeForm = z.object({ newEmail: Email, currentPassword: CurrentPassword });
type EmailChangeForm = z.infer<typeof EmailChangeForm>;

function ChangeEmail({ handle }: { handle: Handle }): React.JSX.Element {
  const request = useAccountApi();
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const { register, handleSubmit, setError, reset, formState } = useForm<EmailChangeForm>({
    resolver: zodResolver(EmailChangeForm),
    defaultValues: { newEmail: '', currentPassword: '' },
  });
  const onSubmit = async (v: EmailChangeForm): Promise<void> => {
    setNotice(null);
    try {
      await request('account.changeEmail', v);
      reset();
      setNotice({
        kind: 'ok',
        text: `Check the inbox of ${v.newEmail} and confirm the link. Your address stays the same until then.`,
      });
    } catch (raw: unknown) {
      const e = handle(raw);
      if (e.code === 'INVALID_CREDENTIALS') {
        setError('currentPassword', { type: 'server', message: 'Current password is incorrect.' });
        return;
      }
      if (applyFieldErrors(e, setError, ['newEmail'])) return;
      setNotice({ kind: 'error', text: e.userMessage + retryText(e) });
    }
  };
  return (
    <section aria-labelledby="email-title" className="card">
      <h3 id="email-title">Change email</h3>
      <form
        noValidate
        aria-busy={formState.isSubmitting}
        onSubmit={(e) => void handleSubmit(onSubmit)(e)}
      >
        <Field
          label="New email"
          type="email"
          autoComplete="email"
          registration={register('newEmail')}
          error={formState.errors.newEmail}
        />
        <Field
          label="Current password"
          type="password"
          autoComplete="current-password"
          registration={register('currentPassword')}
          error={formState.errors.currentPassword}
        />
        {notice === null ? null : <Notice kind={notice.kind}>{notice.text}</Notice>}
        <SubmitButton busy={formState.isSubmitting}>Change email</SubmitButton>
      </form>
    </section>
  );
}

function Sessions({
  handle,
  onSignedOut,
}: {
  handle: Handle;
  onSignedOut: (n?: string) => void;
}): React.JSX.Element {
  const request = useAccountApi();
  const [sessions, setSessions] = useState<SessionDto[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    request('account.sessions', {}).then(setSessions, (raw: unknown) => {
      setNotice(handle(raw).userMessage);
    });
  }, [request, handle]);
  useEffect(load, [load]);

  const revoke = async (id: string): Promise<void> => {
    setBusyId(id);
    setNotice(null);
    try {
      await request('account.revokeSession', { id });
      load();
    } catch (raw: unknown) {
      const e = handle(raw);
      if (e.code === 'NOT_FOUND') load();
      else setNotice(e.userMessage);
    } finally {
      setBusyId(null);
    }
  };

  const logoutAll = async (): Promise<void> => {
    setBusyId('all');
    setNotice(null);
    try {
      await request('account.logoutAll', {});
      onSignedOut('You were signed out on every device.');
    } catch (raw: unknown) {
      const e = handle(raw); // an ended session already leaves the screen
      setNotice(`Could not sign out other devices. ${e.userMessage}`);
      setBusyId(null);
    }
  };

  return (
    <section aria-labelledby="sessions-title" className="card">
      <h3 id="sessions-title">Sessions</h3>
      {sessions === null ? (
        <p aria-busy="true">Loading...</p>
      ) : (
        <ul className="plain" aria-label="Signed-in devices">
          {sessions.map((s) => (
            <li key={s.id} data-testid="session-row">
              <span className="device">{s.deviceLabel ?? 'Unknown device'}</span>
              {s.current ? <strong> (this device)</strong> : null}
              <br />
              <span className="muted">
                last used {when(s.lastUsedAt)} · signed in {when(s.createdAt)}
              </span>
              {s.current ? null : (
                <button
                  type="button"
                  className="small"
                  disabled={busyId !== null}
                  aria-busy={busyId === s.id}
                  aria-label={`Sign out ${s.deviceLabel ?? 'this device'}`}
                  onClick={() => void revoke(s.id)}
                >
                  Sign out
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {notice === null ? null : <Notice kind="error">{notice}</Notice>}
      <button type="button" disabled={busyId !== null} onClick={() => void logoutAll()}>
        Sign out all devices
      </button>
    </section>
  );
}

const EVENTS_PAGE = 10;

function SecurityEvents({ handle }: { handle: Handle }): React.JSX.Element {
  const request = useAccountApi();
  const [items, setItems] = useState<SecurityEventDto[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadPage = useCallback(
    async (from: string | null) => {
      setBusy(true);
      try {
        const page = await request('account.securityEvents', { cursor: from, limit: EVENTS_PAGE });
        setItems((prev) => (from === null ? page.items : [...prev, ...page.items]));
        setCursor(page.nextCursor);
        setDone(page.nextCursor === null);
      } catch (raw: unknown) {
        setNotice(handle(raw).userMessage);
      } finally {
        setBusy(false);
      }
    },
    [request, handle],
  );
  useEffect(() => {
    void loadPage(null);
  }, [loadPage]);

  return (
    <section aria-labelledby="events-title" className="card">
      <h3 id="events-title">Security events</h3>
      <ul className="plain" aria-label="Recent security events" aria-busy={busy}>
        {items.map((e, i) => (
          <li key={`${e.occurredAt}-${String(i)}`} data-testid="event-row">
            {when(e.occurredAt)} · {EVENT_LABELS[e.type] ?? e.type}
            {e.ipMasked === null ? null : <span className="muted"> · {e.ipMasked}</span>}
          </li>
        ))}
      </ul>
      {notice === null ? null : <Notice kind="error">{notice}</Notice>}
      {done ? null : (
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          onClick={() => void loadPage(cursor)}
        >
          Load more
        </button>
      )}
    </section>
  );
}

const ReauthForm = z.object({ currentPassword: CurrentPassword });
type ReauthForm = z.infer<typeof ReauthForm>;
const DeleteForm = z.object({
  currentPassword: CurrentPassword,
  confirm: z.string().refine((v): boolean => v === 'DELETE', 'Type DELETE in capital letters.'),
});
type DeleteForm = z.infer<typeof DeleteForm>;

function DangerZone({
  handle,
  onSignedOut,
}: {
  handle: Handle;
  onSignedOut: (n?: string) => void;
}): React.JSX.Element {
  const request = useAccountApi();
  const [needsPassword, setNeedsPassword] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const reauth = useForm<ReauthForm>({
    resolver: zodResolver(ReauthForm),
    defaultValues: { currentPassword: '' },
  });
  const del = useForm<DeleteForm>({
    resolver: zodResolver(DeleteForm),
    defaultValues: { currentPassword: '', confirm: '' },
  });

  const download = async (): Promise<void> => {
    setExporting(true);
    setNotice(null);
    try {
      const data = await request('account.export', {});
      saveJson(data, `account-export-${data.exportedAt.slice(0, 10)}.json`);
      setNotice({ kind: 'ok', text: 'Your data was downloaded.' });
      setNeedsPassword(false);
    } catch (raw: unknown) {
      const e = handle(raw);
      if (e.code === 'RECENT_AUTH_REQUIRED') setNeedsPassword(true);
      else setNotice({ kind: 'error', text: e.userMessage + retryText(e) });
    } finally {
      setExporting(false);
    }
  };

  const confirmPassword = async (v: ReauthForm): Promise<void> => {
    try {
      await request('account.reauth', v);
      reauth.reset();
      await download();
    } catch (raw: unknown) {
      const e = handle(raw);
      if (e.code === 'INVALID_CREDENTIALS')
        reauth.setError('currentPassword', { type: 'server', message: 'Password is incorrect.' });
      else setNotice({ kind: 'error', text: e.userMessage + retryText(e) });
    }
  };

  const deleteAccount = async (v: DeleteForm): Promise<void> => {
    try {
      const result = await request('account.delete', {
        currentPassword: v.currentPassword,
        confirm: 'DELETE',
      });
      onSignedOut(
        result.status === 'DELETED' || result.effectiveAt === null
          ? 'Your account was deleted.'
          : `Your account will be deleted on ${when(result.effectiveAt)}. Sign in before then to cancel.`,
      );
    } catch (raw: unknown) {
      const e = handle(raw);
      if (e.code === 'INVALID_CREDENTIALS')
        del.setError('currentPassword', { type: 'server', message: 'Password is incorrect.' });
      else setNotice({ kind: 'error', text: e.userMessage + retryText(e) });
    }
  };

  return (
    <section aria-labelledby="danger-title" className="card danger">
      <h3 id="danger-title">Your data</h3>
      <button
        type="button"
        disabled={exporting}
        aria-busy={exporting}
        onClick={() => void download()}
      >
        Download my data
      </button>
      {needsPassword ? (
        <form
          noValidate
          aria-label="Confirm your password"
          onSubmit={(e) => void reauth.handleSubmit(confirmPassword)(e)}
        >
          <Field
            label="Password"
            type="password"
            autoComplete="current-password"
            hint="For your safety, confirm your password to download your data."
            registration={reauth.register('currentPassword')}
            error={reauth.formState.errors.currentPassword}
          />
          <SubmitButton busy={reauth.formState.isSubmitting}>Confirm and download</SubmitButton>
        </form>
      ) : null}
      {notice === null ? null : <Notice kind={notice.kind}>{notice.text}</Notice>}
      <h4>Delete account</h4>
      <p>
        This deletes your account and synced preferences after a 7-day grace period. Your Kite keys,
        journal and market data stay in this browser; clear them separately in Settings.
      </p>
      <form
        noValidate
        aria-label="Delete account"
        aria-busy={del.formState.isSubmitting}
        onSubmit={(e) => void del.handleSubmit(deleteAccount)(e)}
      >
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          registration={del.register('currentPassword')}
          error={del.formState.errors.currentPassword}
        />
        <Field
          label="Type DELETE to confirm"
          autoComplete="off"
          registration={del.register('confirm')}
          error={del.formState.errors.confirm}
        />
        <SubmitButton busy={del.formState.isSubmitting}>Delete permanently</SubmitButton>
      </form>
    </section>
  );
}

/** Saves JSON as a file via a temporary object URL (no network, no extra permission). */
function saveJson(data: unknown, fileName: string): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
