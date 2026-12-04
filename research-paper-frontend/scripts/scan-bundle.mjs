#!/usr/bin/env node
// Bundle scan (TEST_STRATEGY 4): fails if a production build contains test/mock
// markers, local URLs or forbidden code. Usage: node scripts/scan-bundle.mjs <distDir>
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: scan-bundle.mjs <distDir>');
  process.exit(2);
}

/** [label, pattern] - each must never appear in production output. */
const FORBIDDEN = [
  ['mock marker', /OCL_TEST_ONLY_7f3c/],
  ['TEST_ONLY marker', /TEST_ONLY/],
  ['mock control endpoint', /__control/],
  ['localhost URL', /localhost/i],
  ['loopback IP', /127\.0\.0\.1/],
  ['Vite dev client', /@vite\/client|vite\/dist\/client/],
  ['eval()', /\beval\s*\(/],
  ['Function() constructor', /\bFunction\s*\(/], // with or without `new` (Step 2.7 review)
  ['chrome.storage.sync (DATA_DESIGN 4.3)', /storage\.sync\b|\[\s*['"`]sync['"`]\s*\]/],
  ['Kite order endpoint (A3)', /\/orders\b/], // any /orders path (TEST_STRATEGY 4)
  // Step 4.6 review: the rest of KITE 5.1's never-called list (A3) and the web-session token (A2).
  ['Kite GTT endpoint (A3)', /\/gtt\b/],
  ['Kite portfolio endpoint (A3)', /\/portfolio\b/],
  ['Kite margins endpoint (A3)', /\/margins\b/],
  ['Kite web-session enctoken (A2)', /enctoken/i],
  ['mock server host', /\bmock-(?:kite|gemini|backend|basket)/],
  ['source map', /sourceMappingURL=/],
];

const files = [];
(function walk(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
})(dir);

let problems = 0;
for (const file of files) {
  if (file.endsWith('.map')) {
    console.error(`FAIL ${relative(dir, file)}: source map file in production output`);
    problems++;
    continue;
  }
  // Every text file is scanned; only known binary assets are skipped (Step 2.7 review).
  if (/\.(png|jpe?g|gif|ico|webp|woff2?|ttf|otf)$/i.test(file)) continue;
  // Documented exception (Step 2.7): zod 4's CSP feature probe `try{return Function(""),!0}
  // catch{return!1}` - it only tests whether eval is allowed and falls back when the MV3 CSP
  // blocks it. Only this exact minified snippet is removed before the Function() rule runs.
  const text = readFileSync(file, 'utf8').replace(
    /try\{return Function\(``\),!0\}catch\{return!1\}/g,
    '',
  );
  for (const [label, re] of FORBIDDEN) {
    if (re.test(text)) {
      console.error(`FAIL ${relative(dir, file)}: ${label}`);
      problems++;
    }
  }
}
if (files.length === 0) {
  console.error(`FAIL: ${dir} is empty`);
  process.exit(1);
}
if (problems > 0) {
  console.error(`bundle scan: ${problems} problem(s) in ${files.length} files`);
  process.exit(1);
}
console.log(`bundle scan: OK (${files.length} files, ${FORBIDDEN.length} rules)`);
