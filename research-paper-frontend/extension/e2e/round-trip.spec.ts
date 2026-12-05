// Step 2.2 acceptance: the built extension loads, has the stable id, and a typed ping
// travels side panel -> service worker -> offscreen -> worker -> back with zero
// console errors in any context.
import { API_ORIGIN, builtManifest, expect, EXPECTED_ID, test } from './fixtures';
import { SERVICE_WORKER_SCRIPT } from '../src/core/bus/sender';
import { HiddenContextWatcher } from './hidden-contexts';

test('@fast @full extension loads with the stable dev id and the expected manifest', ({
  extensionId,
}) => {
  expect(extensionId).toBe(EXPECTED_ID);
  const manifest = builtManifest();
  expect(manifest.permissions.sort()).toEqual([
    'alarms',
    'identity',
    'offscreen',
    'sidePanel',
    'storage',
  ]);
  // Step 3.8: plus the backend origin the build was configured with (OCL_API_BASE_URL).
  expect(manifest.host_permissions).toEqual(['https://api.kite.trade/*', `${API_ORIGIN}/*`]);
  // core/bus/sender.ts falls back to this name in offscreen documents (no getManifest there).
  expect(manifest.background.service_worker).toBe(SERVICE_WORKER_SCRIPT);
  expect(manifest.content_scripts).toBeUndefined(); // ADR-008 default
  const csp = manifest.content_security_policy.extension_pages;
  expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|:5173/); // no dev server, no inline code
  expect(csp).toContain(
    `connect-src 'self' https://api.kite.trade wss://ws.kite.trade ${API_ORIGIN}`,
  );
  if (!API_ORIGIN.startsWith('http://localhost')) expect(csp).not.toMatch(/localhost/);
});

test('@fast @full typed ping round-trip is rendered in the side panel with zero console errors', async ({
  context,
  extensionId,
  problems,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);

  await expect(page.getByTestId('ping-status')).toHaveText('ok', { timeout: 15_000 });
  const contexts = await page.getByTestId('ping-hop').locator('td:nth-child(2)').allTextContents();
  expect(contexts).toEqual(['sidepanel', 'service-worker', 'offscreen', 'worker']);

  // A second ping reuses the existing offscreen document (only one may exist).
  await page.getByText('Diagnostics').click(); // Step 3.8: the wiring check moved under Diagnostics
  await page.getByRole('button', { name: 'Ping again' }).click();
  await expect(page.getByTestId('ping-status')).toHaveText('ok', { timeout: 15_000 });

  // Offscreen document and its worker are not Playwright pages: watch them via CDP.
  const hidden = await HiddenContextWatcher.start(context, page);
  console.log(
    `[info] round-trip${String(await page.getByTestId('ping-ms').textContent())}; hidden contexts watched: ${hidden.attachedTargets.join(' | ')}`,
  );
  expect(
    hidden.attachedTargets.some(
      (t) => t.startsWith('background_page') && t.includes('/src/offscreen/'),
    ),
  ).toBe(true);
  expect(hidden.attachedTargets.some((t) => t.startsWith('worker'))).toBe(true);

  for (const path of ['src/popup/index.html', 'src/options/index.html']) {
    const p = await context.newPage();
    await p.goto(`chrome-extension://${extensionId}/${path}`);
    await expect(
      p.getByTestId(path.includes('popup') ? 'popup-title' : 'options-title'),
    ).toBeVisible();
  }

  expect(problems, JSON.stringify(problems, null, 2)).toEqual([]);
  expect(hidden.problems, JSON.stringify(hidden.problems, null, 2)).toEqual([]);
});

test('control: the hidden-context watcher really catches an error in the offscreen document', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  await expect(page.getByTestId('ping-status')).toHaveText('ok', { timeout: 15_000 });
  const hidden = await HiddenContextWatcher.start(context, page);
  await hidden.evaluate('background_page', "console.error('OCL_WATCHER_CONTROL')");
  expect(hidden.problems.map((p) => p.text)).toContain('OCL_WATCHER_CONTROL');
});

test('a page that is not the side panel is refused by the service worker (sender check)', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/options/index.html`);
  const reply: unknown = await page.evaluate((): Promise<unknown> =>
    chrome.runtime.sendMessage({ v: 1, type: 'ping', id: crypto.randomUUID(), hops: [] }),
  );
  expect(reply).toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
});

test('control: service-worker console errors are captured by the fixture', async ({
  context,
  problems,
}) => {
  // Step 2.3 fix: wait for the worker to register (reading serviceWorkers() right after
  // launch raced with registration and failed ~1 run in 2).
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await worker.evaluate(() => {
    console.error('OCL_SW_CONTROL');
  });
  await expect.poll(() => problems.map((p) => p.text)).toContain('OCL_SW_CONTROL');
});

// Note (Step 2.7): Playwright opens pages as tabs, so this cannot reproduce the real side panel
// (which has no tab - the case the old check missed). That case is proven by the unit test
// "sender policy without getManifest" in test/core/bus.test.ts. This test guards the page path.
test('the offscreen document does not answer a page sending the offscreen-only message', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  // The normal ping creates the offscreen document and proves it answers the service worker.
  await expect(page.getByTestId('ping-status')).toHaveText('ok', { timeout: 15_000 });
  // The side panel now sends the offscreen-only message directly: no context may answer it.
  const reply: unknown = await page.evaluate(async (): Promise<unknown> => {
    try {
      return await chrome.runtime.sendMessage({
        v: 1,
        type: 'ping.offscreen',
        target: 'offscreen',
        id: crypto.randomUUID(),
        hops: [],
      });
    } catch (error) {
      return `rejected: ${String(error)}`;
    }
  });
  expect(reply === undefined || (typeof reply === 'string' && reply.startsWith('rejected'))).toBe(
    true,
  );
});
