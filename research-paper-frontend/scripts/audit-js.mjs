#!/usr/bin/env node
// JS dependency audit gate (Step 2.6, docs/CI.md section 4). Frontend-only script.
// Fails on high/critical advisories that are not suppressed; fails on expired or incomplete
// suppressions so nothing is ignored forever. Uses `pnpm audit --json` (npm advisory database).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const FILE = new URL('../audit-suppressions.json', import.meta.url);
const today = new Date().toISOString().slice(0, 10);
const { suppressions } = JSON.parse(readFileSync(FILE, 'utf8'));

const problems = [];
for (const s of suppressions) {
  for (const field of ['id', 'package', 'reason', 'approvedBy', 'approvedOn', 'expires']) {
    if (typeof s[field] !== 'string' || s[field].trim() === '')
      problems.push(`${s.id ?? '?'}: missing "${field}"`);
  }
  if (!/^GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}$/.test(s.id ?? ''))
    problems.push(`${s.id}: id must be a GHSA id`);
  if (typeof s.expires === 'string' && s.expires < today)
    problems.push(`${s.id}: suppression expired on ${s.expires}`);
}
if (problems.length > 0) {
  console.error(
    `audit: invalid suppressions in audit-suppressions.json:\n  ${problems.join('\n  ')}`,
  );
  process.exit(1);
}

// AUDIT_LEVEL only for local negative tests; CI uses the default 'high'.
const level = process.env.AUDIT_LEVEL ?? 'high';
const RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };
if (!(level in RANK)) {
  console.error(`audit: unknown AUDIT_LEVEL ${level}`);
  process.exit(1);
}

// Note: `pnpm audit --ignore` would PERSIST the ignore into pnpm-workspace.yaml (found in Step 2.6),
// so suppressions are applied here instead, from the reviewed, expiring list only.
let raw;
try {
  raw = execFileSync('pnpm', ['audit', '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
} catch (error) {
  // pnpm exits non-zero when it finds anything; the JSON report is still on stdout.
  raw = error.stdout;
  if (typeof raw !== 'string' || raw.trim() === '') {
    console.error('audit: pnpm audit produced no report', error.message);
    process.exit(1);
  }
}
const report = JSON.parse(raw);
const suppressed = new Set(suppressions.map((s) => s.id));
const advisories = Object.values(report.advisories ?? {});
const blocking = advisories.filter(
  (a) => RANK[a.severity] >= RANK[level] && !suppressed.has(a.github_advisory_id),
);
for (const a of advisories) {
  const state = suppressed.has(a.github_advisory_id)
    ? 'suppressed'
    : RANK[a.severity] >= RANK[level]
      ? 'BLOCKING'
      : 'below gate';
  console.log(`audit: ${a.severity} ${a.github_advisory_id} ${a.module_name} - ${state}`);
}
if (blocking.length > 0) {
  console.error(
    `audit: FAILED - ${String(blocking.length)} advisory(ies) at level ${level} or above. Upgrade, or add a reviewed suppression (docs/CI.md section 4).`,
  );
  process.exit(1);
}
console.log(
  `audit: OK (no unsuppressed advisories at level ${level} or above; ${String(suppressions.length)} suppression(s))`,
);
