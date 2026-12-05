// Step 2.3 "done when": no non-UI module imports React or touches the DOM.
// Static scan of every non-UI source file (ESLint enforces the same rule while editing,
// and extension/src/core is also type-checked with lib WebWorker - no DOM types at all).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Non-UI code: everything that runs outside React pages. */
const NON_UI_ROOTS = [
  'extension/src/core',
  'extension/src/background',
  'extension/src/offscreen',
  'extension/src/workers',
  'packages/shared/src',
  'packages/analytics/src',
];

const FORBIDDEN: [string, RegExp][] = [
  ['imports react', /from\s+['"]react(?:-dom)?(?:\/[^'"]*)?['"]|require\(\s*['"]react/],
  ['uses document', /\bdocument\s*\.|\bdocument\s*\[/],
  ['uses window', /(?<![\w$.])window\s*(?:\.|\[)|\bglobalThis\s*\.\s*window\b/],
  ['uses localStorage/sessionStorage', /\b(?:localStorage|sessionStorage)\b/],
  ['uses DOM element APIs', /\b(?:HTMLElement|querySelector|getElementById|createElement)\b/],
];

/**
 * The offscreen document is a page, but by design it holds no UI and must not touch the
 * DOM either (it only hosts workers / later the WebSocket). Its HTML is excluded.
 */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(full);
  }
  return out;
}

const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const posixPath = (path: string): string => path.split(sep).join('/');

describe('architecture: non-UI modules', () => {
  const files = NON_UI_ROOTS.flatMap((root) => sourceFiles(join(repo, root)));

  it('finds the non-UI sources (scan is not empty)', () => {
    expect(files.length).toBeGreaterThan(15);
    expect(files.some((f) => posixPath(f).includes('core/vault/vault.ts'))).toBe(true);
  });

  it('contain no .tsx files', () => {
    expect(files.filter((f) => f.endsWith('.tsx')).map((f) => relative(repo, f))).toEqual([]);
  });

  it.each(FORBIDDEN)('never %s', (_label, pattern) => {
    const offenders = files
      .filter((f) => pattern.test(stripComments(readFileSync(f, 'utf8'))))
      .map((f) => posixPath(relative(repo, f)));
    expect(offenders).toEqual([]);
  });

  it('the scan really detects violations (control)', () => {
    const sample = "import { useState } from 'react';\nconst el = document.getElementById('x');";
    expect(FORBIDDEN[0]?.[1].test(sample)).toBe(true);
    expect(FORBIDDEN[1]?.[1].test(sample)).toBe(true);
    expect(FORBIDDEN[2]?.[1].test('window.document.title')).toBe(true);
  });
});
