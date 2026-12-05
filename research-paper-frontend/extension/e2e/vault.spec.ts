// Step 4.5 in REAL Chrome (production build, real PBKDF2 at 600,000 iterations, real
// chrome.storage and IndexedDB; no Kite call): set up, change passphrase, auto-lock setting,
// wrong attempts, UI lock/unlock - then scan ALL of chrome.storage.local and every IndexedDB store
// of the extension for the secrets; then restart the browser on the same profile and check the
// vault comes back LOCKED (storage.session cleared) with its settings intact.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BrowserContext, chromium, expect, type Page, test } from '@playwright/test';
import { scanForSecrets } from '../test/fakes/secretScan';
import { DIST, EXPECTED_ID } from './fixtures';

const API_KEY = 'e2ekey7Qx91z';
const API_SECRET = ['Zr8', 'vK2', 'pq9', 'Ws4', 'mt6', 'Ly1'].join('');
const PASS = 'correct horse battery staple';
const PASS2 = 'Another-Long passphrase 2026';
const WRONG = 'Wr0ng-Gu3ss-7f2kq-zz';
const SIDE_PANEL = `chrome-extension://${EXPECTED_ID}/src/sidepanel/index.html`;

const launch = (dir: string): Promise<BrowserContext> =>
  chromium.launchPersistentContext(dir, {
    channel: 'chromium',
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });

interface BusReply {
  ok: boolean;
  data?: unknown;
  error?: { code: string };
}

/** Sends a typed bus request from the side panel page (the sender the worker accepts). */
const send = (page: Page, type: string, payload: unknown): Promise<BusReply> =>
  page.evaluate<BusReply, { type: string; payload: unknown }>(
    ({ type, payload }) =>
      chrome.runtime.sendMessage({ v: 1, id: crypto.randomUUID(), type, payload }),
    { type, payload },
  );

async function worker(context: BrowserContext) {
  let [w] = context.serviceWorkers();
  w ??= await context.waitForEvent('serviceworker');
  return w;
}

test('@full vault: no plaintext in chrome.storage.local / IndexedDB; locked after a browser restart', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ocl-e2e-vault-'));
  const problems: string[] = [];
  let context = await launch(dir);
  try {
    context.on('console', (m) => {
      if (m.type() === 'error') problems.push(m.text());
    });
    const page = await context.newPage();
    await page.goto(SIDE_PANEL);

    // Set up + use the vault through the real service worker.
    expect(
      (
        await send(page, 'kite.saveCredentials', {
          apiKey: API_KEY,
          apiSecret: API_SECRET,
          passphrase: PASS,
        })
      ).ok,
    ).toBe(true);
    expect((await send(page, 'vault.setAutoLock', { idleMinutes: 15 })).ok).toBe(true);
    expect(
      (
        await send(page, 'vault.changePassphrase', {
          currentPassphrase: PASS,
          newPassphrase: PASS2,
        })
      ).ok,
    ).toBe(true);
    expect((await send(page, 'vault.lock', {})).ok).toBe(true);
    const wrong = await send(page, 'vault.unlock', { passphrase: WRONG });
    expect(wrong).toMatchObject({ ok: false, error: { code: 'VAULT_WRONG_PASSPHRASE' } });
    expect((await send(page, 'vault.unlock', { passphrase: PASS })).error?.code).toBe(
      'VAULT_WRONG_PASSPHRASE',
    ); // old one is dead
    expect((await send(page, 'vault.unlock', { passphrase: PASS2 })).ok).toBe(true);

    // The UI: vault card, Lock now, unlock through the form.
    await page.reload();
    await expect(page.getByTestId('vault-state')).toContainText('15 minutes without use', {
      timeout: 15_000,
    });
    await page.getByRole('button', { name: 'Lock now' }).click();
    await expect(page.getByTestId('vault-state')).toContainText('Locked.');
    await expect(page.getByTestId('kite-statusbar')).toHaveAttribute('data-state', 'LOCKED');
    await page.getByLabel('Vault passphrase', { exact: true }).fill(PASS2);
    await page.getByRole('button', { name: 'Unlock vault' }).click();
    await expect(page.getByTestId('vault-state')).toContainText('Unlocked.', { timeout: 15_000 });

    // Dump everything the extension persisted, from inside the extension.
    const sw = await worker(context);
    const dumps = await sw.evaluate(async () => {
      const out: Record<string, string> = {
        'storage.local': JSON.stringify(await chrome.storage.local.get(null)),
      };
      for (const info of await indexedDB.databases()) {
        const name = info.name ?? '';
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const r = indexedDB.open(name);
          r.onsuccess = () => {
            resolve(r.result);
          };
          r.onerror = () => {
            reject(new Error('open failed'));
          };
        });
        for (const store of Array.from(db.objectStoreNames)) {
          out[`idb:${name}/${store}`] = JSON.stringify(
            await new Promise<unknown[]>((resolve, reject) => {
              const r = db.transaction(store).objectStore(store).getAll();
              r.onsuccess = () => {
                resolve(r.result as unknown[]);
              };
              r.onerror = () => {
                reject(new Error('read failed'));
              };
            }),
          );
        }
        db.close();
      }
      return out;
    });
    console.log(`[info] scanned: ${Object.keys(dumps).join(', ')}`);
    expect(dumps['storage.local']).toContain('vault.kite'); // the scan sees real ciphertext
    expect(
      scanForSecrets(dumps, {
        apiSecret: API_SECRET,
        apiKey: API_KEY,
        passphrase: PASS,
        newPassphrase: PASS2,
        wrongAttempt: WRONG,
      }),
    ).toEqual([]);
  } finally {
    await context.close();
  }

  // Browser restart on the same profile: storage.session is gone -> locked.
  context = await launch(dir);
  try {
    const page = await context.newPage();
    await page.goto(SIDE_PANEL);
    const status = await send(page, 'vault.status', {});
    expect(status.data).toMatchObject({
      exists: true,
      unlocked: false,
      idleMinutes: 15,
      autoLockAt: null,
    });
    await expect(page.getByTestId('vault-state')).toContainText('Locked.', { timeout: 15_000 });
    await expect(page.getByTestId('kite-statusbar')).toHaveAttribute('data-state', 'LOCKED');
    const sw = await worker(context);
    await expect
      .poll(() => sw.evaluate(() => chrome.action.getBadgeText({})), { timeout: 10_000 })
      .toBe('LOCK');
    expect(await sw.evaluate(() => chrome.alarms.get('vault.autoLock'))).toMatchObject({
      periodInMinutes: 1,
    });
    expect((await send(page, 'vault.unlock', { passphrase: PASS2 })).ok).toBe(true);
  } finally {
    await context.close();
  }
  expect(problems).toEqual([]);
});
