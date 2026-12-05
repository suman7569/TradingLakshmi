# Full Security Audit

**Step 11.1 — 2026-12-05.** Scope: current extension and backend source/configuration, the
Step 0.4 STRIDE threat model, dependency advisories, secret scanning, and the security review
evidence available in this checkout. No real credentials were used; no deployed environment or
live network traffic was tested.

## Executive result

The findings in this report were remediated: registration no longer accepts/stores a password
before email ownership is proven; production requires HTTPS for `API_BASE_URL`; and the vulnerable
`cross-spawn` and `minimatch` versions were overridden. Both `pnpm audit` and the final
`appmod-cve-assessment` found no known npm advisories.

The OWASP Dependency-Check scan did **not** complete: the NVD update rejected the empty
`NVD_API_KEY` value and the local database had no documents. This is **unverified**, not a clean
Java dependency result. The MySQL/Mailpit registration integration test could not start because
Docker is unavailable. Runtime CORS/headers, deployed TLS, Chrome storage isolation, and network
egress were not exercised. This is not a full OWASP ASVS Level 2 certification.

## Findings

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🔴 CRITICAL | [pnpm-lock.yaml](../pnpm-lock.yaml) | 938 | `cross-spawn@7.0.6` command injection when spawning Windows batch files (GHSA-ghv9-86vm-4v8m). **Fixed:** workspace override and lockfile now resolve `7.1.1`. | 10/10 (lockfile + advisory scan) |
| 2 | 🟠 HIGH | [pnpm-lock.yaml](../pnpm-lock.yaml) | 938 | `cross-spawn@7.0.6` argument injection via backslashes before a quote (GHSA-m6qr-m48x-3xhh). **Fixed:** same `7.1.1` override. | 10/10 (lockfile + advisory scan) |
| 3 | 🟠 HIGH | [pnpm-lock.yaml](../pnpm-lock.yaml) | 938 | `cross-spawn@7.0.6` command injection for non-plain command paths (GHSA-w3gc-668g-rf8f). **Fixed:** same `7.1.1` override. | 10/10 (lockfile + advisory scan) |
| 4 | 🟡 MEDIUM | [RegistrationService.java](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/service/auth/RegistrationService.java), [V9 migration](../../research-paper-backend/backend/src/main/resources/db/migration/V9__force_password_reset_for_existing_users.sql) | 108-128; 1-13 | Pre-hijacking with an attacker-selected password before victim email verification (F-B2). **Fixed:** registration accepts no password; all existing local-password hashes and sessions are invalidated by V9. Password is set through reset after email ownership is established. | 9/10 (source + focused tests; migration runtime blocked by Docker) |
| 5 | 🟡 MEDIUM | [AppProperties.java](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/config/AppProperties.java), [application-prod.yml](../../research-paper-backend/backend/src/main/resources/application-prod.yml), [MailEventListener.java](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/email/MailEventListener.java) | 60; 11; 27-28 | Production accepted HTTP `API_BASE_URL` for password-reset links. **Fixed:** production sets `app.require-https=true` and startup validation rejects HTTP. | 9/10 (source + configuration validation test) |
| 6 | 🟡 MEDIUM | [pnpm-lock.yaml](../pnpm-lock.yaml) | 1367 | `minimatch` globparts amplification advisory (GHSA-g3hv-75wg-m249; CVE-2026-118764). **Fixed:** resolved `11.0.10`. | 10/10 (lockfile + advisory scan) |
| 7 | 🟡 MEDIUM | [pnpm-lock.yaml](../pnpm-lock.yaml) | 1367 | `minimatch.escape()` matching-semantics advisory (GHSA-c859-jr93-m5j4; CVE-2026-140006). **Fixed:** resolved `11.0.10`. | 10/10 (lockfile + advisory scan) |
| 8 | ⚪ LOW | [pnpm-lock.yaml](../pnpm-lock.yaml) | 1367 | `minimatch` shared matcher cache weighting advisory (GHSA-3924-r96c-gp9w; CVE-2026-141514). **Fixed:** resolved `11.0.10`. | 10/10 (lockfile + advisory scan) |

### Remediation details

- Added `overrides: cross-spawn: 7.1.1` and `minimatch: 11.0.10` to
  [pnpm-workspace.yaml](../pnpm-workspace.yaml); regenerated [pnpm-lock.yaml](../pnpm-lock.yaml).
  `pnpm why` confirms a single resolved version of each patched dependency.
- The initial `pnpm audit --json` found 6 advisories: 1 Critical, 2 High, 2 Moderate, 1 Low.
  Final `pnpm audit --audit-level low` reports **no known vulnerabilities**.
- The final `appmod-cve-assessment` scanned the resolved `cross-spawn@7.1.1` and
  `minimatch@11.0.10` coordinates and found no known CVEs.
- `scripts/audit-js.mjs` could not run directly in this Windows environment because its
  `execFileSync('pnpm', ...)` could not resolve the Windows `pnpm.cmd` shim. The direct pnpm audit
  was run against the same workspace lockfile and its JSON was inspected. The configured
  high/critical policy is evaluated from that output; the script itself was not changed.
- OWASP Dependency-Check 13.0.0 was invoked from `backend/`; it failed before analysis while
  updating NVD data (`Invalid API Key, length of 0` / `No documents exist`). No suppression or
  stale local report was used to claim a result.
- Gitleaks 8.30.1 was downloaded from the official release and its SHA-256 verified against the
  release checksum file. All 63 reachable commits were then scanned individually (the repository
  is not shallow); no leaks or scan errors were reported. The final post-remediation repository
  working-tree scan covered about 5.77 MB and found no leaks.

## Threat-model control review

| Control | Result | Evidence / limits |
|---|---|---|
| Vault creation, unlock, lock, wipe, key derivation | Source review: expected passphrase verification, failed-attempt backoff, session-key removal, and vault data removal are present. | [vault.ts](../extension/src/core/vault/vault.ts:151), [crypto.ts](../extension/src/core/vault/crypto.ts:31). Chrome runtime storage isolation was not exercised. |
| Permissions vs justification | Built manifest permissions/hosts match the documented API permissions; optional Google host permission is present. No default content script is in the built manifest. | [manifest.json](../extension/dist/manifest.json:20), [PERMISSIONS_JUSTIFICATION.md](./PERMISSIONS_JUSTIFICATION.md). Content-script-flag build was not tested. |
| CSP | Built production policy is restrictive: no `unsafe-inline`, `unsafe-eval`, or localhost; `connect-src` allows configured API, Kite, and Gemini origins. | [manifest.config.ts](../extension/manifest.config.ts:51). The literal policy in the justification doc had omitted backend/Gemini origins; updated in this audit. |
| Message-bus spoofing/schema checks | Source review confirms sender extension/origin/context validation and envelope, payload, and response parsing. No external-sender bypass was identified. | [sender.ts](../extension/src/core/bus/sender.ts:48), [server.ts](../extension/src/core/bus/server.ts:92). |
| Content script | The checked build has none; the script and Kite host permission are included only with `OCL_KITE_CONTENT_SCRIPT=1`. The source is empty. | [manifest.config.ts](../extension/manifest.config.ts:93), [kite.ts](../extension/src/content/kite.ts:1). Flagged build not tested. |
| Backend ASVS Level 2 | Partial evidence only; not a full Level 2 pass. Existing security review covers selected ASVS 4.0.3 V2/V3/V4 topics. F-B2 is now resolved; other accepted findings remain tracked there. | [SECURITY_REVIEW_AUTH.md](../../research-paper-backend/docs/SECURITY_REVIEW_AUTH.md:13). Production settings and deployment controls are not all observable here. |
| SQL query safety | Reviewed production repository queries use named parameters; no user-controlled SQL concatenation or dynamic `JdbcTemplate` query was identified. | Examples: [UserRepository.java](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/repo/UserRepository.java:17), [RefreshTokenRepository.java](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/repo/RefreshTokenRepository.java:27). |
| CORS and response headers | Configuration uses explicit extension origins, fixed methods/headers, and credentials disabled. Security chains configure CSP, frame denial, no-referrer, HSTS, and API CORP/Permissions-Policy. | [SecurityConfig.java](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/security/SecurityConfig.java:40), [AppProperties.java](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/config/AppProperties.java:30). Actual deployed headers, proxy TLS, and HSTS delivery remain unverified. |
| Log redaction | Source/configuration review confirms backend structured-log masking and extension credential-shaped value redaction; account API logs metadata rather than request bodies/headers. | [LogRedactor.java](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/common/logging/LogRedactor.java:22), [redact.ts](../packages/shared/src/logger/redact.ts:14), [apiClient.ts](../extension/src/core/api/apiClient.ts:76). No live credential-bearing log was generated. |
| Telemetry / egress | Static inspection found no telemetry SDK or telemetry reporting path. Intended network paths are Kite, configured backend account APIs, direct Google calls when AI is invoked, and the configured instrument source. | Runtime network capture was not performed; zero telemetry is confirmed only by static inspection, not by live egress observation. |

## Validation results

- **Dependency audit after remediation:** `pnpm audit --audit-level low` reports no known vulnerabilities; final AppMod CVE scan is empty.
- **Frontend registration UI:** 17 targeted tests passed; workspace typecheck passed. The full suite
  was rerun: **656 passed, 5 failed**. Two architecture/import-closure assertions use forward-slash
  paths and fail on Windows. The `window` scan has a false positive for `config.window`; the
  `localStorage` scan identifies an existing global-storage fallback in `extension/src/core/settings.ts`.
  One performance test observed 15 synchronous segments over 50 ms against an expected zero. No
  failing test is in the modified registration flow.
- **Backend unit tests:** 190 passed in the full unit phase; targeted registration, production URL validation, and controller tests also passed (34 total). The selected `RegistrationFlowIT` could not start because Docker is unavailable; therefore the migration's effect against MySQL was not integration-tested.
- **Frontend lint:** an earlier full run failed with 37 errors, including a TypeScript project-service parse error for a generated `driver.cjs`, deprecated Zod/test APIs, type/style violations in extension sources, and an architecture artifact not included in the TS project. Not rerun after this patch; no lint pass is claimed.
- **Formatting:** Maven Spotless and Prettier checks pass.
- **Gitleaks:** no leaks in the available Git history or in the final working-tree scan.
- **OWASP Dependency-Check:** blocked before analysis by NVD API update failure; no pass is claimed.
- **Runtime checks:** no production deployment, browser traffic, or credentialed test was performed.
