// Manifest V3 definition (Step 2.2). Every permission is justified in
// docs/PERMISSIONS_JUSTIFICATION.md - add a row there before adding one here (F6, LEG-05).
import { readFileSync } from 'node:fs';
import { defineManifest } from '@crxjs/vite-plugin';

const devKey = readFileSync(
  new URL('./config/dev-extension-key.pub.b64', import.meta.url),
  'utf8',
).trim();

/** Build flags (environment variables at build time). */
const includeKey = process.env['OCL_OMIT_KEY'] !== '1'; // omit only for a Chrome Web Store upload (ADR-021: not planned)
const kiteContentScript = process.env['OCL_KITE_CONTENT_SCRIPT'] === '1'; // off by default: ADR-008

/**
 * Backend API base URL (Step 3.8, ADR-038). Build-time: OCL_API_BASE_URL. Defaults: development ->
 * the local backend; production -> a placeholder under the reserved .invalid TLD (no production
 * host exists yet - deployment is out of scope). https only, except plain http to localhost.
 */
export function resolveApiBaseUrl(mode: string): string {
  const raw =
    process.env['OCL_API_BASE_URL'] ??
    (mode === 'development' ? 'http://localhost:8080' : 'https://api.optionchain.invalid');
  const url = new URL(raw);
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error(`OCL_API_BASE_URL must be https (or http://localhost): ${raw}`);
  }
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '' || url.username !== '') {
    throw new Error(`OCL_API_BASE_URL must be an origin only: ${raw}`);
  }
  return url.origin;
}

/**
 * Kite REST origin (Step 5.1). Production: always https://api.kite.trade. A TEST build may point it
 * at a local mock (OCL_KITE_API_BASE_URL=http://127.0.0.1:<port>) for the real-Chrome loader e2e -
 * same pattern as OCL_API_BASE_URL (ADR-038); the bundle scan rejects localhost in production.
 */
export const KITE_API_ORIGIN = 'https://api.kite.trade';
export function resolveKiteApiBaseUrl(): string {
  const raw = process.env['OCL_KITE_API_BASE_URL'] ?? KITE_API_ORIGIN;
  const url = new URL(raw);
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.origin !== KITE_API_ORIGIN && !(url.protocol === 'http:' && local)) {
    throw new Error(`OCL_KITE_API_BASE_URL must be ${KITE_API_ORIGIN} or a local mock: ${raw}`);
  }
  return url.origin;
}

/** Strict CSP for extension pages. Dev adds the local Vite server for HMR (never in production). */
function extensionPagesCsp(dev: boolean, apiOrigin: string): string {
  const kiteOrigin = resolveKiteApiBaseUrl();
  const kiteMock = kiteOrigin === KITE_API_ORIGIN ? '' : ` ${kiteOrigin}`;
  const devScript = dev ? ' http://localhost:5173' : '';
  const devConnect = dev ? ' ws://localhost:5173 http://localhost:5173' : '';
  const devStyle = dev ? " 'unsafe-inline'" : ''; // Vite injects <style> tags in dev only
  return [
    "default-src 'self'",
    `script-src 'self'${devScript}`,
    "object-src 'none'",
    "worker-src 'self'",
    `style-src 'self'${devStyle}`,
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' https://api.kite.trade https://generativelanguage.googleapis.com wss://ws.kite.trade ${apiOrigin}${kiteMock}${devConnect}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export default defineManifest((env) => {
  const dev = env.mode === 'development';
  const apiOrigin = resolveApiBaseUrl(env.mode);
  return {
    manifest_version: 3,
    name: dev ? 'Option Chain Learning Tool (dev)' : 'Option Chain Learning Tool',
    version: '0.0.1',
    description: 'Option-chain analysis with your own Kite Connect data. Never places orders.',
    minimum_chrome_version: '116',
    ...(includeKey ? { key: devKey } : {}),
    background: { service_worker: 'src/background/service-worker.ts', type: 'module' },
    side_panel: { default_path: 'src/sidepanel/index.html' },
    action: { default_title: 'Option Chain Learning Tool', default_popup: 'src/popup/index.html' },
    options_page: 'src/options/index.html',
    permissions: ['sidePanel', 'offscreen', 'storage', 'identity', 'alarms'],
    host_permissions: [
      'https://api.kite.trade/*',
      `${apiOrigin}/*`, // our backend (account, sync) - PERMISSIONS_JUSTIFICATION
      // test builds only: the local Kite mock (never set for production builds)
      ...(resolveKiteApiBaseUrl() === KITE_API_ORIGIN ? [] : [`${resolveKiteApiBaseUrl()}/*`]),
      ...(kiteContentScript ? ['https://kite.zerodha.com/*'] : []),
    ],
    optional_host_permissions: ['https://generativelanguage.googleapis.com/*'],
    ...(kiteContentScript
      ? {
          content_scripts: [
            {
              matches: ['https://kite.zerodha.com/*'],
              js: ['src/content/kite.ts'],
              run_at: 'document_idle' as const,
            },
          ],
        }
      : {}),
    content_security_policy: { extension_pages: extensionPagesCsp(dev, apiOrigin) },
  };
});
