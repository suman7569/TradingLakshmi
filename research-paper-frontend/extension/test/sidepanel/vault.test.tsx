// @vitest-environment jsdom
// Step 4.5 component tests: Vault card (locked / unlocked), unlock with the visible attempt limit
// (countdown, disabled button, re-enabled after the wait), lock now, auto-lock choice, change
// passphrase (validation + server errors), wipe-all with typed confirmation (also when locked).
import { AppError, type KiteStatus, type VaultStatusResponse } from '@ocl/shared';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KiteConnectionProvider } from '../../src/sidepanel/kite/kiteConnectionContext';
import { KiteSetupProvider, type KiteSetupDeps } from '../../src/sidepanel/kite/kiteSetupApi';
import { VaultSection } from '../../src/sidepanel/vault/VaultSection';
import { waitText } from '../../src/sidepanel/vault/VaultUnlockForm';
import { expectAxePass } from './axeReview';
import './domMatchers';

const base = (extra: Partial<VaultStatusResponse> = {}): VaultStatusResponse => ({
  exists: true,
  unlocked: true,
  autoLockAt: Date.now() + 3_600_000,
  waitUntil: null,
  failures: 0,
  idleMinutes: 60,
  idleChoicesMinutes: [5, 15, 30, 60, 120, 240],
  ...extra,
});
const kiteStatus: KiteStatus = {
  state: 'DISCONNECTED',
  since: 0,
  userIdMasked: null,
  shortName: null,
  vaultUnlocked: true,
  expiresAt: null,
  staleSince: null,
  reason: null,
};

function setup(
  vault: VaultStatusResponse,
  handlers: Record<string, (p: unknown) => Promise<unknown>> = {},
  opts: { minPassphraseLength?: number } = {},
) {
  const calls: { type: string; payload: unknown }[] = [];
  let current = vault;
  const all: Record<string, (p: unknown) => Promise<unknown>> = {
    'vault.status': () => Promise.resolve(current),
    'kite.status': () => Promise.resolve(kiteStatus),
    'vault.lock': () => {
      current = { ...current, unlocked: false, autoLockAt: null };
      return Promise.resolve({});
    },
    'vault.unlock': () => {
      current = { ...current, unlocked: true };
      return Promise.resolve({});
    },
    'vault.setAutoLock': (p) => {
      current = { ...current, idleMinutes: (p as { idleMinutes: number }).idleMinutes };
      return Promise.resolve({});
    },
    'vault.changePassphrase': () => Promise.resolve({}),
    'vault.reset': () => {
      current = { ...current, exists: false, unlocked: false };
      return Promise.resolve({ remote: 'NOT_NEEDED' });
    },
    ...handlers,
  };
  const deps: KiteSetupDeps = {
    request: ((type: string, payload: unknown) => {
      calls.push({ type, payload });
      const h = all[type];
      if (h === undefined) return Promise.reject(new Error(`unexpected ${type}`));
      return h(payload);
    }) as KiteSetupDeps['request'],
    redirectUrl: () => 'https://x.chromiumapp.org/',
    copyText: () => Promise.resolve(),
    launchWebAuthFlow: () => Promise.reject(new Error('not used')),
  };
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
  render(
    <KiteSetupProvider value={deps}>
      <KiteConnectionProvider>
        <VaultSection {...opts} />
      </KiteConnectionProvider>
    </KiteSetupProvider>,
  );
  return { user, calls, types: () => calls.map((c) => c.type) };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true }); // real time flows; tests may jump ahead
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('vault card', () => {
  it('hidden when there is no vault', async () => {
    setup(base({ exists: false, unlocked: false }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('heading', { name: 'Vault' })).toBeNull();
  });

  it('unlocked: shows the auto-lock time + idle choice; Lock now locks', async () => {
    const { user, types } = setup(base());
    const state = await screen.findByTestId('vault-state');
    await expectAxePass(document.body, 'unlocked vault');
    expect(state.textContent).toMatch(
      /^Unlocked\. Locks automatically at .+ or after 1 hour without use\.$/,
    );
    await user.click(screen.getByRole('button', { name: 'Lock now' }));
    expect(await screen.findByTestId('vault-state')).toHaveTextContent('Locked.');
    expect(screen.getByRole('status')).toHaveTextContent('Vault locked.');
    expect(types()).toContain('vault.lock');
  });

  it('auto-lock choice sends vault.setAutoLock with the picked minutes', async () => {
    const { user, calls } = setup(base());
    const select = await screen.findByLabelText('Lock automatically after');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      '5 minutes without use',
      '15 minutes without use',
      '30 minutes without use',
      '1 hour without use',
      '2 hours without use',
      '4 hours without use',
    ]);
    await user.selectOptions(select, '15');
    expect(calls.find((c) => c.type === 'vault.setAutoLock')?.payload).toEqual({ idleMinutes: 15 });
    expect(await screen.findByTestId('vault-state')).toHaveTextContent('15 minutes without use');
  });
});

describe('unlock with the local attempt limit', () => {
  it('wrong passphrase -> message on the field; the 5th starts a visible countdown, button disabled', async () => {
    let n = 0;
    const { user } = setup(base({ unlocked: false, autoLockAt: null }), {
      'vault.unlock': () => {
        n++;
        return Promise.reject(
          new AppError('VAULT_WRONG_PASSPHRASE', {
            safeDetails: n < 5 ? { failures: n } : { failures: n, waitUntil: Date.now() + 30_000 },
          }),
        );
      },
    });
    const field = await screen.findByLabelText('Vault passphrase');
    const button = screen.getByRole('button', { name: 'Unlock vault' });
    for (let i = 0; i < 4; i++) {
      await user.clear(field);
      await user.type(field, 'wrong');
      await user.click(button);
      expect(await screen.findByText('Wrong passphrase.')).toBeInTheDocument();
      expect(screen.queryByTestId('vault-wait')).toBeNull();
    }
    await user.clear(field);
    await user.type(field, 'wrong');
    await user.click(button);
    expect(await screen.findByTestId('vault-wait')).toHaveTextContent('You can try again in 0:30.');
    expect(screen.getByRole('button', { name: 'Unlock vault' })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByTestId('vault-wait')).toHaveTextContent('0:20');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(21_000);
    });
    expect(screen.queryByTestId('vault-wait')).toBeNull();
    expect(screen.getByRole('button', { name: 'Unlock vault' })).not.toBeDisabled();
  });

  it('opening the panel during a wait shows the countdown at once (from vault.status)', async () => {
    setup(base({ unlocked: false, autoLockAt: null, failures: 6, waitUntil: Date.now() + 61_000 }));
    expect(await screen.findByTestId('vault-wait')).toHaveTextContent('1:01');
    await expectAxePass(document.body, 'locked vault with retry wait');
    expect(screen.getByRole('button', { name: 'Unlock vault' })).toBeDisabled();
  });

  it('VAULT_WAIT from the worker (another page tried) also starts the countdown', async () => {
    const { user } = setup(base({ unlocked: false, autoLockAt: null }), {
      'vault.unlock': () =>
        Promise.reject(
          new AppError('VAULT_WAIT', { safeDetails: { until: Date.now() + 300_000 } }),
        ),
    });
    await user.type(await screen.findByLabelText('Vault passphrase'), 'right one');
    await user.click(screen.getByRole('button', { name: 'Unlock vault' }));
    expect(await screen.findByTestId('vault-wait')).toHaveTextContent('5:00');
    expect(
      screen.getByText('Too many wrong passphrases. Please wait before trying again.'),
    ).toBeInTheDocument();
  });

  it('right passphrase -> unlocked', async () => {
    const { user } = setup(base({ unlocked: false, autoLockAt: null }));
    const field = await screen.findByLabelText('Vault passphrase');
    await expectAxePass(document.body, 'vault unlock form');
    await user.type(field, 'four unrelated words here');
    await user.click(screen.getByRole('button', { name: 'Unlock vault' }));
    expect(await screen.findByTestId('vault-state')).toHaveTextContent('Unlocked.');
    await expectAxePass(document.body, 'vault unlocked after submit');
  });

  it('waitText formats m:ss', () => {
    expect(waitText(30_000)).toBe('0:30');
    expect(waitText(900_000)).toBe('15:00');
    expect(waitText(1)).toBe('0:01');
  });
});

describe('change passphrase', () => {
  it('checks: length, repeat, different from current - nothing sent until valid', async () => {
    const { user, types } = setup(base(), {}, { minPassphraseLength: 12 });
    await user.click(await screen.findByRole('button', { name: 'Change passphrase' }));
    const form = screen.getByRole('form', { name: 'Change vault passphrase' });
    await user.type(within(form).getByLabelText('Current passphrase'), 'four unrelated words here');
    await user.type(within(form).getByLabelText('New passphrase'), 'short');
    await user.type(within(form).getByLabelText('Repeat new passphrase'), 'other');
    await user.click(within(form).getByRole('button', { name: 'Change passphrase' }));
    expect(await within(form).findByText('Use at least 12 characters.')).toBeInTheDocument();
    expect(within(form).getByText('The two new passphrases are not the same.')).toBeInTheDocument();
    expect(types()).not.toContain('vault.changePassphrase');
  });

  it('success -> notice; the passphrases travel once to the worker', async () => {
    const { user, calls } = setup(base());
    await user.click(await screen.findByRole('button', { name: 'Change passphrase' }));
    const form = screen.getByRole('form', { name: 'Change vault passphrase' });
    await user.type(within(form).getByLabelText('Current passphrase'), 'four unrelated words here');
    await user.type(
      within(form).getByLabelText('New passphrase'),
      'a completely different phrase 2',
    );
    await user.type(
      within(form).getByLabelText('Repeat new passphrase'),
      'a completely different phrase 2',
    );
    await user.click(within(form).getByRole('button', { name: 'Change passphrase' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Passphrase changed.');
    expect(calls.filter((c) => c.type === 'vault.changePassphrase')).toEqual([
      {
        type: 'vault.changePassphrase',
        payload: {
          currentPassphrase: 'four unrelated words here',
          newPassphrase: 'a completely different phrase 2',
        },
      },
    ]);
  });

  it('a wrong current passphrase is shown on that field (and counts as an attempt in the worker)', async () => {
    const { user } = setup(base(), {
      'vault.changePassphrase': () => Promise.reject(new AppError('VAULT_WRONG_PASSPHRASE')),
    });
    await user.click(await screen.findByRole('button', { name: 'Change passphrase' }));
    const form = screen.getByRole('form', { name: 'Change vault passphrase' });
    await user.type(within(form).getByLabelText('Current passphrase'), 'not the passphrase');
    await user.type(
      within(form).getByLabelText('New passphrase'),
      'a completely different phrase 2',
    );
    await user.type(
      within(form).getByLabelText('Repeat new passphrase'),
      'a completely different phrase 2',
    );
    await user.click(within(form).getByRole('button', { name: 'Change passphrase' }));
    const current = within(form).getByLabelText('Current passphrase');
    expect(await within(form).findByText('Wrong passphrase.')).toBeInTheDocument();
    expect(current).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('wipe-all', () => {
  it('traps focus and restores it when the wipe confirmation closes', async () => {
    const { user } = setup(base());
    const trigger = await screen.findByRole('button', { name: 'Wipe vault' });
    await user.click(trigger);
    const dialog = screen.getByRole('alertdialog', { name: 'Wipe the vault?' });
    await expectAxePass(document.body, 'vault wipe confirmation');
    expect(document.activeElement).toBe(dialog);
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(within(dialog).getByLabelText('Type RESET to confirm'));
    await user.keyboard('{Shift>}{Tab}');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('needs RESET typed; Cancel keeps everything', async () => {
    const { user, types } = setup(base());
    await user.click(await screen.findByRole('button', { name: 'Wipe vault' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Wipe the vault?' });
    const go = within(dialog).getByRole('button', { name: 'Wipe everything' });
    expect(go).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Type RESET to confirm'), 'reset');
    expect(go).toBeDisabled(); // exact, case-sensitive
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(types()).not.toContain('vault.reset');
  });

  it('works while LOCKED ("forgot passphrase") and sends the RESET literal', async () => {
    const { user, calls } = setup(base({ unlocked: false, autoLockAt: null }));
    await user.click(await screen.findByRole('button', { name: 'Forgot passphrase? Wipe vault' }));
    const dialog = screen.getByRole('alertdialog');
    await user.type(within(dialog).getByLabelText('Type RESET to confirm'), 'RESET');
    await user.click(within(dialog).getByRole('button', { name: 'Wipe everything' }));
    expect(calls.find((c) => c.type === 'vault.reset')?.payload).toEqual({ confirm: 'RESET' });
    // vault gone -> card disappears
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('heading', { name: 'Vault' })).toBeNull();
  });
});
