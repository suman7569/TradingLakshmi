// Vite + CRXJS build (ADR-011). Entries come from the manifest; the offscreen page is
// not referenced by the manifest, so it is added as an extra input (production) and
// given a CRXJS dev loader page (development, see devOffscreenLoader).
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { crx } from '@crxjs/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import manifest, { resolveApiBaseUrl, resolveKiteApiBaseUrl } from './manifest.config.ts';

const DEV_PORT = 5173;
const DEV_OUT = 'dist-dev';

/**
 * Dev-server only. CRXJS writes a small "loader" HTML file for every page named in the
 * manifest; that loader waits for Vite and reloads, after which CRXJS serves the real page
 * from the dev server (hot reload). The offscreen page is created at runtime with
 * chrome.offscreen.createDocument, so it is not in the manifest and CRXJS writes no loader.
 * This plugin copies the side-panel loader to the offscreen path. Never used in builds.
 */
function devOffscreenLoader(): Plugin {
  return {
    name: 'ocl-dev-offscreen-loader',
    apply: 'serve',
    configureServer(server) {
      const outDir = resolve(server.config.root, DEV_OUT);
      const source = resolve(outDir, 'src/sidepanel/index.html');
      const target = resolve(outDir, 'src/offscreen/index.html');
      const started = Date.now();
      const timer = setInterval(() => {
        if (existsSync(source)) {
          mkdirSync(dirname(target), { recursive: true });
          copyFileSync(source, target);
          clearInterval(timer);
        } else if (Date.now() - started > 30_000) {
          clearInterval(timer);
          server.config.logger.error('[ocl] dev offscreen loader: CRXJS loader page not found');
        }
      }, 200);
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), crx({ manifest }), devOffscreenLoader()],
  define: {
    __OCL_API_BASE_URL__: JSON.stringify(resolveApiBaseUrl(mode)),
    __OCL_KITE_API_BASE_URL__: JSON.stringify(resolveKiteApiBaseUrl()),
    // Consent versions shown at registration; the backend's 409 consent-version-outdated carries
    // the current ones, and the Register screen then asks the user to accept those instead.
    __OCL_TERMS_VERSION__: JSON.stringify(process.env['OCL_TERMS_VERSION'] ?? 'local-terms-v1'),
    __OCL_PRIVACY_VERSION__: JSON.stringify(
      process.env['OCL_PRIVACY_VERSION'] ?? 'local-privacy-v1',
    ),
  },
  build: {
    // OCL_OUT_DIR: separate test builds (e.g. the instruments e2e against a local Kite mock).
    outDir: process.env['OCL_OUT_DIR'] ?? (mode === 'development' ? DEV_OUT : 'dist'),
    emptyOutDir: true,
    sourcemap: false, // prod bundles must not ship source maps (bundle scan)
    target: 'chrome116',
    rolldownOptions: {
      input: { offscreen: 'src/offscreen/index.html' },
    },
  },
  server: {
    port: DEV_PORT,
    strictPort: true,
    hmr: { protocol: 'ws', host: 'localhost', port: DEV_PORT },
    cors: { origin: [/^chrome-extension:\/\//] },
  },
}));
