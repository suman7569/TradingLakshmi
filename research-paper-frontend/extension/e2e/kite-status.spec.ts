// Step 4.3 in real Chrome (no Kite call): on a fresh profile the worker reconciles the Kite state to
// NOT_CONFIGURED, sets the toolbar badge/tooltip through chrome.action, and the side panel shows
// the status bar - with zero console errors in any extension context.
import { expect, test } from './fixtures';

test('@fast @full fresh profile: badge + tooltip from the worker, status bar in the side panel', async ({
  context,
  extensionId,
  problems,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);

  const bar = page.getByTestId('kite-statusbar');
  await expect(bar).toHaveAttribute('data-state', 'NOT_CONFIGURED', { timeout: 15_000 });
  await expect(page.getByTestId('kite-statusbar-text')).toHaveText('Kite not set up.');
  await expect(page.getByTestId('kite-statusbar-text')).toHaveAttribute('aria-live', 'polite');
  await expect(page.getByRole('button', { name: 'Set up Kite connection' })).toBeVisible();

  // chrome.action state as set by the worker (read through the worker itself).
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent('serviceworker');
  await expect
    .poll(
      () =>
        worker.evaluate(async () => ({
          text: await chrome.action.getBadgeText({}),
          title: await chrome.action.getTitle({}),
        })),
      { timeout: 10_000 },
    )
    .toEqual({ text: '', title: 'Option Chain Learning Tool - Kite not set up' });
  // No expiry alarm without a session.
  expect(await worker.evaluate(() => chrome.alarms.get('kite.sessionExpiry'))).toBeUndefined();

  expect(problems, JSON.stringify(problems, null, 2)).toEqual([]);
});
