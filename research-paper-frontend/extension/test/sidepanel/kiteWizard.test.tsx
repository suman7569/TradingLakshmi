// @vitest-environment jsdom
// Step 4.1 component tests: one block per wizard step + validation.
import { AppError } from '@ocl/shared';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KITE_CONFIG, type KiteConfig } from '../../src/config/kiteConfig';
import { KiteSetupProvider, type KiteSetupDeps } from '../../src/sidepanel/kite/kiteSetupApi';
import { KiteWizard } from '../../src/sidepanel/kite/KiteWizard';
import './domMatchers';
import { expectAxePass } from './axeReview';

const REDIRECT = 'https://meifdjhfogjajeieamkoadpeigcaglpp.chromiumapp.org/';
const API_KEY = 'kitetestkey1234';
const API_SECRET = ['kite', 'test', 'secret', 'value', '9876'].join('');
const PASSPHRASE = 'four unrelated words here';

function setup(over: Partial<KiteSetupDeps> = {}, config: KiteConfig = KITE_CONFIG) {
  const calls: { type: string; payload: unknown }[] = [];
  const deps: KiteSetupDeps = {
    request: ((type: string, payload: unknown) => {
      calls.push({ type, payload });
      return Promise.resolve({ saved: true });
    }) as KiteSetupDeps['request'],
    redirectUrl: () => REDIRECT,
    copyText: vi.fn(() => Promise.resolve()),
    launchWebAuthFlow: () => Promise.reject(new Error('not used in the wizard')),
    ...over,
  };
  const onDone = vi.fn();
  const onCancel = vi.fn();
  const user = userEvent.setup();
  render(
    <KiteSetupProvider value={deps}>
      <KiteWizard onDone={onDone} onCancel={onCancel} config={config} />
    </KiteSetupProvider>,
  );
  return { user, deps, calls, onDone, onCancel };
}

const progress = () => screen.getByTestId('wizard-progress').textContent;

async function toStep(user: ReturnType<typeof userEvent.setup>, n: 2 | 3 | 4 | 5): Promise<void> {
  await user.click(screen.getByLabelText(/I have a Connect app/));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  if (n === 2) return;
  await user.click(screen.getByRole('button', { name: 'Next' }));
  if (n === 3) return;
  await user.type(screen.getByLabelText('API key'), API_KEY);
  await user.type(screen.getByLabelText('API secret'), API_SECRET);
  await user.click(screen.getByRole('button', { name: 'Next' }));
  if (n === 4) return;
  await user.type(screen.getByLabelText('Vault passphrase'), PASSPHRASE);
  await user.type(screen.getByLabelText('Repeat passphrase'), PASSPHRASE);
  await user.click(screen.getByLabelText(/cannot be recovered/));
  await user.click(screen.getByRole('button', { name: 'Next' }));
}

afterEach(() => {
  cleanup();
});

describe('step 1: what Kite Connect is + plan', () => {
  it('passes axe on all five wizard steps', async () => {
    const { user } = setup();
    await expectAxePass(document.body, 'Kite wizard step 1');
    await user.click(screen.getByLabelText(/I have a Connect app/));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await expectAxePass(document.body, 'Kite wizard step 2');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await expectAxePass(document.body, 'Kite wizard step 3');
    await user.type(screen.getByLabelText('API key'), API_KEY);
    await user.type(screen.getByLabelText('API secret'), API_SECRET);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await expectAxePass(document.body, 'Kite wizard step 4');
    await user.type(screen.getByLabelText('Vault passphrase'), PASSPHRASE);
    await user.type(screen.getByLabelText('Repeat passphrase'), PASSPHRASE);
    await user.click(screen.getByLabelText(/cannot be recovered/));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await expectAxePass(document.body, 'Kite wizard step 5');
  });

  it('shows the price FROM CONFIG with a "verify on Zerodha\'s site" link', () => {
    const config = structuredClone(KITE_CONFIG);
    config.plans.connect.monthlyPriceInr = 777;
    config.plans.connect.checkedOn = '2026-01-02';
    setup({}, config);
    expect(progress()).toBe('Step 1 of 5: About Kite Connect');
    const price = screen.getByTestId('plan-price');
    expect(price).toHaveTextContent('Rs 777 per month per app as of 2026-01-02');
    const link = within(price).getByRole('link', { name: /Verify the current price on Zerodha/ });
    expect(link).toHaveAttribute('href', KITE_CONFIG.plans.connect.priceCheckUrl);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText(/never places orders/)).toBeInTheDocument();
  });

  it('needs a plan answer before continuing; Back cancels the wizard', async () => {
    const { user, onCancel } = setup();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Please choose one option.');
    await user.click(screen.getByLabelText('Not yet'));
    expect(screen.getByText(/the next step shows how to create one/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('step 2: create the app', () => {
  it('shows the exact redirect URL from chrome.identity and copies it', async () => {
    const { user, deps } = setup();
    await toStep(user, 2);
    expect(progress()).toBe('Step 2 of 5: Create your app');
    expect(screen.getByTestId('redirect-url')).toHaveValue(REDIRECT);
    expect(screen.getByLabelText('Redirect URL')).toHaveAttribute('readonly', '');
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(deps.copyText).toHaveBeenCalledWith(REDIRECT);
    expect(screen.getByRole('status')).toHaveTextContent('Redirect URL copied.');
    expect(screen.getByRole('link', { name: 'Kite developer console' })).toHaveAttribute(
      'href',
      KITE_CONFIG.developerConsoleUrl,
    );
  });

  it('a failed copy tells the user to copy by hand', async () => {
    const { user } = setup({ copyText: () => Promise.reject(new Error('denied')) });
    await toStep(user, 2);
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(screen.getByRole('alert')).toHaveTextContent('copy it by hand');
  });
});

describe('step 3: API key and secret', () => {
  it('validates the format, masks the secret with show/hide, allows paste and trims', async () => {
    const { user, calls } = setup();
    await toStep(user, 3);
    expect(progress()).toBe('Step 3 of 5: API key and secret');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Enter the API key.')).toBeInTheDocument();
    expect(screen.getByText('Enter the API secret.')).toBeInTheDocument();

    const key = screen.getByLabelText('API key');
    const secret = screen.getByLabelText('API secret');
    expect(secret).toHaveAttribute('type', 'password');
    await user.type(key, 'has space');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/does not look like an API key/)).toBeInTheDocument();
    expect(key).toHaveAttribute('aria-invalid', 'true');

    await user.clear(key);
    await user.click(key);
    await user.paste(`  ${API_KEY}  `); // pasted with spaces around
    await user.click(secret);
    await user.paste(API_SECRET);
    await user.click(screen.getByRole('button', { name: 'Show api secret' }));
    expect(secret).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: 'Hide api secret' }));
    expect(secret).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(progress()).toBe('Step 4 of 5: Vault passphrase');

    // Back keeps what was entered
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('API key')).toHaveValue(API_KEY);
    expect(calls).toHaveLength(0); // nothing sent while typing
  });
});

describe('step 4: vault passphrase', () => {
  it('meter, minimum length, matching repeat and the cannot-be-recovered confirmation', async () => {
    const { user } = setup();
    await toStep(user, 4);
    expect(screen.getByText(/We cannot recover this passphrase/)).toBeInTheDocument();
    const pass = screen.getByLabelText('Vault passphrase');
    await user.type(pass, 'short');
    expect(screen.getByTestId('strength-label')).toHaveTextContent('Very weak');
    expect(screen.getByLabelText('Passphrase strength')).toHaveAttribute(
      'aria-valuetext',
      'Very weak',
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(
      screen.getByText('Use at least 12 characters.', { selector: '.error' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Please confirm that you understand this.')).toBeInTheDocument();

    await user.clear(pass);
    await user.type(pass, PASSPHRASE);
    expect(['Strong', 'Very strong']).toContain(screen.getByTestId('strength-label').textContent);
    await user.type(screen.getByLabelText('Repeat passphrase'), `${PASSPHRASE}x`);
    await user.click(screen.getByLabelText(/cannot be recovered/));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('The two passphrases are not the same.')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Repeat passphrase'));
    await user.type(screen.getByLabelText('Repeat passphrase'), PASSPHRASE);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(progress()).toBe('Step 5 of 5: Save');
  });
});

describe('step 5: save to vault + confirmation', () => {
  it('saves exactly once, then confirms that nothing left the browser and clears the form', async () => {
    let finish: () => void = () => undefined;
    const calls: { type: string; payload: unknown }[] = [];
    const { user, onDone } = setup({
      request: (type: string, payload: unknown) => {
        calls.push({ type, payload });
        return new Promise<never>((resolve) => {
          finish = () => {
            (resolve as (v: unknown) => void)({ saved: true });
          };
        });
      },
    });
    await toStep(user, 5);
    expect(screen.getByTestId('summary-key')).toHaveTextContent('kite…1234');
    expect(document.body.innerHTML).not.toContain(API_SECRET);
    await user.click(screen.getByRole('button', { name: 'Save to vault' }));
    const busy = screen.getByRole('button', { name: 'Encrypting...' });
    expect(busy).toBeDisabled();
    finish();
    expect(await screen.findByTestId('nothing-left')).toHaveTextContent(
      'Nothing left this browser.',
    );
    expect(calls).toEqual([
      {
        type: 'kite.saveCredentials',
        payload: { apiKey: API_KEY, apiSecret: API_SECRET, passphrase: PASSPHRASE },
      },
    ]);
    expect(document.body.innerHTML).not.toContain(PASSPHRASE);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('an existing vault is reported, the user can go back', async () => {
    const { user } = setup({
      request: () => Promise.reject(new AppError('VAULT_EXISTS')),
    });
    await toStep(user, 5);
    await user.click(screen.getByRole('button', { name: 'Save to vault' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A vault already exists in this browser.',
    );
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
  });
});
