#!/usr/bin/env bash
# Generates one EC P-256 (ES256) signing key as a private JWK for JWT_KEYS (docs/RUNBOOK.md 2).
# Usage: scripts/generate-jwt-key.sh [kid]      (default kid: at-YYYYMMDD)
# Output (stdout): the private JWK, one line. Never commit it, paste it into chat or logs.
# Needs: openssl, python3. Writes nothing to disk.
set -euo pipefail
kid="${1:-at-$(date -u +%Y%m%d)}"
if [[ ! "$kid" =~ ^[A-Za-z0-9._-]{1,64}$ ]]; then
  echo "kid must match [A-Za-z0-9._-]{1,64}" >&2
  exit 2
fi
openssl ecparam -name prime256v1 -genkey -noout 2>/dev/null \
  | openssl ec -text -noout 2>/dev/null \
  | KID="$kid" python3 -c '
import base64, json, os, re, sys
text = sys.stdin.read()
def block(name):
    m = re.search(name + r":\s*((?:[0-9a-f]{2}:?\s*)+)", text)
    if not m:
        sys.exit("could not parse openssl output (" + name + ")")
    return bytes.fromhex(re.sub(r"[^0-9a-f]", "", m.group(1)))
priv = block("priv").rjust(33, b"\0")[-32:]
pub = block("pub")
if len(pub) != 65 or pub[0] != 4:
    sys.exit("unexpected public key encoding")
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
print(json.dumps({"kty": "EC", "crv": "P-256", "kid": os.environ["KID"], "use": "sig",
                  "alg": "ES256", "x": b64(pub[1:33]), "y": b64(pub[33:]), "d": b64(priv)},
                 separators=(",", ":")))
'
