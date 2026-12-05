// Step 5.1 in REAL Chrome against a local MOCK Kite (never real Kite): the extension is BUILT with
// OCL_KITE_API_BASE_URL pointing at the mock (test build only; production builds always use
// https://api.kite.trade and the bundle scan forbids localhost). Flow: set up -> log in through the
// real bus -> the load starts by itself (connect-Kite-first path) -> a 60,000-row NFO dump is
// downloaded + parsed + stored while the side panel's main thread is measured.
//
// Main-thread proof (F2): during the whole load the side panel's event loop never stalls (timer
// gaps + Long Tasks API). CONTROL: a 700 ms busy loop injected into the offscreen document's main
// thread IS seen by the same side-panel monitor - so a parse on the offscreen page (instead of the
// Web Worker) would have failed this test.
//
// Run: OCL_KITE_API_BASE_URL=http://127.0.0.1:18765 OCL_OUT_DIR=dist-kite-mock pnpm build, then
// OCL_E2E_DIST=dist-kite-mock OCL_E2E_KITE_MOCK=1 playwright test e2e/instruments.spec.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { type MockKite, startMockKite } from '../test/kite/mockKiteServer';
import { expect, test } from './fixtures';
import { HiddenContextWatcher } from './hidden-contexts';

const ENABLED = process.env['OCL_E2E_KITE_MOCK'] === '1';
const PORT = Number(process.env['OCL_E2E_KITE_PORT'] ?? '18765');
const API_KEY = 'e2eapikey1234';
const API_SECRET = ['Qe2', 'eSe', 'cre', 'tVa', 'l77'].join('');
const PASS = 'correct horse battery staple';
const FIX = join(import.meta.dirname, '../test/fixtures/instruments');
const NFO_ROWS = 60_000;

function bigNfo(): string {
  const head =
    'instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange';
  const lines = [head];
  for (let i = 0; i < NFO_ROWS; i++) {
    const ce = i % 2 === 0 ? 'CE' : 'PE';
    lines.push(
      `${String(30_000_000 + i)},${String(100_000 + i)},NIFTY26DEC${String(10_000 + i)}${ce},"NIFTY",0,2026-12-29,${String(10_000 + i)},0.05,75,${ce},NFO-OPT,NFO`,
    );
  }
  return lines.join('\n');
}

interface BusReply {
  ok: boolean;
  data?: unknown;
  error?: { code: string };
}
const send = (page: Page, type: string, payload: unknown): Promise<BusReply> =>
  page.evaluate<BusReply, { type: string; payload: unknown }>(
    ({ type, payload }) =>
      chrome.runtime.sendMessage({ v: 1, id: crypto.randomUUID(), type, payload }),
    { type, payload },
  );

/** Installs the main-thread monitor in the page: max gap of a 16 ms timer + longest Long Task. */
const startMonitor = (page: Page) =>
  page.evaluate(() => {
    const m = { maxGap: 0, longest: 0, ticks: 0, last: performance.now() };
    (globalThis as unknown as { __mon: typeof m }).__mon = m;
    setInterval(() => {
      const now = performance.now();
      m.maxGap = Math.max(m.maxGap, now - m.last);
      m.last = now;
      m.ticks++;
    }, 16);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) m.longest = Math.max(m.longest, e.duration);
    }).observe({ type: 'longtask' });
  });
const readMonitor = (page: Page) =>
  page.evaluate(() => {
    const m = (
      globalThis as unknown as {
        __mon: { maxGap: number; longest: number; ticks: number; last: number };
      }
    ).__mon;
    // The gap still open at read time counts too (a read queued behind a block runs before the
    // next timer tick).
    m.maxGap = Math.max(m.maxGap, performance.now() - m.last);
    const out = { maxGap: Math.round(m.maxGap), longest: Math.round(m.longest), ticks: m.ticks };
    m.maxGap = 0;
    m.longest = 0;
    m.ticks = 0;
    m.last = performance.now();
    return out;
  });

let kite: MockKite;
test.beforeAll(async () => {
  if (!ENABLED) return;
  const nfo = bigNfo();
  kite = await startMockKite(API_KEY, API_SECRET, {
    port: PORT,
    extra: (method, path) => {
      const m = /^\/instruments\/([A-Z]+)$/.exec(path);
      if (method !== 'GET' || m === null) return undefined;
      const ex = m[1] ?? '';
      return {
        status: 200,
        body: ex === 'NFO' ? nfo : readFileSync(join(FIX, `${ex}.csv`), 'utf8'),
      };
    },
  });
});
test.afterAll(async () => {
  if (ENABLED) await kite.close();
});

test('@full instruments load: parsed OFF the main thread, stored, progress shown, connect-Kite-first path', async ({
  context,
  extensionId,
  problems,
}) => {
  test.skip(!ENABLED, 'needs the mock-Kite test build (OCL_E2E_KITE_MOCK=1)');
  test.setTimeout(120_000);
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);

  expect(
    (
      await send(page, 'kite.saveCredentials', {
        apiKey: API_KEY,
        apiSecret: API_SECRET,
        passphrase: PASS,
      })
    ).ok,
  ).toBe(true);
  // Not connected yet: the card says "connect Kite first".
  await expect(page.getByTestId('instruments-state')).toHaveAttribute('data-state', 'NEEDS_KITE', {
    timeout: 15_000,
  });

  // Log in through the real bus (the Kite login window is replaced by the redirect it would give).
  const prep = await send(page, 'kite.login.prepare', {});
  const loginUrl = new URL((prep.data as { loginUrl: string }).loginUrl);
  const state =
    new URLSearchParams(loginUrl.searchParams.get('redirect_params') ?? '').get('state') ?? '';
  const redirect = await page.evaluate(() => chrome.identity.getRedirectURL());
  const finalUrl = `${redirect}?${new URLSearchParams({ status: 'success', request_token: kite.issueRequestToken(), state }).toString()}`;

  await startMonitor(page);
  await page.waitForTimeout(300);
  await readMonitor(page); // baseline reset
  const started = Date.now();
  const done = await send(page, 'kite.login.complete', { finalUrl });
  expect(done).toMatchObject({ ok: true, data: { state: 'CONNECTED' } });

  // The load starts by itself; the card shows progress, then the active list.
  await expect(page.getByTestId('instruments-state')).toHaveAttribute('data-state', 'DONE', {
    timeout: 90_000,
  });
  const during = await readMonitor(page);
  console.log(
    `[info] load took ${String(Date.now() - started)} ms; side panel main thread: max timer gap ${String(during.maxGap)} ms, longest long task ${String(during.longest)} ms, ${String(during.ticks)} ticks`,
  );
  expect(during.ticks).toBeGreaterThan(20); // the monitor really ran during the load
  expect(during.maxGap).toBeLessThan(250);
  expect(during.longest).toBeLessThan(250);
  await expect(page.getByTestId('instruments-exchange').filter({ hasText: 'NFO' })).toContainText(
    '60,000 rows',
  );

  // Stored in IndexedDB, and the worker reported it ran in a WorkerGlobalScope.
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent('serviceworker');
  const stored = await sw.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('optionchain');
      r.onsuccess = () => {
        resolve(r.result);
      };
      r.onerror = () => {
        reject(new Error('open'));
      };
    });
    const get = <T>(store: string, key: IDBValidKey | IDBKeyRange, count = false) =>
      new Promise<T>((resolve) => {
        const s = db.transaction(store).objectStore(store);
        const r = count ? s.count(key) : s.get(key);
        r.onsuccess = () => {
          resolve(r.result as T);
        };
      });
    const active = await get<{ value: string }>('meta', 'instruments.activeDate');
    const load = await get<{
      value: { exchanges: Record<string, { rows: number; offMainThread?: boolean }> };
    }>('meta', `instruments.load.${active.value}`);
    const rows = await get<number>(
      'instruments',
      IDBKeyRange.bound([active.value], [active.value, []]),
      true,
    );
    db.close();
    return { active: active.value, rows, exchanges: load.value.exchanges };
  });
  expect(stored.rows).toBe(NFO_ROWS + 7 + 3 + 4);
  for (const ex of ['NSE', 'BSE', 'NFO', 'BFO'])
    expect(stored.exchanges[ex]?.offMainThread, ex).toBe(true);

  // CONTROL: block the offscreen document's main thread for 700 ms -> the side panel sees it.
  const hidden = await HiddenContextWatcher.start(context, page, 200);
  expect(hidden.attachedTargets.some((t) => t.includes('/src/offscreen/'))).toBe(true);
  await readMonitor(page);
  await hidden.evaluate(
    'background_page',
    'const t0 = performance.now(); while (performance.now() - t0 < 700) {}',
  );
  await page.waitForTimeout(1200); // let the block end and the timer tick again
  const control = await readMonitor(page);
  console.log(
    `[info] control (700 ms busy loop on the offscreen page): side panel max gap ${String(control.maxGap)} ms`,
  );
  expect(control.maxGap).toBeGreaterThanOrEqual(600);

  expect(problems, JSON.stringify(problems, null, 2)).toEqual([]);
});
