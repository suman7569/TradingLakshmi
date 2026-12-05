// Vitest (unit tests, TEST_STRATEGY 3.1 "FU"). Node environment: WebCrypto and
// structuredClone come from Node 22; IndexedDB from fake-indexeddb (test-only).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Build-time constants of extension/vite.config.ts, fixed for tests.
  define: {
    __OCL_API_BASE_URL__: JSON.stringify('http://api.test'),
    __OCL_TERMS_VERSION__: JSON.stringify('test-terms-v1'),
    __OCL_PRIVACY_VERSION__: JSON.stringify('test-privacy-v1'),
  },
  test: {
    // *.test.tsx = React component tests; they opt into jsdom with `// @vitest-environment jsdom`.
    include: ['packages/*/test/**/*.test.ts', 'extension/test/**/*.test.{ts,tsx}'],
    environment: 'node',
    restoreMocks: true,
    testTimeout: 10_000,
    coverage: {
      include: ['packages/*/src/**/*.{ts,tsx}', 'extension/src/**/*.{ts,tsx}'],
      reporter: ['text-summary', 'json-summary', 'lcov'],
    },
  },
});
