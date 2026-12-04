// @vitest-environment jsdom
// Component tests for the Kite card + status bar: connect (Step 4.2) and the Step 4.3 lifecycle
// (status bar per state, one-click reconnect after expiry with stale data note, disconnect, forget
// with a confirmation, live status updates). The worker is faked at the bus boundary.
import { AppError, type KiteStatus } from '@ocl/shared';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KiteConnectionProvider } from '../../src/sidepanel/kite/kiteConnectionContext';
import { KiteSetupProvider, type KiteSetupDeps } from '../../src/sidepanel/kite/kiteSetupApi';
import { KiteSection } from '../../src/sidepanel/kite/KiteSection';
import { KiteStatusBar } from '../../src/sidepanel/kite/KiteStatusBar';
import './domMatchers';
import { expectAxePass } from './axeReview';

const LOGIN_URL =
  'https://kite.zerodha.com/connect/login?v=3&api_key=kitetestkey1234&redirect_params=state%3Dx';
const FINAL =
  'https://meifdjhfogjajeieamkoadpeigcaglpp.chromiumapp.org/?status=success&request_token=abcdef123';

const st = (state: KiteStatus['state'], extra: Partial<KiteStatus> = {}): KiteStatus => ({
  state,
  since: 1_795_000_000_000,
  userIdMasked: null,
  shortName: null,
  vaultUnlocked: true,
  expiresAt: null,
  staleSince: null,
  reason: null,
  ...extra,
});
const CONNECTED = st('CONNECTED', {
  userIdMasked: 'AB••34',
  shortName: 'Asha',
  expiresAt: 1_795_100_000_000,
});

function setup(opts: {
  status?: KiteStatus;
  complete?: () => Promise<KiteStatus>;
  launch?: KiteSetupDeps['launchWebAuthFlow'];
  unlock?: () => Promise<Record<string, never>>;
  handlers?: Record<string, (p: unknown) => Promise<unknown>>;
}) {
  const calls: string[] = [];
  const payloads: Record<string, unknown> = {};
  let current = opts.status ?? st('DISCONNECTED');
  const handlers: Record<string, (p: unknown) => Promise<unknown>> = {
    'kite.status': () => Promise.resolve(current),
    'kite.login.prepare': () => Promise.resolve({ loginUrl: LOGIN_URL }),
    'kite.login.complete': () =>
      (opts.complete ?? (() => Promise.resolve(CONNECTED)))().then((s) => {
        current = s;
        return s;
      }),
    'kite.login.cancel': () => {
      current = st('DISCONNECTED', { reason: 'LOGIN_FAILED' });
      return Promise.resolve(current);
    },
    'vault.unlock': () =>
      (opts.unlock ?? (() => Promise.resolve({})))().then((r) => {
        current =
          current.state === 'LOCKED'
            ? { ...current, state: 'DISCONNECTED', vaultUnlocked: true }
            : { ...current, vaultUnlocked: true };
        return r;
      }),
    ...opts.handlers,
  };
  const launch = vi.fn(opts.launch ?? (() => Promise.resolve(FINAL)));
  let onChange: (() => void) | null = null;
  const deps: KiteSetupDeps = {
    request: ((type: string, payload: unknown) => {
      calls.push(type);
      payloads[type] = payload;
      const h = handlers[type];
      if (h === undefined) return Promise.reject(new Error(`unexpected ${type}`));
      return h(payload).then((r) => {
        // a handler that returns a status (or {status}) moves the fake worker's state too
        const s = (r as { status?: KiteStatus } | null)?.status ?? r;
        if (typeof s === 'object' && s !== null && 'state' in s && 'since' in s)
          current = s as KiteStatus;
        return r;
      });
    }) as KiteSetupDeps['request'],
    redirectUrl: () => 'https://x.chromiumapp.org/',
    copyText: () => Promise.resolve(),
    launchWebAuthFlow: launch,
    subscribeStatus: (cb) => {
      onChange = cb;
      return () => {
        onChange = null;
      };
    },
  };
  const user = userEvent.setup();
  render(
    <KiteSetupProvider value={deps}>
      <KiteConnectionProvider>
        <KiteStatusBar />
        <KiteSection onWizard={() => undefined} />
      </KiteConnectionProvider>
    </KiteSetupProvider>,
  );
  /** The worker changed the status (e.g. the 6 AM alarm) -> storage change event. */
  const pushStatus = async (s: KiteStatus): Promise<void> => {
    current = s;
    await act(async () => {
      onChange?.();
      await Promise.resolve();
    });
  };
  return { user, calls, payloads, launch, pushStatus };
}

const bar = (): HTMLElement => screen.getByTestId('kite-statusbar');

afterEach(() => {
  cleanup();
});

describe('Connect Kite (Step 4.2 flow on the new status)', () => {
  it('success: opens the official login URL and shows the masked user id', async () => {
    const { user, calls, launch } = setup({});
    await user.click(await screen.findByRole('button', { name: 'Connect Kite' }));
    expect(await screen.findByTestId('kite-user')).toHaveTextContent('AB••34');
    expect(launch).toHaveBeenCalledWith(LOGIN_URL);
    expect(calls).toEqual(['kite.status', 'kite.login.prepare', 'kite.login.complete']);
    expect(screen.getByRole('status')).toHaveTextContent('Connected to Kite as AB••34.');
    expect(bar()).toHaveAttribute('data-state', 'CONNECTED');
  });

  it('a locked vault asks for the passphrase first, then connects', async () => {
    const { user, calls } = setup({ status: st('LOCKED', { vaultUnlocked: false }) });
    await user.click(await screen.findByRole('button', { name: 'Connect Kite' }));
    expect(await screen.findByRole('form', { name: 'Unlock vault' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Vault passphrase'), 'four unrelated words here');
    await user.click(screen.getByRole('button', { name: 'Unlock and connect' }));
    expect(await screen.findByTestId('kite-user')).toHaveTextContent('AB••34');
    expect(calls.indexOf('vault.unlock')).toBeLessThan(calls.indexOf('kite.login.prepare'));
  });

  it('a wrong passphrase is shown on the field', async () => {
    const { user } = setup({
      status: st('LOCKED', { vaultUnlocked: false }),
      unlock: () => Promise.reject(new AppError('VAULT_WRONG_PASSPHRASE')),
    });
    await user.click(await screen.findByRole('button', { name: 'Connect Kite' }));
    await user.type(await screen.findByLabelText('Vault passphrase'), 'wrong one');
    await user.click(screen.getByRole('button', { name: 'Unlock and connect' }));
    expect(await screen.findByText('Wrong passphrase.')).toBeInTheDocument();
  });

  it('user cancels the Kite window -> "cancelled", worker told (kite.login.cancel), no exchange', async () => {
    const { user, calls } = setup({
      launch: () => Promise.reject(new Error('The user did not approve access.')),
    });
    await user.click(await screen.findByRole('button', { name: 'Connect Kite' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The Kite login was cancelled.');
    expect(calls).toContain('kite.login.cancel');
    expect(calls).not.toContain('kite.login.complete');
    expect(screen.getByRole('button', { name: 'Connect Kite' })).not.toBeDisabled();
  });

  it('auth window launch errors are reported as failures, not user cancellation', async () => {
    const { user, calls } = setup({
      launch: () =>
        Promise.reject(
          new Error(
            'Unable to launch auth window: https://example.test/?api_key=sample&state=secret',
          ),
        ),
    });
    await user.click(await screen.findByRole('button', { name: 'Connect Kite' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Chrome could not open the Kite login window');
    expect(alert).toHaveTextContent('AUTH_WINDOW_LAUNCH_FAILED: Unable to launch auth window');
    expect(alert).not.toHaveTextContent('example.test');
    expect(alert).not.toHaveTextContent('secret');
    expect(calls).toContain('kite.login.cancel');
    expect(calls).not.toContain('kite.login.complete');
  });

  it("a rejected login (wrong secret) shows our message, not Kite's", async () => {
    const { user } = setup({ complete: () => Promise.reject(new AppError('KITE_TOKEN_REJECTED')) });
    await user.click(await screen.findByRole('button', { name: 'Connect Kite' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Check that the API secret matches your app',
    );
  });
});

describe('status bar (KITE-08)', () => {
  const cases: [KiteStatus, string, string | null][] = [
    [st('NOT_CONFIGURED'), 'Kite not set up.', null],
    [st('LOCKED', { vaultUnlocked: false }), 'Vault locked. Kite not connected.', 'Unlock'],
    [st('DISCONNECTED'), 'Kite not connected.', 'Connect'],
    [st('CONNECTING'), 'Waiting for the Kite login...', null],
    [CONNECTED, 'Kite connected as AB••34 until', null],
    [st('ERROR', { userIdMasked: 'AB••34' }), 'Kite reported a problem', 'Check again'],
    [
      st('EXPIRED', { userIdMasked: 'AB••34', reason: 'DAILY_EXPIRY', staleSince: 1 }),
      'daily expiry time 06:00 (Asia/Kolkata)',
      'Reconnect as AB••34',
    ],
  ];
  it.each(cases)('%#: state shown with its one action', async (status, text, action) => {
    setup({ status });
    expect(await screen.findByTestId('kite-statusbar-text')).toHaveTextContent(text);
    expect(bar()).toHaveAttribute('data-state', status.state);
    const buttons = within(bar()).queryAllByRole('button');
    if (action === null) expect(buttons).toHaveLength(0);
    else expect(buttons.map((b) => b.textContent)).toEqual([action]);
    // announced politely (state changes only)
    expect(screen.getByTestId('kite-statusbar-text')).toHaveAttribute('aria-live', 'polite');
  });

  it('connected with a locked vault says so', async () => {
    setup({ status: { ...CONNECTED, vaultUnlocked: false } });
    expect(await screen.findByTestId('kite-statusbar-text')).toHaveTextContent('Vault locked.');
  });

  it('after an overnight expiry + auto-lock the bar still says the session ended', async () => {
    setup({
      status: st('LOCKED', { vaultUnlocked: false, reason: 'DAILY_EXPIRY', staleSince: 5 }),
    });
    expect(await screen.findByTestId('kite-statusbar-text')).toHaveTextContent(
      'Kite session ended and the vault is locked.',
    );
    expect(screen.getByTestId('kite-stale')).toHaveTextContent('is not updating');
  });
});

describe('expiry while the panel is open', () => {
  it('worker reports EXPIRED -> bar updates live, data marked stale, ONE click reconnects', async () => {
    const { user, pushStatus, launch, calls } = setup({ status: CONNECTED });
    expect(await screen.findByTestId('kite-statusbar-text')).toHaveTextContent('Kite connected');
    await pushStatus(
      st('EXPIRED', {
        userIdMasked: 'AB••34',
        reason: 'TOKEN_REJECTED',
        staleSince: 1_795_050_000_000,
      }),
    );
    expect(await screen.findByTestId('kite-stale')).toHaveTextContent('Data shown is from');
    expect(screen.getByTestId('kite-statusbar-text')).toHaveTextContent(
      'logged out of Kite elsewhere',
    );
    expect(launch).not.toHaveBeenCalled(); // never opens the login window by itself
    await user.click(within(bar()).getByRole('button', { name: 'Reconnect as AB••34' }));
    expect(launch).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('kite-user')).toHaveTextContent('AB••34');
    expect(bar()).toHaveAttribute('data-state', 'CONNECTED');
    expect(screen.queryByTestId('kite-stale')).toBeNull();
    expect(calls.filter((c) => c === 'kite.login.prepare')).toHaveLength(1);
  });
});

describe('disconnect (KITE-06)', () => {
  it('Kite confirms -> "Disconnected" + says Kite web is not logged out', async () => {
    const { user, calls } = setup({
      status: CONNECTED,
      handlers: {
        'kite.disconnect': () =>
          Promise.resolve({
            status: st('DISCONNECTED', { reason: 'USER_DISCONNECTED' }),
            remote: 'INVALIDATED',
          }),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Disconnected. Kite has ended this session. This does not log you out of Kite web',
    );
    expect(calls).toContain('kite.disconnect');
    expect(bar()).toHaveAttribute('data-state', 'DISCONNECTED');
  });

  it('Kite unreachable -> disconnected here anyway, the failure is shown', async () => {
    const { user } = setup({
      status: CONNECTED,
      handlers: {
        'kite.disconnect': () => Promise.resolve({ status: st('DISCONNECTED'), remote: 'FAILED' }),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Kite could not be reached to end the session',
    );
    expect(bar()).toHaveAttribute('data-state', 'DISCONNECTED');
  });
});

describe('forget credentials (KITE-07)', () => {
  it('needs a confirmation; Cancel keeps the keys', async () => {
    const { user, calls } = setup({});
    await user.click(await screen.findByRole('button', { name: 'Forget Kite keys' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Forget your Kite keys?' });
    expect(dialog).toHaveTextContent('Your Kite account itself is not changed.');
    await expectAxePass(document.body, 'Kite key confirmation');
    expect(document.activeElement).toBe(dialog);
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(
      within(dialog).getByRole('button', { name: 'Yes, forget my Kite keys' }),
    );
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Forget Kite keys' }));
    expect(calls).not.toContain('kite.forget');
  });

  it('confirmed -> kite.forget with the FORGET literal -> set-up screen', async () => {
    const { user, payloads } = setup({
      status: CONNECTED,
      handlers: { 'kite.forget': () => Promise.resolve(st('NOT_CONFIGURED')) },
    });
    await user.click(await screen.findByRole('button', { name: 'Forget Kite keys' }));
    await user.click(screen.getByRole('button', { name: 'Yes, forget my Kite keys' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Your Kite keys were removed from this browser.',
    );
    expect(payloads['kite.forget']).toEqual({ confirm: 'FORGET' });
    expect(screen.getByRole('button', { name: 'Set up Kite connection' })).toBeInTheDocument();
    expect(bar()).toHaveAttribute('data-state', 'NOT_CONFIGURED');
  });

  it('locked vault: unlock first, then the confirmation appears (no login started)', async () => {
    const { user, calls } = setup({
      status: st('LOCKED', { vaultUnlocked: false }),
      handlers: { 'kite.forget': () => Promise.resolve(st('NOT_CONFIGURED')) },
    });
    await user.click(await screen.findByRole('button', { name: 'Forget Kite keys' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await user.type(await screen.findByLabelText('Vault passphrase'), 'four unrelated words here');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(calls).toContain('vault.unlock');
    expect(calls).not.toContain('kite.login.prepare');
  });
});

describe('check connection', () => {
  it('worker finds the session expired -> EXPIRED shown with reconnect', async () => {
    const { user } = setup({
      status: CONNECTED,
      handlers: {
        'kite.checkConnection': () =>
          Promise.resolve(
            st('EXPIRED', { userIdMasked: 'AB••34', reason: 'TOKEN_REJECTED', staleSince: 9 }),
          ),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Check connection' }));
    expect(
      await within(bar()).findByRole('button', { name: 'Reconnect as AB••34' }),
    ).toBeInTheDocument();
    expect(bar()).toHaveAttribute('data-state', 'EXPIRED');
  });
});
