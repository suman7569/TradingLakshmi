#!/usr/bin/env bash
# Points git at the versioned hooks in scripts/hooks (run once per clone).
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
git -C "$ROOT" config core.hooksPath scripts/hooks
echo "Git hooks path set to scripts/hooks"
