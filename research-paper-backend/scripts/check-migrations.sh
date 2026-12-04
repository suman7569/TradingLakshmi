#!/usr/bin/env bash
# Migration-edit gate (Step 2.7, CLAUDE.md B3, DATA_DESIGN 2.4): merged Flyway migrations are
# never edited, deleted or renamed - only new files may be added.
# Usage: scripts/check-migrations.sh <base-ref>   (e.g. origin/backend, or a commit SHA)
set -euo pipefail
BASE="${1:?usage: check-migrations.sh <base-ref>}"
DIR="backend/src/main/resources/db/migration"
if [ "$BASE" = "0000000000000000000000000000000000000000" ]; then
  echo "check-migrations: new branch (no base commit) - nothing to compare."
  exit 0
fi
git rev-parse --verify --quiet "${BASE}^{commit}" >/dev/null || {
  echo "check-migrations: base ref '${BASE}' not found (fetch full history)." >&2
  exit 2
}
CHANGED="$(git diff --name-status --no-renames "${BASE}" HEAD -- "${DIR}" | grep -v '^A' || true)"
if [ -n "${CHANGED}" ]; then
  echo "check-migrations: FAILED - merged migrations must never be changed (add a new V<n>__*.sql):" >&2
  echo "${CHANGED}" >&2
  exit 1
fi
echo "check-migrations: OK (only added files under ${DIR} since ${BASE})."
