#!/usr/bin/env bash
# Installs the pinned gitleaks binary into ./.tools/bin after verifying its SHA-256.
# W8: version and checksum pinned; licence MIT (github.com/gitleaks/gitleaks).
set -euo pipefail
VERSION="8.30.1"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) ASSET="gitleaks_${VERSION}_linux_x64.tar.gz"; SHA256="551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb" ;;
  *) echo "No pinned checksum for $(uname -s)-$(uname -m). Install gitleaks ${VERSION} manually and verify it against the release checksums file." >&2; exit 1 ;;
esac
ROOT="$(git rev-parse --show-toplevel)"
DEST="${ROOT}/.tools/bin"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL -o "${TMP}/${ASSET}" "https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/${ASSET}"
echo "${SHA256}  ${TMP}/${ASSET}" | sha256sum -c -
mkdir -p "$DEST"
tar -xzf "${TMP}/${ASSET}" -C "$DEST" gitleaks
"${DEST}/gitleaks" version
