// ESLint flat config (Step 2.1). Rules from CLAUDE.md F1, F6, F7.
import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dist-dev/**',
      '**/dist-kite-mock/**', // Step 5.1 mock-Kite test build
      '**/coverage/**',
      '**/test-results/**',
      '**/playwright-report/**',
      'docs/**',
      'backend/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['eslint.config.js', 'vitest.config.ts'] },
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.es2022 },
    },
    rules: {
      // F1: no "any" unless a justifying eslint-disable comment explains why.
      '@typescript-eslint/no-explicit-any': 'error',
      // F7: no raw console - use the redacting logger (Step: bus/logger).
      'no-console': 'error',
      // F6: no dynamic code.
      'no-eval': 'error',
      'no-new-func': 'error',
      'no-implied-eval': 'error',
      eqeqeq: ['error', 'always'],
      // DATA_DESIGN 4.3: chrome.storage.sync is never used.
      'no-restricted-properties': [
        'error',
        {
          object: 'storage',
          property: 'sync',
          message: 'chrome.storage.sync is forbidden (DATA_DESIGN 4.3).',
        },
      ],
      // Step 2.7 review: the rule above only matches a bare identifier `storage`, never
      // `chrome.storage.sync` - these selectors catch the member expression (dot and computed).
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "MemberExpression[object.type='MemberExpression'][object.property.name='storage'][property.name='sync']",
          message: 'chrome.storage.sync is forbidden (DATA_DESIGN 4.3).',
        },
        {
          selector: "MemberExpression[computed=true][property.value='sync']",
          message: 'chrome.storage.sync is forbidden (DATA_DESIGN 4.3).',
        },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // Production source must never import tests, fakes or fixtures (TEST_STRATEGY 4).
    files: ['extension/src/**/*.{ts,tsx}', 'packages/*/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/test/**', '**/e2e/**', '**/__fixtures__/**', '**/*.fake', '**/*.mock'],
              message: 'Production code may not import test code (TEST_STRATEGY 4).',
            },
          ],
        },
      ],
    },
  },
  {
    // Step 2.3: non-UI modules never import React and never touch the DOM.
    files: [
      'extension/src/core/**/*.ts',
      'extension/src/background/**/*.ts',
      'extension/src/offscreen/**/*.ts',
      'extension/src/workers/**/*.ts',
      'packages/*/src/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'react', message: 'Non-UI module: no React (Step 2.3).' },
            { name: 'react-dom', message: 'Non-UI module: no React (Step 2.3).' },
          ],
          patterns: [
            { group: ['react/*', 'react-dom/*'], message: 'Non-UI module: no React (Step 2.3).' },
            {
              group: ['**/test/**', '**/e2e/**', '**/__fixtures__/**', '**/*.fake', '**/*.mock'],
              message: 'Production code may not import test code (TEST_STRATEGY 4).',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'Non-UI module: no DOM (Step 2.3).' },
        { name: 'document', message: 'Non-UI module: no DOM (Step 2.3).' },
        { name: 'localStorage', message: 'Use chrome.storage via core/storage.' },
        { name: 'sessionStorage', message: 'Use chrome.storage via core/storage.' },
      ],
    },
  },
  {
    // Node CLI scripts, build tooling and tests: Node globals; console is their output.
    files: [
      'scripts/**/*.mjs',
      'extension/e2e/**/*.ts',
      'extension/test/**/*.ts',
      'extension/test/**/*.tsx',
      'packages/*/test/**/*.ts',
      'extension/*.config.ts',
      'vitest.config.ts',
    ],
    languageOptions: { globals: { ...globals.node } },
    rules: { 'no-console': 'off' },
  },
  eslintConfigPrettier,
);
