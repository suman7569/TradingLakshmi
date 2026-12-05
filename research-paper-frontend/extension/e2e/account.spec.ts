// Step 3.8 acceptance (owner): register -> fetch the link via the Mailpit API -> verify -> login ->
// see sessions -> logout, with the built extension against the REAL local backend (make up +
// make be-run, or the CI job "account e2e"). Needs OCL_E2E_BACKEND=1 and a build made with
// OCL_API_BASE_URL=http://localhost:8080; skipped otherwise so `make e2e` works without a backend.
import { expect, test } from './fixtures';

const BACKEND = process.env['OCL_API_BASE_URL'] ?? 'http://localhost:8080';
const MAILPIT = process.env['OCL_E2E_MAILPIT'] ?? 'http://localhost:8025';
const PASSWORD = 'e2e long passphrase for the account test';

interface MailpitList {
  messages: { ID: string; To: { Address: string }[] }[];
}

/** Polls Mailpit until a mail to `to` arrives; returns the 43-char token from its link. */
async function verificationToken(to: string): Promise<string> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const list = (await (
      await fetch(`${MAILPIT}/api/v1/messages?limit=200`)
    ).json()) as MailpitList;
    const hit = list.messages.find((m) => m.To.some((r) => r.Address.toLowerCase() === to));
    if (hit !== undefined) {
      const mail = (await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json()) as {
        Text: string;
      };
      const match = /\/app\/verify-email#token=([A-Za-z0-9_-]{43})/.exec(mail.Text);
      if (match?.[1] !== undefined) return match[1];
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`no verification mail for ${to} within 30 s`);
}

test.skip(process.env['OCL_E2E_BACKEND'] !== '1', 'needs the local backend (OCL_E2E_BACKEND=1)');

test('@full register -> verify via Mailpit -> login -> sessions -> logout (real backend)', async ({
  context,
  extensionId,
  problems,
}) => {
  test.setTimeout(120_000);
  const email = `e2e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);

  // Register
  await panel.getByRole('button', { name: 'Create account' }).click();
  await panel.getByLabel('Email').fill(email);
  await panel.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await panel.getByLabel('Display name (optional)').fill('E2E');
  await panel.getByLabel(/I accept the Terms/).check();
  await panel.getByLabel(/I accept the Privacy Policy/).check();
  await panel.getByRole('button', { name: 'Create account' }).click();
  await expect(panel.getByRole('heading', { name: 'Check your inbox' })).toBeVisible({
    timeout: 20_000,
  });

  // The real mail, via the Mailpit API -> the backend's landing page -> Confirm
  const token = await verificationToken(email);
  const landing = await context.newPage();
  await landing.goto(`${BACKEND}/app/verify-email#token=${token}`);
  await landing.getByRole('button', { name: 'Confirm my email address' }).click();
  await expect(landing.getByText('Email verified.')).toBeVisible({ timeout: 15_000 });
  await landing.close();

  // Login
  await panel.getByRole('button', { name: "I've verified - continue" }).click();
  await panel.getByLabel('Email').fill(email);
  await panel.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await panel.getByRole('button', { name: 'Sign in' }).click();
  await expect(panel.getByRole('heading', { name: 'Account', exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(panel.getByTestId('profile-email')).toHaveText(email);

  // Sessions: exactly this device
  const rows = panel.getByTestId('session-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('(this device)');
  await expect(rows.first()).toContainText('Chrome on');
  await expect(panel.getByTestId('event-row').first()).toContainText('Signed in');

  // Logout -> signed out, and a reopened panel stays signed out (tokens cleared)
  await panel.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(panel.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(panel.getByRole('status')).toHaveText('You are signed out.');
  await panel.reload();
  await expect(panel.getByRole('heading', { name: 'Welcome', exact: true })).toBeVisible();

  console.log(`[info] account e2e passed for ${email.replace(/^(.).*@/, '$1***@')}`);
  // Zero console errors/warnings in the extension's own contexts (pages + service worker). The
  // backend's landing page is not the code under test (e.g. the browser's automatic /favicon.ico
  // request is answered 401 by the API security chain).
  const own = problems.filter((p) => !p.source.startsWith(`page ${BACKEND}`));
  expect(own, JSON.stringify(own, null, 2)).toEqual([]);
});
