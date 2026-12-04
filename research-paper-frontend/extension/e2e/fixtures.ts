import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, test as base, type BrowserContext, type ConsoleMessage } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
export const DIST = join(here, '..', process.env['OCL_E2E_DIST'] ?? 'dist');

/** Backend origin the tested build points at (same default as manifest.config.ts production). */
export const API_ORIGIN = new URL(
  process.env['OCL_API_BASE_URL'] ?? 'https://api.optionchain.invalid',
).origin;

/** Extension id expected from the dev public key (manifest "key"). */
export const EXPECTED_ID = 'meifdjhfogjajeieamkoadpeigcaglpp';

export interface ConsoleProblem {
  source: string;
  text: string;
}

interface Fixtures {
  context: BrowserContext;
  problems: ConsoleProblem[];
  extensionId: string;
}

const isProblem = (m: ConsoleMessage): boolean => m.type() === 'error' || m.type() === 'warning';

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixture signature
  context: async ({}, use) => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'ocl-e2e-'));
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
    });
    await use(context);
    await context.close();
  },
  // Console errors/warnings and uncaught exceptions from pages (incl. any page-like
  // extension context) and from service workers, collected from the moment of launch.
  problems: [
    async ({ context }, use) => {
      const problems: ConsoleProblem[] = [];
      const watchWorker = (w: {
        url(): string;
        on(e: 'console', l: (m: ConsoleMessage) => void): unknown;
      }): void => {
        w.on('console', (m) => {
          if (isProblem(m)) problems.push({ source: `worker ${w.url()}`, text: m.text() });
        });
      };
      context.serviceWorkers().forEach(watchWorker);
      context.on('serviceworker', watchWorker);
      context.on('console', (m) => {
        if (isProblem(m))
          problems.push({ source: `page ${m.page()?.url() ?? '?'}`, text: m.text() });
      });
      context.on('weberror', (e) => problems.push({ source: 'uncaught', text: e.error().message }));
      await use(problems);
    },
    { auto: true }, // attached for every test, before the test body runs
  ],
  extensionId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent('serviceworker');
    await use(new URL(worker.url()).host);
  },
});

export const expect = test.expect;

export interface BuiltManifest {
  key?: string;
  background: { service_worker: string };
  permissions: string[];
  host_permissions: string[];
  content_scripts?: unknown[];
  content_security_policy: { extension_pages: string };
}
export const builtManifest = (): BuiltManifest =>
  JSON.parse(readFileSync(join(DIST, 'manifest.json'), 'utf8')) as BuiltManifest;
