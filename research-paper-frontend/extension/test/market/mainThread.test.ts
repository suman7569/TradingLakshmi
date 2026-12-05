// Step 5.1 (F2): parsing the instruments dump must never run on a page's main thread. Static half of
// the proof (the real-Chrome e2e measures it): only the instruments Web Worker may import the
// streaming parser / job; pages (side panel, popup, options, offscreen document) only exchange
// messages. Follows imports transitively from each page entry.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../../src');
const PAGE_ENTRIES = [
  'sidepanel/main.tsx',
  'popup/main.tsx',
  'options/main.tsx',
  'offscreen/main.ts',
];
const FORBIDDEN = ['core/market/instrumentsJob.ts', 'core/market/instrumentRows.ts'];

function localImports(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of text.matchAll(/(?:import|export)[^'"]*from\s+['"](\.[^'"]+)['"]/g)) {
    const base = resolve(dirname(file), m[1] ?? '');
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')])
      if (existsSync(candidate) && !candidate.endsWith('/')) {
        if (/\.tsx?$/.test(candidate)) out.push(candidate);
        break;
      }
  }
  return out;
}

function closure(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [join(SRC, entry)];
  while (stack.length > 0) {
    const f = stack.pop() ?? '';
    if (seen.has(f)) continue;
    seen.add(f);
    stack.push(...localImports(f));
  }
  return seen;
}

describe('main-thread rule for the instruments parse (F2)', () => {
  it.each(PAGE_ENTRIES)('%s does not (transitively) import the parser/job', (entry) => {
    const files = [...closure(entry)].map((f) => f.slice(SRC.length + 1));
    expect(files.length).toBeGreaterThanOrEqual(2); // the scan really follows imports (entry + App)
    for (const f of FORBIDDEN) expect(files, entry).not.toContain(f);
  });

  it('the instruments worker DOES import the job (control: the scan finds it)', () => {
    const files = [...closure('workers/instruments.worker.ts')].map((f) =>
      f
        .slice(SRC.length + 1)
        .split(sep)
        .join('/'),
    );
    expect(files).toContain('core/market/instrumentsJob.ts');
    expect(files).toContain('core/kite/rest/instrumentsCsv.ts');
  });
});
