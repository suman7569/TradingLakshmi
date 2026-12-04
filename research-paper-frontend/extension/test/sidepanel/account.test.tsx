// @vitest-environment jsdom
// Step 3.8 component tests: account screens with a fake service-worker transport. Covers client
// validation mirroring the backend, accessible errors, busy states, server error mapping, the reset
// deep link, the account sections, and that passwords are never logged.
import { type AccountMessages, AppError, type PayloadIn, type ResponseOut } from '@ocl/shared';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import './domMatchers';
import { AccountApiProvider, type AccountRequest } from '../../src/sidepanel/account/accountApi';
import { AccountApp } from '../../src/sidepanel/account/AccountApp';
import { expectAxePass } from './axeReview';

type Key = keyof AccountMessages;
type Impl = {
  [K in Key]?: (payload: PayloadIn<AccountMessages[K]>) => Promise<ResponseOut<AccountMessages[K]>>;
};

const USER = {
  id: '0193a6c4-1111-7000-8000-000000000001',
  displayName: 'Asha',
  emailVerified: true,
  mfaEnabled: false,
};
const ME = {
  ...USER,
  email: 'asha@example.test',
  createdAt: '2026-11-29T10:00:00Z',
  linkedProviders: [],
};
const T = '2026-11-29T10:00:00Z';
const SESSIONS = [
  {
    id: '0193a6c4-2222-7000-8000-000000000001',
    deviceLabel: 'Chrome on Linux',
    createdAt: T,
    lastUsedAt: T,
    expiresAt: T,
    current: true,
  },
  {
    id: '0193a6c4-2222-7000-8000-000000000002',
    deviceLabel: 'Edge on Windows',
    createdAt: T,
    lastUsedAt: T,
    expiresAt: T,
    current: false,
  },
];
const PASSWORD = 'correct horse battery staple';
const TOKEN = 'A'.repeat(43);

/** Fake transport: records calls; unknown types fail loudly. */
function fake(impl: Impl, signedIn = false) {
  const calls: { type: Key; payload: unknown }[] = [];
  const request = (async (type: Key, payload: unknown) => {
    calls.push({ type, payload });
    if (type === 'account.status' && impl[type] === undefined)
      return { signedIn, user: signedIn ? USER : null };
    const fn = impl[type] as ((p: unknown) => Promise<unknown>) | undefined;
    if (fn === undefined) throw new Error(`unexpected call ${type}`);
    return fn(payload);
  }) as AccountRequest;
  return { request, calls, of: (t: Key) => calls.filter((c) => c.type === t) };
}

function renderApp(request: AccountRequest, hash = '') {
  const user = userEvent.setup();
  render(
    <AccountApiProvider value={request}>
      <AccountApp initialHash={hash} />
    </AccountApiProvider>,
  );
  return user;
}

const signedInImpl = (extra: Impl = {}): Impl => ({
  'account.me': () => Promise.resolve(ME),
  'account.sessions': () => Promise.resolve(SESSIONS),
  'account.securityEvents': () =>
    Promise.resolve({
      items: [{ type: 'LOGIN_SUCCESS', occurredAt: T, ipMasked: '203.0.113.x' }],
      nextCursor: null,
    }),
  ...extra,
});

afterEach(() => {
  cleanup();
});

describe('register', () => {
  it('validates like the backend, with accessible, linked error messages', async () => {
    const f = fake({});
    const user = renderApp(f.request);
    const createAccount = await screen.findByRole('button', { name: 'Create account' });
    await expectAxePass(document.body, 'welcome');
    await user.click(createAccount);
    await expectAxePass(document.body, 'account registration');
    await user.type(screen.getByLabelText('Email'), 'asha@example.test');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    const password = screen.getByLabelText('Password');
    expect(password).toHaveAttribute('aria-invalid', 'true');
    const describedBy = password.getAttribute('aria-describedby') ?? '';
    const error = describedBy
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent)
      .join(' ');
    expect(error).toContain('Use at least 12 characters.');
    expect(screen.getByText('Please accept the Terms.')).toHaveAttribute('role', 'alert');
    expect(f.of('account.register')).toHaveLength(0); // nothing sent while invalid

    await user.clear(password);
    await user.type(password, 'my asha password here'); // contains the email local part
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText('The password must not contain your email address.'),
    ).toBeInTheDocument();
  });

  it('sends the accepted versions and shows the verify notice with a masked address', async () => {
    const f = fake({ 'account.register': () => Promise.resolve({ status: 'CHECK_EMAIL' }) });
    const user = renderApp(f.request);
    await user.click(await screen.findByRole('button', { name: 'Create account' }));
    await user.type(screen.getByLabelText('Email'), 'asha@example.test');
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByLabelText(/I accept the Terms/));
    await user.click(screen.getByLabelText(/I accept the Privacy Policy/));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeInTheDocument();
    await expectAxePass(document.body, 'verification notice');
    expect(screen.getByText('a•••@example.test')).toBeInTheDocument();
    expect(f.of('account.register')[0]?.payload).toEqual({
      email: 'asha@example.test',
      password: PASSWORD,
      acceptedTermsVersion: 'test-terms-v1',
      acceptedPrivacyVersion: 'test-privacy-v1',
    });
    // resend is rate-limited client-side too
    expect(
      screen.getByRole('button', { name: /Resend link \(available in \d+ s\)/ }),
    ).toBeDisabled();
  });

  it('server field errors land on the field; outdated consent asks to accept the new versions', async () => {
    const f = fake({
      'account.register': vi
        .fn()
        .mockRejectedValueOnce(
          new AppError('VALIDATION_FAILED', {
            safeDetails: { 'field.0': 'password|PASSWORD_COMMON' },
          }),
        )
        .mockRejectedValueOnce(
          new AppError('CONSENT_OUTDATED', {
            safeDetails: { termsVersion: 't-2', privacyVersion: 'p-2' },
          }),
        ),
    });
    const user = renderApp(f.request);
    await user.click(await screen.findByRole('button', { name: 'Create account' }));
    await user.type(screen.getByLabelText('Email'), 'asha@example.test');
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByLabelText(/I accept the Terms/));
    await user.click(screen.getByLabelText(/I accept the Privacy Policy/));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText('This password is too common. Choose another one.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByLabelText('I accept the Terms (t-2)')).not.toBeChecked();
    expect(screen.getByRole('alert', { name: '' })).toHaveTextContent(
      'The terms or privacy notice changed',
    );
  });
});

describe('login', () => {
  it('is busy while signing in, then opens the account screen', async () => {
    let finish: (v: ResponseOut<AccountMessages['account.login']>) => void = () => undefined;
    const f = fake(
      signedInImpl({
        'account.login': () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      }),
    );
    const user = renderApp(f.request);
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    await expectAxePass(document.body, 'account login');
    await user.type(screen.getByLabelText('Email'), 'asha@example.test');
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    const busy = await screen.findByRole('button', { name: 'Please wait...' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    finish({ signedIn: true, user: USER });
    expect(await screen.findByRole('heading', { name: 'Account' })).toBeInTheDocument();
    await expectAxePass(document.body, 'account profile');
    expect(await screen.findByTestId('profile-email')).toHaveTextContent('asha@example.test');
  });

  it('maps errors: wrong password, unverified email, pending deletion', async () => {
    const f = fake({
      'account.login': vi
        .fn()
        .mockRejectedValueOnce(new AppError('INVALID_CREDENTIALS'))
        .mockRejectedValueOnce(new AppError('EMAIL_NOT_VERIFIED'))
        .mockRejectedValueOnce(new AppError('ACCOUNT_DELETION_PENDING')),
    });
    const user = renderApp(f.request);
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    await user.type(screen.getByLabelText('Email'), 'asha@example.test');
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('button', { name: 'Get a new link' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(
      await screen.findByRole('heading', { name: 'Account scheduled for deletion' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('asha@example.test');
  });

  it('never logs the password (console stays clean through success and failure)', async () => {
    const spies = (['debug', 'info', 'warn', 'error', 'log'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    // Built at runtime so the secret scanner does not flag this fake value.
    const typedPassword = ['Very', 'Private', 'Pass', '123'].join('-');
    const f = fake({ 'account.login': () => Promise.reject(new AppError('INVALID_CREDENTIALS')) });
    const user = renderApp(f.request);
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    await user.type(screen.getByLabelText('Email'), 'asha@example.test');
    await user.type(screen.getByLabelText('Password'), typedPassword);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('alert');
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    expect(logged).not.toContain(typedPassword);
    expect(document.body.innerHTML).not.toContain(typedPassword); // not echoed into the page either
  });
});

describe('forgot and reset', () => {
  it('forgot always shows the same neutral message', async () => {
    const f = fake({ 'account.forgotPassword': () => Promise.resolve({}) });
    const user = renderApp(f.request);
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    await user.click(screen.getByRole('button', { name: 'Forgot password?' }));
    await expectAxePass(document.body, 'forgot password');
    await user.type(screen.getByLabelText('Email'), 'nobody@example.test');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'If an account exists for this email, we sent a reset link.',
    );
  });

  it('the #/reset deep link opens Reset with the token; a pasted link also works', async () => {
    const f = fake({ 'account.resetPassword': () => Promise.resolve({}) });
    const user = renderApp(f.request, `#/reset?token=${TOKEN}`);
    const link = await screen.findByLabelText('Reset link from the email');
    await expectAxePass(document.body, 'reset password');
    expect(link).toHaveValue(TOKEN);
    await user.type(screen.getByLabelText('New password'), PASSWORD);
    await user.type(screen.getByLabelText('Repeat new password'), `${PASSWORD}!`);
    await user.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText('The two passwords are not the same.')).toBeInTheDocument();

    await user.clear(link);
    await user.type(link, `http://localhost:8080/app/reset-password#token=${TOKEN}`);
    await user.clear(screen.getByLabelText('Repeat new password'));
    await user.type(screen.getByLabelText('Repeat new password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Password changed');
    expect(f.of('account.resetPassword')[0]?.payload).toEqual({
      token: TOKEN,
      newPassword: PASSWORD,
    });
  });

  it('an invalid or expired link shows the link message', async () => {
    const f = fake({ 'account.resetPassword': () => Promise.reject(new AppError('LINK_INVALID')) });
    const user = renderApp(f.request, `#/reset?token=${TOKEN}`);
    await user.type(await screen.findByLabelText('New password'), PASSWORD);
    await user.type(screen.getByLabelText('Repeat new password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This link is invalid or has expired.',
    );
  });
});

describe('account screen', () => {
  it('lists sessions with the current device marked and revokes another one', async () => {
    const f = fake(signedInImpl({ 'account.revokeSession': () => Promise.resolve({}) }), true);
    const user = renderApp(f.request);
    const rows = await screen.findAllByTestId('session-row');
    await expectAxePass(document.body, 'signed-in account management');
    expect(rows).toHaveLength(2);
    const currentRow = rows[0];
    if (currentRow === undefined) throw new Error('no session rows');
    expect(within(currentRow).getByText('(this device)')).toBeInTheDocument();
    expect(within(currentRow).queryByRole('button')).toBeNull(); // no "sign out" for itself
    await user.click(screen.getByRole('button', { name: 'Sign out Edge on Windows' }));
    await waitFor(() => {
      expect(f.of('account.revokeSession')).toHaveLength(1);
    });
    expect(f.of('account.revokeSession')[0]?.payload).toEqual({ id: SESSIONS[1]?.id });
    await waitFor(() => {
      expect(f.of('account.sessions').length).toBeGreaterThanOrEqual(2); // reloaded
    });
    expect(await screen.findByText(/Signed in · 203\.0\.113\.x|Signed in/)).toBeInTheDocument();
  });

  it('export asks for the password when the sign-in is not recent, then downloads', async () => {
    const createObjectURL = vi.fn(() => 'blob:test');
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const f = fake(
      signedInImpl({
        'account.export': vi
          .fn()
          .mockRejectedValueOnce(new AppError('RECENT_AUTH_REQUIRED'))
          .mockResolvedValueOnce({ schemaVersion: 1, exportedAt: T }),
        'account.reauth': () => Promise.resolve({}),
      }),
      true,
    );
    const user = renderApp(f.request);
    await user.click(await screen.findByRole('button', { name: 'Download my data' }));
    const form = await screen.findByRole('form', { name: 'Confirm your password' });
    await user.type(within(form).getByLabelText('Password'), PASSWORD);
    await user.click(within(form).getByRole('button', { name: 'Confirm and download' }));
    expect(await screen.findByText('Your data was downloaded.')).toBeInTheDocument();
    expect(f.of('account.reauth')[0]?.payload).toEqual({ currentPassword: PASSWORD });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('delete needs the password and the word DELETE, then signs out with the date', async () => {
    const f = fake(
      signedInImpl({
        'account.delete': () =>
          Promise.resolve({ status: 'DELETION_SCHEDULED', effectiveAt: '2026-12-06T10:00:00Z' }),
      }),
      true,
    );
    const user = renderApp(f.request);
    const form = await screen.findByRole('form', { name: 'Delete account' });
    await user.type(within(form).getByLabelText('Password'), PASSWORD);
    await user.type(within(form).getByLabelText('Type DELETE to confirm'), 'delete');
    await user.click(within(form).getByRole('button', { name: 'Delete permanently' }));
    expect(await within(form).findByText('Type DELETE in capital letters.')).toBeInTheDocument();
    expect(f.of('account.delete')).toHaveLength(0);
    await user.clear(within(form).getByLabelText('Type DELETE to confirm'));
    await user.type(within(form).getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(within(form).getByRole('button', { name: 'Delete permanently' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Your account will be deleted on');
  });

  it('change password: wrong current password is shown on that field', async () => {
    const f = fake(
      signedInImpl({
        'account.changePassword': () => Promise.reject(new AppError('INVALID_CREDENTIALS')),
      }),
      true,
    );
    const user = renderApp(f.request);
    const heading = await screen.findByRole('heading', { name: 'Change password' });
    const section = heading.closest('section');
    if (section === null) throw new Error('no section');
    await user.type(within(section).getByLabelText('Current password'), 'wrong one');
    await user.type(within(section).getByLabelText('New password'), PASSWORD);
    await user.type(within(section).getByLabelText('Repeat new password'), PASSWORD);
    await user.click(within(section).getByRole('button', { name: 'Change password' }));
    expect(await within(section).findByText('Current password is incorrect.')).toBeInTheDocument();
    expect(within(section).getByLabelText('Current password')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });

  it('an ended session sends the user back to sign in with a message', async () => {
    const f = fake(
      signedInImpl({
        'account.me': () => Promise.reject(new AppError('SESSION_EXPIRED')),
        'account.sessions': () => Promise.reject(new AppError('SESSION_EXPIRED')),
        'account.securityEvents': () => Promise.reject(new AppError('SESSION_EXPIRED')),
      }),
      true,
    );
    renderApp(f.request);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your session has ended. Please sign in again.',
    );
  });

  it('sign out everywhere: a failure stays on the screen with an error (Step 3.9 F1)', async () => {
    const f = fake(
      signedInImpl({
        'account.logoutAll': vi
          .fn()
          .mockRejectedValueOnce(new AppError('API_UNAVAILABLE'))
          .mockResolvedValueOnce({}),
      }),
      true,
    );
    const user = renderApp(f.request);
    await user.click(await screen.findByRole('button', { name: 'Sign out all devices' }));
    expect(await screen.findByText(/Could not sign out other devices/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Account', level: 2 })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out all devices' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'You were signed out on every device.',
    );
  });

  it('sign out goes back to the sign-in screen', async () => {
    const f = fake(signedInImpl({ 'account.logout': () => Promise.resolve({}) }), true);
    const user = renderApp(f.request);
    await screen.findByRole('heading', { name: 'Account' });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(f.of('account.logout')).toHaveLength(1);
  });
});

describe('bus contract', () => {
  it('every account message that carries a password is marked sensitive (never logged)', async () => {
    const { accountMessages } = await import('@ocl/shared');
    for (const def of Object.values(accountMessages)) {
      const shape = (def.payload as unknown as { shape?: Record<string, unknown> }).shape ?? {};
      const hasSecret = Object.keys(shape).some((k) => /password/i.test(k));
      expect(def.sensitive || !hasSecret, def.type).toBe(true);
    }
  });
});
