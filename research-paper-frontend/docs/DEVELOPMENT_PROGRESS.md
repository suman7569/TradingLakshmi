# Development Progress

Single source of truth for step status. Read before every step, update after
(CLAUDE.md rule W3). Last updated: 2026-11-29 (Step 5.1).

## Completed steps

| Step | Title | Status | Date | Notes |
|---|---|---|---|---|
| 0.1 | Repository discovery and progress tracker | Partially Completed | 2026-11-28 | Docs created. Gap: Phases 0-14 step list not available (see Blockers B-1). Not committed yet. |
| 0.2 | Re-verify and extend external facts | Completed | 2026-11-28 | EXTERNAL_FACTS.md rebuilt: sections A-E. Kite + NSE rows from owner-pasted official pages; rest from web search (marked by strength). Every item has a row or NOT VERIFIED + question. Done out of order (after 0.3) because of B-3. |
| 0.3 | Requirement analysis and traceability matrix | Completed | 2026-11-28 | docs/REQUIREMENT_ANALYSIS.md: 77 requirements in 9 groups, matrix, 12 proposed extras. Benchmark comparison pending Part A (B-2). Not committed yet. |
| 0.4 | Security and compliance analysis | Completed | 2026-11-28 | SECURITY_ANALYSIS.md (STRIDE, 74 threats, all with mitigations) + COMPLIANCE_ANALYSIS.md (7 areas). Open decisions D6, D7, U-18..U-23. Committed 6d401ff (frontend) / 2d4c666 (backend). |
| 0.5 | Gap analysis and roadmap | Completed | 2026-11-28 | GAP_ANALYSIS.md (28 gaps) + DEVELOPMENT_ROADMAP.md (Phases 0-14, agent-proposed). Roadmap approved 2026-11-28 (owner-delegated). |
| 1.1 | System architecture and ADRs (owner's pack) | Completed | 2026-11-28 | SYSTEM_DESIGN.md (component diagram with trust boundaries + A1, 3 sequence diagrams, context explanations) + ADR-009..018 in DECISIONS.md. Committed d8b1f0b / ddbdb9c. |
| 1.2 | Authentication and account design (owner's pack) | Completed | 2026-11-28 | AUTH_DESIGN.md: config, data model, 9 flows, 24 endpoints (17 from the owner list + 7 for MFA/Google/email confirm; reauth proposed), token design + rotation, extension storage + residual risk, Google, TOTP, deletion/export, CORS/CSRF, rate limits, 7 sequence diagrams. ADR-019. Committed d3a1ec0 (frontend) / daea848 (backend). |
| 1.3 | Data design (owner's pack) | Completed | 2026-11-29 | DATA_DESIGN.md: MySQL DDL for 13 tables (owner's 13 minus journal_entries per ADR-006, plus mfa_challenges), collation decision, A1 schema checklist + guard test, Flyway strategy, IndexedDB v1 (6 stores, migrations, quota, retention job), chrome.storage map, retention/deletion rules, 77/77 requirements mapped. AUTH_DESIGN section 1 superseded. Committed and pushed 2026-11-29 together with Step 1.4 (commit 'docs: Steps 1.3 data design and 1.4 Kite integration design'). |
| 1.4 | Kite Connect integration design (owner's pack) | Completed | 2026-11-29 | KITE_INTEGRATION_DESIGN.md: onboarding (plan price in config), redirect fallback F1/F2 (D13), vault (AES-GCM 256, PBKDF2 600k per OWASP), login + token exchange in extension, state machine + daily expiry, 11 Kite calls K1-K11 with endpoint/limit/errors/handling, rate-limit config, error mapping, WebSocket (parser, watchdog, reconnect, limit guard), offsite basket, market-hours matrix. 14 open items. Committed and pushed 2026-11-29 together with Step 1.3. |
| 1.5 | Analytics engine design (owner's pack) | Completed | 2026-11-29 | ANALYTICS_DESIGN.md: engine rules (pure TS, zod, integer paise + cross-multiplication, BigInt max pain), PCR, max pain (lot handling, tie rule), OI change (baseline order; quote has no prev-day OI), build-up (bps thresholds), S/R (tie rules), stance (5 labels, weighted votes, config), ATM; 28 worked examples = fixtures; invariants per metric. Delivered after 1.6. AI_DESIGN stance enum aligned. Committed and pushed 2026-11-29. |
| 5.1 | Instruments loader (owner's pack, Phase 5) | Completed (tests pass) | 2026-11-29 | SW orchestrator + offscreen Web Worker per exchange (NSE/BSE/NFO/BFO from config): streaming download (raw gzip / Content-Encoding, byte caps K-9) -> incremental CSV parse -> row validation (skip reasons counted + logged, no content) -> IndexedDB batches per trading date; atomic activeDate switch; due by date change / 08:30 IST via chrome.alarms, worker start, Kite connect; NEEDS_KITE ('Connect Kite first'); retries with jitter, resumable per exchange, restart repair; retention keepDays 2; K-5 session attribution; progress via storage.session + side-panel Instrument list card. Proof of off-main-thread: real Chrome 60,000-row load -> side panel max gap ~20 ms, 0 long tasks; control (700 ms busy loop on the offscreen page) -> 702 ms gap. 505 unit/component tests (new: instrumentsJob 17, instrumentsLoader 12, mainThread 5, instruments card 4); Playwright 8 passed (prod) + instruments e2e (mock build) passed x4; new CI job e2e. ADR-044. Not committed (waiting for "push"). |
| 4.6 | Kite integration review (owner's pack; no features) | Completed (no Critical/High; waiting for owner approval before Phase 5) | 2026-11-29 | docs/SECURITY_REVIEW_KITE.md: independent agent review + own checks (secret-path inventory, bus permissions, redaction, bundle scan + 15 extra greps of dist, error paths, limiter). 0 Critical, 0 High; fixed 2 Medium (K-1 orphan access token after an interrupted login commit + REST calls not gated on state; K-2 token bucket blocked by a backwards clock jump) and 5 Low (K-3 discarded tokens invalidated at Kite, K-4 login state consumed serialised, K-6 CSV unterminated quote / empty-as-zero, K-7 TokenException any status -> EXPIRED, K-8 redirect: 'error') + K-11 four new bundle-scan rules. Open: K-5, K-9 (Phase 5), K-10 accepted. 467 tests pass (new reviewFixes.test.ts 8, each failed before its fix); Playwright 8 passed; scan 16 rules. Not committed (waiting for "push"). |
| 4.5 | Vault hardening and UX (owner's pack) | Completed (tests pass) | 2026-11-29 | User-chosen idle auto-lock (5/15/30/60/120/240 min, vault.settings, applies at once, 12 h cap kept) + 1-minute chrome.alarms background auto-lock (Kite state follows); restart = locked (proven in real Chrome by relaunching the profile); vault.status adds autoLockAt/waitUntil/failures/idle; shared unlock form with live countdown + disabled button (attempt limit also guards change-passphrase); change passphrase re-encrypts all entries in one storage write (atomic under injected write failure and corrupt entry); wipe-all works locked, disconnects Kite first, typed RESET; Vault card in the side panel. Security scan (plain + 8 encodings + every 8-char window) over storage.local + every IndexedDB store: clean at unit level (whole session) and in real Chrome. 459 unit/component tests (new: vaultHardening.test.ts 17, vault.test.tsx 13); Playwright 8 passed (new vault.spec.ts). ADR-043. Not committed (waiting for "push"). |
| 4.4 | Kite REST client, production quality (owner's pack) | Completed (tests pass; limits re-check blocked - official-page values of 2026-11-28 kept, owner paste requested) | 2026-11-29 | Limits re-verification attempted first: kite.trade unreachable (curl + web-fetch DNS), official clients hold no limits; shapes re-confirmed in gokiteconnect/kiteconnectjs. KITE_CONFIG.rest with source + checkedOn (buckets quote 1/s shared by ltp/ohlc, historical 3/s, other 10/s, queue 20; timeouts 7/60/10 s; retry GET-only 429/502/503/504 full jitter 500 ms..8 s x3, Retry-After; batch 500/1000/1000; CSV columns; intervals). One HTTP core for all Kite calls (session calls moved onto it): token bucket FIFO + KITE_CLIENT_BUSY + abort, per-attempt timeout + caller AbortSignal, zod envelope + schemas (drift -> KITE_RESPONSE_INVALID with field paths), 12-row error map, redacted logs (route only). Typed client: profile, instruments CSV (gzip both ways, RFC 4180, header check, bad rows counted), quote/ltp/ohlc (batching, dedupe, oi/open_interest), historical (validated params, +0530 candles, oi). Observer -> Step 4.3 state machine. 429 unit tests pass (new: tokenBucket.test.ts 34, kiteRest.test.ts 37; 5 consecutive runs green); 2 planted defects caught. ADR-042. Not committed (waiting for "push"). |
| 4.3 | Session lifecycle and daily expiry (owner's pack) | Completed (tests pass; gaps: live data / stale market views do not exist yet - contracts + calls in place for Phase 5) | 2026-11-29 | Pure state machine NOT_CONFIGURED/LOCKED/DISCONNECTED/CONNECTING/CONNECTED/EXPIRED/ERROR, 12 events, 23 legal of 84 pairs, illegal refused (KITE_STATE_CONFLICT); reconcile with vault/session/clock facts on every status read. Expiry: 403 TokenException -> KITE_SESSION_EXPIRED -> EXPIRED (not on the login exchange); daily time from config (06:00 Asia/Kolkata) via chrome.alarms + clock check; on EXPIRED: live-data stop hook, token removed, user id kept, staleSince, one-click 'Reconnect as ...'. Disconnect: local first, then one DELETE /session/token (re-checked in pykiteconnect); remote FAILED shown, not blocking. Forget: confirmation dialog, unlock if locked, disconnect, vault wipe (or Kite slot only if an AI key exists). Side-panel status bar (aria-live) + toolbar badge/tooltip via chrome.action. 358 unit/component tests pass (new: connectionMachine 102, sessionExpiry 9, kiteConnection 28, kiteConnect.test.tsx 5 -> 21); Playwright 7 passed (new kite-status.spec in real Chrome: badge + status bar). ADR-041. Not committed (waiting for "push"). |
| 4.2 | Kite login and token exchange (owner's pack) | Completed (tests pass against a mock Kite; real-key check = owner's manual test) | 2026-11-29 | Login facts re-verified (W9) against pykiteconnect 2f67c46 (kite.trade still blocked). "Connect Kite": unlock vault if locked -> launchWebAuthFlow with the official login URL (v=3, api_key, one-time state) -> redirect validation (origin/path, status=success, request_token, state equal/fresh/single use) -> WebCrypto checksum -> POST /session/token (form, X-Kite-Version 3, no retry) -> GET /user/profile (same user_id) -> storage.session kite.session (5 allow-listed fields) -> masked user id. Minimal typed Kite client. docs/MANUAL_KITE_TEST.md for the owner. 203 tests pass (new: kiteLogin.test.ts 15 vs a local HTTP mock of Kite, kiteConnect.test.tsx 5). ADR-040. Not committed (waiting for "push"). |
| 4.1 | Kite setup wizard (owner's pack, Phase 4) | Completed (tests pass) | 2026-11-29 | Side-panel wizard, 5 steps: about + plan (price from versioned config + verify link), create-app walkthrough with chrome.identity redirect URL + Copy, API key/secret (format check, masked secret with show/hide, paste, trim), vault passphrase (strength meter, min 12, "cannot be recovered" confirmation), save to the local vault + "nothing left this browser" confirmation. Service worker now owns the vault; bus messages vault.status / kite.saveCredentials (sensitive, side panel only). 183 unit/component tests pass (new: kiteWizard.test.tsx 9, kiteSetup.test.ts 12). ADR-039. Not committed (waiting for "push"). |
| 3.9 | Auth security review (owner's pack; no features) | Completed (no open Critical/High; owner approved Phase 4 by sending Step 4.1) - new ITs run in CI | 2026-11-29 | docs/SECURITY_REVIEW_AUTH.md: ASVS L2 V2/V3/V4 + API Top 10; two independent reviews + own checks. Fixed: 2 High (open email-change link survived reset/password change/logout-all/deletion -> PendingLinks; ver cache rejected the new token after a password change -> user signed out), 4 Medium (cancel-deletion events rolled back; IPv6 rate-limit keys per /64; extension logout-all false success; bus timeout < worst case), 5 Low. Open: 3 Medium (pre-hijacking, lockout DoS, per-email bucket drain - owner decisions), 6 Low, Info. Backend 196 + frontend 162 tests pass. Pushed 5cd326b (backend) / cedde56 (frontend). |
| 3.8 | Extension account UI and token handling (owner's pack; roadmap 3.6/3.7 skipped by the owner's numbering) | Partially Completed - done-criterion (account e2e against the real backend) pending the CI run after push | 2026-11-29 | Service-worker API client (base URL from build config, Bearer header, single-flight refresh with race test, clean logout on refresh failure, zod-validated responses, problem+json -> AppError); token storage per AUTH_DESIGN 6 (memory + storage.session / storage.local); account.* bus messages (tokens never leave the worker); side-panel screens Welcome, Register, Verify notice, Login, Forgot, Reset (deep link), Cancel deletion, Account (profile, password, email, sessions + revoke, security events, export with reauth, delete) with React Hook Form + zod mirroring backend rules, accessible errors, busy states; no 2FA screens (D3/U-6). 154 unit/component tests + 6 existing e2e pass locally; account e2e passed only in a DRY RUN against a local mock (not the real backend) - the real run is the new CI job "account e2e". ADR-038. Pushed cedde56 (frontend) / 5cd326b (backend docs). |
| 3.5 | Sessions, security events, deletion, export (owner's pack) | Partially Completed - done-criterion (ITs green) pending the CI run after push | 2026-11-29 | GET /account/sessions (current flag via sid), DELETE /account/sessions/{id} (own only, foreign id = 404); GET /account/security-events (keyset paging, newest first, masked IP); POST /account/delete (password + "DELETE", GRACE_PERIOD 7 d per D4: DELETION_PENDING, sessions revoked, login 403, POST /auth/cancel-deletion), deletion job (@Scheduled + FOR UPDATE SKIP LOCKED, anonymous record kept, cascade delete), V8 deletion_requests; GET /account/export (all user rows, no secrets, recent auth + POST /auth/reauth); auth_time on refresh fixed. 192 unit/slice tests pass locally; AccountDataIT (11 tests incl. 2 explicit user-A-vs-B tests) written - CI runs it. ADR-037. Pushed 1cf0ed2 (backend) / a28efa3 (frontend docs); IT result pending CI. |
| 3.4 | Forgot/reset/change password, change email (owner's pack) | Partially Completed - done-criterion (ITs green) pending the CI run after push | 2026-11-29 | POST /auth/forgot-password (always 202, IP + email limits, hashed single-use 60-min token, supersede, async mail), POST /auth/reset-password (row lock, one token-invalid, policy, all families revoked, token_version++, lockout cleared, event + notice); PATCH /account/password (current password, other sessions revoked, current kept via new `sid` claim, event + notice); PATCH /account/email (new address verified first, old address notified, taken address = same 202 + notice to its owner), POST /account/email/confirm (single use, re-check uniqueness, 409 email-unavailable); landing pages /app/reset-password and /app/confirm-email; 6 mail templates. 175 unit/slice tests pass locally; PasswordAndEmailChangeIT (14 tests, MySQL + Mailpit) written - CI runs it. ADR-036. Pushed d48954f (backend) / 26cd5fb (frontend docs); IT result pending CI. |
| 3.3 | Login, JWT, refresh rotation, logout (owner's pack) | Partially Completed - done-criterion (ITs green) pending the CI run after push | 2026-11-29 | POST /auth/login (one Argon2 check on every path, uniform 401 invalid-credentials, 403 email-not-verified only after the right password, per-IP limit, progressive lockout 1/5/15/60 min + ACCOUNT_LOCKED_TEMPORARILY event + notice mail); JwtService ES256 (kid, typ at+jwt, ver) with keys from JWT_KEYS/JWT_ACTIVE_KID, decoder rejecting alg none/HS256/foreign key/typ/iss/aud/exp/stale ver; opaque rt_ refresh tokens (SHA-256 stored) rotated per refresh under FOR UPDATE, reuse of a rotated token revokes the family + REFRESH_TOKEN_REUSE event + mail; /auth/refresh, /auth/logout, /auth/logout-all (token_version++), GET /me; resource-server filter + method security. docs/RUNBOOK.md (key generation + rotation + emergency) and scripts/generate-jwt-key.sh. 151 unit/slice tests pass locally; LoginSessionIT (8 tests, MySQL + Mailpit) written - CI runs it. ADR-035. Pushed a486803 (backend) / b59421a (frontend docs); LoginSessionIT result pending CI. |
| 3.2 | Register and email verification (owner's pack) | Completed (ITs green in CI on push 353f07c) | 2026-11-29 | POST /auth/register (202 CHECK_EMAIL on all paths, one Argon2 hash each, async mail after commit, consents, REGISTERED event, 409 consent-version-outdated, password policy + deny-list), POST /auth/verify-email (hashed single-use expiring token), POST /auth/resend-verification (silent 202); Bucket4j limits + 429/Retry-After; EmailService + SMTP + HTML/text templates; landing page /app/verify-email with page CSP; public auth paths narrowed to the 3 POSTs. 136 unit/slice tests pass locally; RegistrationFlowIT (Mailpit + MySQL: success, duplicate shape, weak password, expired/reused token, resend, timing) and RateLimitIT written - CI runs them. ADR-034. Pushed 353f07c (backend) / 84dc122 (frontend docs). |
| 3.1 | Auth schema and repositories (owner's pack, Phase 3) | Completed (ITs green in CI on push 353f07c) | 2026-11-29 | V3-V7 (consents, email_verification_tokens, password_reset_tokens, refresh_tokens, security_events; exact DATA_DESIGN DDL, ascii_bin enum columns, REVERSE comments); 6 entities + enums; 6 repositories with explicit JPQL for auth lookups, FOR UPDATE rotation lock, family/user revocation, append-only consents/events, keyset paging. Tests: 17 domain unit tests pass locally (95 total); 36 new repository ITs (uniqueness, CHECK, FK, cascade, EXPLAIN index use, row-lock wait) written - not executable here (no Docker), CI runs them. MFA/Google tables skipped (U-6). ADR-033. Pushed 353f07c (backend) / 84dc122 (frontend docs). |
| 2.7 | Foundation review (owner's pack) | Completed (owner approved Phase 3 by sending Step 3.1) | 2026-11-29 | Two independent reviews + own checks; all High fixed (2 IT assertions that would fail in CI; JSON/prefixed-key redaction gaps on both sides; ineffective ESLint storage.sync ban) plus security-relevant Mediums (seed marker stop, migration-edit gate, bundle-scan gaps incl. real zod Function() probe, offscreen sender check + getManifest fallback, offscreen race, vault mutex). A1: no endpoint accepts a body; A1GuardTest scans every handler + migration (planted controller caught). Bundle scan: planted mock caught (4 findings), removed, clean. Deferred items in ADR-032. Not committed (waiting for "push"). |
| 2.6 | CI pipeline (owner's pack) | Completed (agent side; owner verifies CI after push) | 2026-11-29 | GitHub Actions (D10 not found - assumption): frontend.yml (install frozen -> format -> lint -> typecheck -> unit; prod build + bundle scan; pnpm audit gate), backend.yml (mvnw verify with Testcontainers, docker info check; OWASP dependency-check CVSS>=7), secret-scan.yml (pinned gitleaks, branch history + tree). Actions SHA-pinned; pnpm/Maven/wrapper/NVD caches; expiring suppression process (audit-suppressions.json, dependency-check-suppressions.xml); docs/CI.md; ADR-031. Locally green: all frontend job commands, backend verify -DskipITs (61), gitleaks both branches. Locally blocked: ITs (B-5), dependency-check NVD/CISA download (network policy). Not committed (waiting for "push"). |
| 2.5 | Local development environment (owner's pack) | Partially Completed | 2026-11-29 | backend/docker-compose.yml (mysql:8.4.11 utf8mb4/UTC + healthcheck, mailpit v1.33.1, 127.0.0.1 only); root Makefile on both branches (up, down, be-run, be-test, fe-dev, fe-build, fe-test, e2e, lint-all, migrate); V2__create_users.sql (DATA_DESIGN 1.3) + local-only seed callback (verified ACTIVE dev user, Argon2id; not in the jar; LocalSeedGuard); docs/LOCAL_SETUP.md. Demonstrated: help, lint-all, be-test SKIP_ITS=1 (61 tests), fe-test (110), fe-build + e2e (5/5), fe-dev (Vite ready), compose config valid. **Gap (B-5): up/down/migrate/be-run need Docker - they ran and failed only at the missing daemon/database; V2 + seed on MySQL (LocalSeedIT, FlywayMigrationIT) not executed.** ADR-030. Not committed (waiting for "push"). |
| 2.4 | Backend skeleton (Spring Boot) (owner's pack) | Partially Completed | 2026-11-29 | com.theuns.optionchain with config/web/service/repo/domain/security/email/common; starters via Boot BOM + springdoc 2.10.0 + logstash-logback-encoder 8.1; application.yml + local/test/prod, AppProperties validated (fail fast); JSON logs with field + value redaction, request-id MDC filter; problem+json catalogue (+3 slugs) incl. /error; stateless deny-by-default security, headers, CORS from config; Flyway V1__baseline.sql; readiness = readinessState + db. 55 unit/slice tests pass. **Gap: the 9 Testcontainers ITs (context load, health, readiness-db, Flyway on MySQL 8.4.11) are written but NOT executed - Docker daemon start denied in this session.** Found + fixed latent 2.1 defect (google-java-format 1.37.0 incompatible with Spotless -> 1.36.0 + .mvn/jvm.config). ADR-029. Committed and pushed 2026-11-29 (backend 991b16c). ITs deferred by owner to project end. |
| 2.3 | Extension core libraries (owner's pack) | Completed | 2026-11-29 | packages/shared: AppError (code, userMessage, safeDetails, cause; wire form), levelled logger with key + pattern redaction, bus contracts (envelope, defineMessage/registry). extension/src/core: bus client/server (zod payload + response, sender check by extension id + page URL, per-type timeouts, AppError channel), typed chrome.storage (local/session only), IndexedDB v1 via idb with versioned migrations, vault (PBKDF2-SHA-256 600k floor, AES-GCM-256 + AAD, vault.meta check value, auto-lock, back-off, change passphrase, wipe). Vitest 110/110; e2e flake fixed (5/5 x5). Non-UI rule enforced (ESLint + test + core typechecked without DOM). ADR-028; deps idb 8.0.4, vitest 5.1.0, fake-indexeddb 6.2.8. Committed and pushed 2026-11-29 (frontend f281e95). |
| 2.2 | Extension skeleton (MV3 + React + Vite) (owner's pack) | Completed | 2026-11-29 | CRXJS 3 + Vite 8 + React 18: service worker, side panel, popup, options, offscreen page, Web Worker, empty Kite content script (flag, ADR-008). Manifest: sidePanel, offscreen, storage, identity, alarms; host api.kite.trade only. Strict CSP. Stable ID meifdjhfogjajeieamkoadpeigcaglpp via public key. Dev HMR + prod build + bundle scan. Typed zod ping SP->SW->offscreen->worker->back rendered in React. Playwright e2e 5/5 (x4 runs) incl. hidden-context error capture. PERMISSIONS_JUSTIFICATION.md, extension/README.md (contexts in plain language), ADR-027. Committed and pushed 2026-11-29. |
| 2.1 | Monorepo scaffold and tooling (owner's pack, Phase 2 Foundation) | Completed | 2026-11-29 | Frontend: pnpm 12.21.0 workspace (extension, packages/analytics, packages/shared), TS 6.0.3 strict base, ESLint 10 + typescript-eslint strictTypeChecked, Prettier, EditorConfig, .nvmrc 22.23.5, lockfile. Backend: Maven wrapper 3.9.11 (SHA-256 pinned), Boot 3.5.16 parent, enforcer (Java 21, Maven 3.9+, no H2, pinned plugins), Spotless. Both: .gitignore, .env.example (names only), gitleaks 8.30.1 pre-commit hook, README. ADR-024..026, DEPENDENCIES.md. Committed and pushed 2026-11-29. |
| 1.8 | Implementation plan and test strategy (owner's pack) | Completed | 2026-11-29 | IMPLEMENTATION_PLAN.md (58 roadmap steps 2.1-14.5 + re-inserted foundation steps 2.0a-c, 4.0a-d; ordered tasks, deps, files). TEST_STRATEGY.md (12 test types, mock servers incl. real Kite binary WS format and Gemini SSE, mock exclusion + bundle scan, coverage gates, CI matrix, 204 planned test IDs). Traceability matrix Test column filled (planned). ADR-020 proposed (Gatling). Phase 1 approval checklist below. Committed and pushed 2026-11-29. |
| 1.7 | UI/UX design and API contracts (owner's pack) | Completed | 2026-11-29 | FRONTEND_DESIGN.md (surfaces, 14 screens with wireframes, 13-state precedence + per-screen matrix, chain table spec with cell-level updates, theme tokens AA-checked, a11y). API_CONTRACTS.md (36 operations: 24 AUTH_DESIGN + 12 proposed, 26 problem slugs, 39 extension messages + 8 events/ports, 77/77 requirement map). backend/src/main/resources/openapi/openapi.yaml (OpenAPI 3.1 draft, backend branch only). Committed and pushed 2026-11-29. |
| 1.6 | Gemini AI layer design (owner's pack) | Completed | 2026-11-29 | AI_DESIGN.md: key in same vault (separate slot), direct browser->Google calls (CORS verified by live preflight), offscreen fallback, ai.v1.json config (no hardcoded model id), free-tier warning + timestamped opt-in, context JSON Schema with size budget + truncation order, 5 versioned prompt templates (system + 4), guard patterns (warn/block per D8, default block), sanitised markdown, disclaimer, SSE streaming/cancel/timeouts, 25-row error map, usage meter, kill switch, cooldown. Committed and pushed 2026-11-29. |

## Current step

Phase 4 steps 4.1-4.6 done (4.3-4.6 local, not committed - waiting for "push" ; 4.1-4.2 pushed 0b8aa9c / ad0cbce). CI of the latest pushes checked on 2026-11-29 (session resume): backend ITs red since Step 3.5 (3 failures, see Bugs BUG-1/BUG-2) and the account e2e red (BUG-1) - fix proposed, not applied (owner sent Step 4.3 next). Phase 5 in progress (owner sent Step 5.1). Step 5.1 done locally, not committed - waiting for "push". Waiting for the next step (W1). Owner actions: decide the BUG-1/BUG-2 fix; paste kite.trade/docs/connect/v3/exceptions (rate-limit re-check, Step 4.4); run docs/MANUAL_KITE_TEST.md with your real key and report the filled-in block; NVD_API_KEY; U-28; D10; production API host; security Mediums F-B2/F-B3/F-B12; Zerodha price article URL; developer-console screenshots (O-9).

Note: the owner's pack defines Phase 2 as **Foundation** (Step 2.1 = monorepo scaffold). The pack wins over DEVELOPMENT_ROADMAP / IMPLEMENTATION_PLAN numbering (U-26); the plan's foundation tasks 2.0a-c / 4.0a-d are being delivered through the pack's Phase 2 steps and the plan will be re-mapped as pack steps arrive.

Note: the owner's pack numbering differs from DEVELOPMENT_ROADMAP.md (roadmap 1.3 = message bus/logger/storage wrappers; owner's 1.3 = data design). Owner's pack is followed; roadmap to be re-aligned when the pack's step list is shared (U-26).

## Pending steps

From docs/DEVELOPMENT_ROADMAP.md (agent-proposed in Step 0.5; APPROVED 2026-11-28,
owner-delegated). Full goals, dependencies, risks and estimates are in that file.

| Phase | Name | Steps |
|---|---|---|
| 0 | Discovery and analysis | 0.1, 0.2, 0.3, 0.4, 0.5 |
| 1 | Foundation | 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7 |
| 2 | Backend auth core | 2.1, 2.2, 2.3, 2.4, 2.5 |
| 3 | Backend account management | 3.1, 3.2, 3.3, 3.4, 3.5, 3.6 |
| 4 | Kite connection | 4.1, 4.2, 4.3, 4.4, 4.5 |
| 5 | Market data | 5.1, 5.2, 5.3, 5.4, 5.5 |
| 6 | Analytics engine | 6.1, 6.2, 6.3, 6.4, 6.5 |
| 7 | UI shell and states | 7.1, 7.2, 7.3, 7.4 |
| 8 | Chain and analytics UI | 8.1, 8.2, 8.3, 8.4, 8.5 |
| 9 | Settings and account integration | 9.1, 9.2, 9.3, 9.4 |
| 10 | AI (Gemini) | 10.1, 10.2, 10.3, 10.4 |
| 11 | Advanced I | 11.1, 11.2 |
| 12 | Advanced II | 12.1, 12.2, 12.3, 12.4 |
| 13 | Compliance deliverables and hardening | 13.1, 13.2, 13.3, 13.4 |
| 14 | Operations and release | 14.1, 14.2, 14.3, 14.4, 14.5 |

## Requirements status

Full specification and traceability matrix: docs/REQUIREMENT_ANALYSIS.md
(77 requirements: ACC 17, KITE 8, MKT 8, ANA 7, UI 11, AI 8, ADV 8, OPS 5,
LEG 5). All Missing - no application code exists.

Architecture rules from CLAUDE.md. Classification: Confirmed requirement.
Status: Not started.

| ID | Requirement (short) | Status |
|---|---|---|
| A1 | Kite/Gemini keys, tokens and market data stay in the browser only | Not started |
| A2 | Official Kite Connect API only, user's own key | Not started |
| A3 | Never place/modify/cancel orders | Not started |
| A4 | Educational output only, no recommendations | Not started |
| A5 | No hardcoded market/business values | Not started |
| B1-B6 | Backend standards (Java 21, Spring Boot 3.x, MySQL 8, security, logging, tests) | Not started |
| F1-F7 | Extension standards (strict TS, MV3, message bus, storage, React, CSP, logging) | Not started |
| Scope | NSE/BSE optionable indices + Nifty 50 stocks with options | Not started |

## Phase 1 approval checklist (Step 1.8)

Decisions made or proposed during Phase 1 that need the owner's yes/no.
"Agent" = chosen by the agent (often owner-delegated); recommendation in the last column.

Owner answered on 2026-11-29: items 1, 3-17 approved (see Unresolved table); item 2 (ADR-020) rejected (manual load tests); item 12 replaced by U-38 / ADR-022 / ADR-023. Open before Phase 10: AI_DESIGN revision for ADR-023.

| # | Item | Source | Made by | Recommendation |
|---|---|---|---|---|
| 1 | Stack/library ADR-009..018 (React 18, Spring Boot 3.5/Java 21/MySQL 8.4, CRXJS, zustand+TanStack Query, visx, idb, Nimbus JWT, BIGINT+UUIDv7, SMTP+Mailpit, Bucket4j) + U-24/U-25 version questions | DECISIONS | Agent | Approve; decide U-24 (React 18 vs 19) and U-25 (Boot 3.5 vs 4.x) |
| 2 | ADR-020 Gatling for load tests | DECISIONS | Agent (proposed) | Approve |
| 3 | Foundation steps 2.0a-c / 4.0a-d (U-36) and Java base package (U-37) | IMPLEMENTATION_PLAN 1 | Agent | Approve; name the package |
| 4 | `journal_entries` not created in MySQL - ADR-006 stands (U-30) | DATA_DESIGN 1.16 | Agent (follows owner ADR) | Confirm ADR-006 |
| 5 | Alert rules sync shape only, no threshold (U-31) | DATA_DESIGN 1.14 | Agent | Approve shape-only |
| 6 | IndexedDB single `instruments` store instead of per-day stores (U-32) | DATA_DESIGN 3.1 | Agent | Approve single store |
| 7 | Recovery codes HMAC with server key (U-33) | DATA_DESIGN 1.10 | Agent | Approve HMAC |
| 8 | Email uniqueness via `email_normalized` + `utf8mb4_0900_bin`; VARCHAR+CHECK instead of ENUM; CHAR(64) hex hashes (owner) | DATA_DESIGN 1 | Agent / owner | Approve |
| 9 | D13 Kite redirect fallback (F2 loopback preferred over F1 static page) - only if B-4 test fails | KITE 1.5 | Open | Defer until Step 4.2 test; pre-approve F2 if possible |
| 10 | Vault: PBKDF2 600k floor; auto-lock 60 min idle / 12 h; lock keeps Kite session; access token not persisted in vault | KITE 2 | Agent | Approve |
| 11 | Kite login from side panel; REST client in service worker with shared 1 req/s quote bucket | KITE 3, 5 | Agent | Approve |
| 12 | Order window = offsite basket via bundled page, LIMIT default, no MARKET | KITE 7 | Agent | Approve; paste the Offsite orders page |
| 13 | AI: same vault slot; side panel -> Google direct, offscreen fallback; AI off by default; `excludeRawPrices` default true; guard default **block** (D8 not provided) | AI_DESIGN | Agent | Decide D8; decide D6 before Phase 10 |
| 14 | Analytics: stance weights 4/2/4, PCR bands 0.7/0.9/1.1/1.3, max-pain band 0.5 %, build-up thresholds 1 % / 2 %, tie rules, integer arithmetic | ANALYTICS_DESIGN | Agent (Technical assumption) | Approve as starting values |
| 15 | 12 proposed endpoints (U-34) incl. reauth (U-27) | API_CONTRACTS 2 | Agent | Approve |
| 16 | UI: popup with Open app (no action-click panel), calls-left/puts-right (U-35), blue/vermillion palette, WCAG 2.2 AA target | FRONTEND_DESIGN | Agent | Approve; confirm U-35 |
| 17 | Coverage gates and CI matrix | TEST_STRATEGY 5-6 | Agent | Approve |
| 18 | Still open from earlier (not Phase 1 choices but block later phases): D4/U-8 deletion policy, D6, D7/U-10/U-15, U-6, U-7, U-9, U-11, U-12, U-21..U-23, U-26, U-28, U-29, U-1/U-2/U-3 | various | Owner | Answer before the phase that needs each |

## Bugs

| ID | Found | Bug | Impact | Status |
|---|---|---|---|---|
| BUG-1 | 2026-11-29 (CI check at session resume) | Backend `spring.jackson.default-property-inclusion: non_null` (application.yml) drops null fields from JSON, but openapi.yaml and the extension's zod schemas require them present as `null` (e.g. `nextCursor`, `displayName`, `deviceLabel`, `ipMasked`, `effectiveAt`) | CI: `AccountDataIT.securityEventsArePagedNewestFirstAndOnlyTheCallersOwn` loops (missing `nextCursor` read as an empty cursor = first page); account e2e fails at the security-events list (zod rejects the page). Real users without a display name would fail login in the extension (TokenResponse.user.displayName missing) | Open - proposed fix: remove `non_null` (problem responses unaffected - built as maps), add a web-slice test for explicit nulls; owner to approve |
| BUG-2 | 2026-11-29 (same) | Two ITs not updated for V8 `deletion_requests` (Step 3.5): `LocalSeedIT` expects V1-V7; `CascadeDeleteIT` expects only CASCADE FKs (V8's SET NULL is by design, ADR-037) | Backend CI red since push 1cf0ed2 (Steps 3.3/3.4 runs were green) | Open - proposed fix: update both expectations |

## Blockers

| ID | Blocker | Impact | Needs |
|---|---|---|---|
| B-1 | Original step pack not provided | Roadmap is agent-proposed (DEVELOPMENT_ROADMAP.md) | RESOLVED 2026-11-28 - proposed roadmap approved (owner-delegated) |
| B-2 | PART A (benchmark / competing product) not provided | EXTERNAL_FACTS "Competing product" row points to missing content; REQUIREMENT_ANALYSIS section 11 is not a benchmark comparison yet | Owner to paste PART A |
| B-3 | Session network policy blocks kite.trade, ai.google.dev, developer.chrome.com, sebi.gov.in, NSE archives | Facts can only come from owner-pasted pages or search snippets | Workaround in use (owner pastes pages; search allowed). Not blocking now |
| B-5 | PARTIALLY RESOLVED 2026-11-29: CI (GitHub Actions) runs the Testcontainers ITs - 14/14 passed on push 7f3b495. Still: no Docker daemon in agent sessions (start denied; MySQL install denied too) | Testcontainers ITs (backend) cannot run here; ITs added in later steps also stay unexecuted until then | Owner runs `cd backend && ./mvnw verify` with Docker at project end (owner decision 2026-11-29) |
| B-4 | PARTIALLY RESOLVED 2026-11-28: Kite console accepts the chromiumapp.org redirect format (owner test); IP whitelist field is mandatory (IPv4 entered) | End-to-end login + data calls from a non-whitelisted IP still to test | Step 4.2 |

## Decisions log

| Date | Decision | By | Reference |
|---|---|---|---|
| 2026-11-29 | Phase 5 approved (owner sent Step 5.1) | Owner | - |
| 2026-11-29 | Step 5.1: SW orchestrates, offscreen Web Worker downloads/parses/stores; all rows of NSE/BSE/NFO/BFO stored (scope filter in 5.2); due at 08:30 IST; resumable per exchange; mock-Kite TEST build for the real-Chrome e2e; CI e2e job | Agent within owner Step 5.1 | ADR-044 |
| 2026-11-29 | Step 4.6: review dispositions (2 Medium + 5 Low fixed, K-5/K-9 moved to Phase 5, K-10 accepted); TokenException with any status = expired; Kite fetches refuse redirects | Agent within owner Step 4.6 | SECURITY_REVIEW_KITE.md |
| 2026-11-29 | Step 4.5: idle auto-lock as a user setting from config choices; 1-minute background auto-lock alarm; wipe-all works locked and disconnects Kite first; change-passphrase atomic via one storage write (existing design, now proven); window-based secret scan | Agent within owner Step 4.5 | ADR-043 |
| 2026-11-29 | Step 4.4: one HTTP core for all Kite REST calls; ltp/ohlc share the quote bucket; GET-only retries with full jitter; non-strict zod schemas; KITE_UNAVAILABLE kept for transport errors; historical max range not enforced until verified; limits kept from 2026-11-28 (re-check blocked) | Agent within owner Step 4.4 | ADR-042 |
| 2026-11-29 | Step 4.3: owner's state names (no OFFLINE state); reconcile on every status read; expiry by 403 TokenException + chrome.alarms at config time; disconnect local first + one DELETE; forget wipes the vault unless an AI key exists; status via storage.session change event; badge via chrome.action; live-data stop is a hook until Phase 5 | Agent within owner Step 4.3 | ADR-041 |
| 2026-11-28 | Project lives in branches `frontend` and `backend` of `sskumaraloha/research-paper` because a new repository could not be created | Owner | - |
| 2026-11-28 | Same docs (`docs/*`) kept on both branches for now | Agent (assumption, needs owner confirmation) | See Unresolved U-1 |

| 2026-11-28 | Kite api_secret held per user, encrypted in the browser (ADR-001) | Owner | docs/DECISIONS.md ADR-001 |
| 2026-11-28 | Owner will test Kite redirect acceptance of chromiumapp.org | Owner | B-4 |
| 2026-11-28 | Gemini key held per user, encrypted in the browser (ADR-002) | Owner | ADR-002 |
| 2026-11-28 | Backend account optional (ADR-003) | Agent, delegated by owner | ADR-003 |
| 2026-11-28 | Paper-trade journal opt-in sync to user account (ADR-004) - later superseded by ADR-006 | Owner | ADR-004 |
| 2026-11-28 | WebSocket in offscreen document, verify by spike before 5.3 (ADR-005) | Agent, delegated by owner | ADR-005 |
| 2026-11-28 | Keep CLAUDE.md A1 unchanged; journal local only (ADR-006 supersedes ADR-004) | Owner | ADR-006 |
| 2026-11-28 | JWT signing ES256 (ADR-007) | Owner | ADR-007 |
| 2026-11-28 | No kite.zerodha.com content script in first release (ADR-008) | Owner | ADR-008 |
| 2026-11-28 | Commit and push Steps 0.1-0.4 docs to frontend and backend | Owner | - |
| 2026-11-28 | Roadmap (DEVELOPMENT_ROADMAP.md) approved; commit and push Step 0.5 | Owner (delegated to agent) | G-19, B-1 |
| 2026-11-28 | Kite redirect test: owner does a quick console check now, full login test at Step 4.2 | Agent recommendation | B-4 |
| 2026-11-28 | Backend token storage in extension: access in memory + storage.session, refresh in storage.local (ADR-019) | Owner (Step 1.2) | ADR-019 |
| 2026-11-29 | `journal_entries` from the Step 1.3 list NOT created in MySQL because of ADR-006 (owner); journal in IndexedDB | Agent (follows ADR-006) | U-30 |
| 2026-11-29 | Step 4.2: login split side panel / service worker as designed; profile check after exchange (owner) although design 3.5 used it for diagnostics only; tests against a local HTTP mock of Kite | Agent within owner Step 4.2 | ADR-040 |
| 2026-11-29 | Step 4.1: price from versioned TS config; key format [TA]; vault owned by the service worker; local strength heuristic (no zxcvbn) | Agent within owner Step 4.1 | ADR-039 |
| 2026-11-29 | Step 3.9: review severities and dispositions (2 High fixed; open Mediums F-B2/F-B3/F-B12 need owner decisions) | Agent within owner Step 3.9 | SECURITY_REVIEW_AUTH.md |
| 2026-11-29 | Step 3.8: API client + tokens only in the service worker; production API base URL is a placeholder until a host exists; e2e runs in CI against the backend branch | Agent within owner Step 3.8 | ADR-038 |
| 2026-11-29 | Step 3.5: deletion job guarded by FOR UPDATE SKIP LOCKED (no ShedLock) + single-instance assumption; reauth returns access token only; V8 instead of planned V10; retention purge jobs deferred | Agent within owner Step 3.5 | ADR-037 |
| 2026-11-29 | Step 3.4: reset token 60 min; `sid` claim added to access tokens; email change never revokes sessions; taken address handled silently with owner notice; no timing IT for forgot (documented) | Agent within owner Step 3.4 | ADR-036 |
| 2026-11-29 | Step 3.3: service results instead of exceptions; lockout in memory keyed by email (also unknown emails); reuse = rotated token only; ephemeral JWT key only in local/test; MFA branch deferred (U-6) | Agent within owner Step 3.3 | ADR-035 |
| 2026-11-29 | Step 3.2: reused verification token fails (owner step) instead of AUTH_DESIGN idempotent retry; landing page included; public auth paths = 3 POSTs, anyRequest authenticated(); mail via after-commit async events; deny-list from SecLists (U-28 proposal) | Agent within owner Step 3.2 | ADR-034 |
| 2026-11-29 | Phase 3 approved (owner sent Step 3.1) | Owner | - |
| 2026-11-29 | Step 3.1: MFA/Google tables not created (U-6 later); one migration per table; token_version int; append-only consent/event repositories | Agent within owner Step 3.1 | ADR-033 |
| 2026-11-29 | Foundation review dispositions: Highs fixed, cheap security Mediums fixed, rest deferred with reasons | Agent within owner Step 2.7 | ADR-032 |
| 2026-11-29 | CI on GitHub Actions (D10 not found in docs); OWASP dependency-check + pnpm audit with expiring suppressions; .github shared on both branches | Agent within owner Step 2.6 (platform to confirm) | ADR-031 |
| 2026-11-29 | Seed user needs the users table now: V2__create_users.sql (exact DATA_DESIGN 1.3) + Argon2id dev user; BouncyCastle test scope | Owner (option 1 of 3) | ADR-030 |
| 2026-11-29 | Seed as local-only Flyway afterMigrate callback outside the jar + LocalSeedGuard; root Makefile on both branches; compose in backend/ | Agent within owner Step 2.5 | ADR-030 |
| 2026-11-29 | Running the Testcontainers ITs (Step 2.4) deferred to project end; owner runs them with Docker then | Owner | B-5 |
| 2026-11-29 | Commit and push Steps 2.3 and 2.4 ("push all") | Owner | - |
| 2026-11-29 | Backend skeleton choices: base package com.theuns.optionchain; logstash encoder + custom maskers; standard readiness path; slugs forbidden/method-not-allowed/not-acceptable added; ITs fail without Docker (-DskipITs to skip); mysql:8.4.11; V1__baseline.sql | Agent within owner Step 2.4 | ADR-029 |
| 2026-11-29 | google-java-format 1.37.0 -> 1.36.0 (incompatible with Spotless 3.11.0) + backend/.mvn/jvm.config | Agent (Step 2.4, latent Step 2.1 defect) | DEPENDENCIES |
| 2026-11-29 | Core libs split: pure parts in packages/shared, chrome-dependent parts in extension/src/core (not the IMPLEMENTATION_PLAN 4.0c paths); vault.meta check record; NFKC passphrases; invalid stored values raise instead of being dropped | Agent within owner Step 2.3 | ADR-028 |
| 2026-11-29 | Step 2.2 e2e flake fixed (control test read serviceWorkers() before registration); withTimeout gained an optional error factory (backward compatible) | Agent (Step 2.3, W7 - checks must pass) | - |
| 2026-11-29 | Commit and push Step 2.2 | Owner | - |
| 2026-11-29 | Kite content script built behind OCL_KITE_CONTENT_SCRIPT flag (off; ADR-008 kept); alarms permission added; stable ID via public key; offscreen ready handshake | Agent within owner Step 2.2 | ADR-027 |
| 2026-11-29 | Commit and push Step 2.1 | Owner | - |
| 2026-11-29 | Monorepo split across branches: JS workspace on frontend, Maven project on backend, shared root files (README, .gitignore, .editorconfig, gitleaks) on both | Agent (Step 2.1, AS-1) | README |
| 2026-11-29 | pnpm (ADR-024), Spotless (ADR-025), gitleaks hook (ADR-026); TypeScript 6.0.3 (TS 7 unsupported by typescript-eslint) | Owner step + agent choice | DECISIONS |
| 2026-11-29 | NSE F&O 2026 holidays and timings verified from owner paste (close 15:40) - market calendar config source for Step 5.5 | Owner | EXTERNAL_FACTS B |
| 2026-11-29 | Commit and push owner answers, ADR-021..023, CLAUDE.md A4 change, Nifty 50 reference file ("push all") | Owner | - |
| 2026-11-29 | CLAUDE.md A4 changed: opt-in, labelled AI strike/trade recommendations (personal use) | Owner | ADR-023 |
| 2026-11-29 | Load tests manual by owner; ADR-020 rejected; BL tests removed from CI | Owner | TEST_STRATEGY 2.6 |
| 2026-11-29 | Owner answers to the Phase 1 questions (U-36, U-37, U-24, U-25, ADR-009..018 approved, U-34, U-9, D4/U-8, U-6, U-30..U-35, D13, D6, D7, D8) - recorded in Unresolved table and docs | Owner | Phase 1 checklist |
| 2026-11-29 | UI-11 order hand-off dropped (owner: "do not run the trade") | Owner | U-38, ADR-022 |
| 2026-11-29 | Product scope: personal use only (D7) - no public Chrome Web Store listing | Owner | ADR-021 |
| 2026-11-29 | Nifty 50 constituents from owner-supplied ind_nifty50list.csv (50 rows) stored in docs/reference | Owner | EXTERNAL_FACTS B |
| 2026-11-29 | Commit and push Steps 1.7 and 1.8 ("push all") | Owner | - |
| 2026-11-29 | openapi.yaml draft lives only on the backend branch (code path backend/...); docs stay identical on both branches | Agent (Step 1.7, AS-1/AS-2) | API_CONTRACTS 1 |
| 2026-11-29 | Popup = status + Open app (sidePanel.open on click); options page = settings; no content script (ADR-008) | Agent (Step 1.7, owner surfaces) | FRONTEND_DESIGN 1 |
| 2026-11-29 | Colour-blind-safe up/down = blue/vermillion, always with sign + arrow | Agent (Step 1.7) | FRONTEND_DESIGN 6 |
| 2026-11-29 | Commit and push Step 1.5 docs ("push all") | Owner | - |
| 2026-11-29 | Stance labels BEARISH/WEAK/NEUTRAL/STRONG/BULLISH (+INSUFFICIENT_DATA) from weighted votes (PCR band, spot vs max pain, build-up balance); weights/bands in config, Technical assumption | Owner labels; agent weights (Step 1.5) | ANALYTICS_DESIGN 6 |
| 2026-11-29 | Analytics arithmetic in integer paise with cross-multiplied threshold tests; max pain with BigInt | Agent (Step 1.5) | ANALYTICS_DESIGN 0 |
| 2026-11-29 | Commit and push Step 1.6 docs to frontend and backend | Owner | - |
| 2026-11-29 | AI calls go side panel -> Google directly (CORS verified by live preflight); offscreen fetch is the fallback; never via backend | Agent (Step 1.6, owner rule) | AI_DESIGN 1 |
| 2026-11-29 | AI guard default mode `block` until D8 is provided; `excludeRawPrices` default true until D6 | Agent (Step 1.6) | AI_DESIGN 6.2, 3 |
| 2026-11-29 | Commit and push Steps 1.3 and 1.4 docs to frontend and backend | Owner | - |
| 2026-11-29 | Vault PBKDF2-SHA-256 default and floor 600,000 iterations (OWASP cheat sheet) | Agent (Step 1.4) | KITE_INTEGRATION_DESIGN 2.2 |
| 2026-11-29 | Kite login via launchWebAuthFlow from the side panel; token exchange in service worker; access_token in storage.session only by default | Agent (Step 1.4) | KITE_INTEGRATION_DESIGN 3 |
| 2026-11-29 | Order window = offsite basket form POST from a bundled extension page on user click; Publisher JS rejected (remote code) | Agent (Step 1.4) | KITE_INTEGRATION_DESIGN 7 |
| 2026-11-29 | Email uniqueness via `email_normalized` column with `utf8mb4_0900_bin` (Java-normalised) | Agent (Step 1.3) | DATA_DESIGN 1.3 |
| 2026-11-29 | Token hashes stored as `CHAR(64)` ascii hex (owner's spec) replacing BINARY(32) from AUTH_DESIGN | Owner (Step 1.3) | DATA_DESIGN 1.17 |
| 2026-11-28 | Stack + library ADRs: ADR-009 React 18/Vite/TS, ADR-010 Java 21/Boot 3.5/MySQL 8.4/Maven, ADR-011 CRXJS, ADR-012 zustand + TanStack Query, ADR-013 visx, ADR-014 idb, ADR-015 Spring resource server (Nimbus), ADR-016 BIGINT PK + UUIDv7 public_id, ADR-017 SMTP + Mailpit (provider proposed), ADR-018 Bucket4j in-process | Agent (Step 1.1) | DECISIONS.md |

Formal ADRs go in docs/DECISIONS.md.

## Assumptions

| # | Assumption | Classification |
|---|---|---|
| AS-1 | `frontend` holds `extension/` + `packages/*`; `backend` holds `backend/` | Technical assumption |
| AS-2 | Both branches carry identical `docs/` until owner decides otherwise | Technical assumption |
| AS-3 | Rows in EXTERNAL_FACTS.md dated 2026-11-27 were checked by the owner; the agent has not re-verified them | Existing behavior |

## Unresolved business decisions

| ID | Question |
|---|---|
| U-1 | How should `docs/` stay in sync between `frontend` and `backend` (copy to both, or one branch owns docs)? |
| U-2 | Will the two branches ever be combined into one repository (as CLAUDE.md's layout assumes)? |
| U-3 | Node.js version to pin for the extension (not stated in CLAUDE.md). |
| U-4 | RESOLVED -> ADR-003 (account optional). |
| U-5 | RESOLVED -> ADR-006 (journal local only; ADR-004 superseded). |
| U-6 | RESOLVED 2026-11-29 (owner): later (not in first release). Was: Google sign-in and TOTP 2FA: first release or later? |
| U-7 | Are news sentiment (ADV-07) and Kite-page content scripts (ADV-08) in scope? |
| U-8 | RESOLVED 2026-11-29 (owner): GRACE_PERIOD of 7 days; post-deletion retention default = anonymous deletion record only (agent default, owner may change). Was: Account deletion: hard delete or grace period; security-log retention after deletion. |
| U-9 | RESOLVED 2026-11-29 (owner): Google SMTP; credentials added later by owner - dummy values in config until then (never committed). Was: Email-sending provider for verification/reset mails. |
| U-10 | RESOLVED 2026-11-29 (owner): follows D7 (personal use only); neutral educational wording kept. Was: SEBI position on "signals"/market stance (Part F D7 - not yet provided). |
| U-11 | RESOLVED 2026-11-29 (owner): owner-operated VPS (provider later). Was: Backend hosting and operator. |
| U-12 | AI kill switch: may the extension fetch any remote config flag at all (privacy, A1)? |
| U-13 | RESOLVED 2026-11-28 -> ADR-001 (Kite api_secret in browser, encrypted). |
| U-14 | RESOLVED -> ADR-002. |
| U-15 | RESOLVED 2026-11-29 (owner): follows D7 (personal use only). Was: SEBI 30-day education price-data lag (circular 08-May-2026) vs a product that shows live data and calls itself educational - legal review needed (links U-10 / Part F D7). |
| U-16 | RESOLVED -> ADR-005 (offscreen, WORKERS reason; spike before Step 5.3). |
| U-17 | RESOLVED -> owner kept A1 unchanged (ADR-006). |
| D6 | RESOLVED 2026-11-29 (owner): allowed, including the Gemini free tier (owner accepts the free-tier data-use terms shown to users); U-21/U-22 terms still to be read. Was: (Part F) May Kite-derived numbers be sent to Google Gemini (free and/or paid tier)? See COMPLIANCE_ANALYSIS section 5. |
| D7 | RESOLVED 2026-11-29 (owner): owner: "which is legal for personal use only - do that" -> product is for the owner's personal use only, not public distribution (agent draws no legal conclusion); see ADR-021. Was: (Part F) SEBI: permitted wording; RA rules, finfluencer rules, 30-day education lag. See COMPLIANCE_ANALYSIS section 7. Links U-10, U-15. |
| U-18 | RESOLVED -> ADR-007 (ES256). |
| U-19 | RESOLVED -> ADR-019 (refresh token in storage.local, owner's Step 1.2). |
| U-20 | RESOLVED -> ADR-008 (skip in first release). U-7 still open for ADV-07. |
| U-21 | Kite Connect terms of use not yet read - third-party use, storage, transmission rules. Owner to paste. |
| U-22 | Exchange data policies for showing real-time data and derived analytics to the subscriber. |
| U-23 | DPDP Rules details: breach deadlines, children's data, grievance timelines. |
| U-24 | RESOLVED 2026-11-29 (owner): React 18 (stay with CLAUDE.md; owner delegated "or which is best" - 18 kept, no CLAUDE.md change needed). Was: Keep React 18 (last release 18.3.1, 2024-04-26) or move to React 19 (19.3.1)? ADR-009. |
| U-25 | RESOLVED 2026-11-29 (owner): Spring Boot 3.5.x (stay with CLAUDE.md). Was: Keep Spring Boot 3.5.x (last release 3.5.16, 2026-06-25; free-support status NOT VERIFIED) or move to 4.x (4.2.0)? ADR-010. |
| U-26 | Share the pack's Phase 1-14 step list so the roadmap follows it. |
| D4 | RESOLVED 2026-11-29 (owner): GRACE_PERIOD, 7 days (same as U-8). Was: (Part F, not provided) Account deletion policy - AUTH_DESIGN section 10 supports IMMEDIATE and GRACE_PERIOD via config. Links U-8. |
| U-27 | RESOLVED 2026-11-29 (owner): approved (part of U-34). Was: Approve extra endpoint POST /api/v1/auth/reauth (recent authentication for export/sensitive actions)? |
| U-28 | Common-password deny-list source and size (licence, W8). PROPOSED in Step 3.2: SecLists (MIT) NCSC-100k + xato-100k, entries >= 12 chars, 1,490 entries - owner to confirm or choose another source. |
| U-29 | Verify Google OIDC values and chrome.identity.getAuthToken details before ACC-10. |
| U-30 | RESOLVED 2026-11-29 (owner): ADR-006 stands - no journal table. Was: Step 1.3 listed `journal_entries` in MySQL; ADR-006 keeps the journal browser-only. Confirm ADR-006 stands (not created) or new ADR + A1 change. |
| U-31 | RESOLVED 2026-11-29 (owner): shape only, no thresholds. Was: May alert thresholds (price levels, PCR/OI-% values) sync to the backend `alert_rules`? Default: shape only, no threshold. |
| U-32 | RESOLVED 2026-11-29 (owner): single instruments store. Was: IndexedDB instruments: per-day stores `instruments_{yyyy-mm-dd}` (owner spec) vs single store keyed by tradingDate (recommended, DATA_DESIGN 3.1). |
| U-34 | RESOLVED 2026-11-29 (owner): all 12 proposed endpoints approved (incl. U-27). Was: Approve 12 proposed endpoints (API_CONTRACTS 2: legal/versions, reauth (U-27), cancel-deletion, PATCH /me, consents, unlink Google, preferences GET/PUT/DELETE, alert-rules GET/PUT/DELETE). |
| U-35 | RESOLVED 2026-11-29 (owner): calls left, puts right. Was: Chain table side order: calls left / puts right (NSE convention) assumed - confirm (FRONTEND_DESIGN O-1). |
| ADR-020 | RESOLVED 2026-11-29 (owner): rejected - owner will load-test manually. Was: Approve Gatling as load-test tool (k6 fallback). |
| U-36 | RESOLVED 2026-11-29 (owner): approved - foundation steps 2.0a-c and 4.0a-d added. Was: Approve re-inserted foundation steps 2.0a-c (backend) and 4.0a-d (extension) and their numbering (IMPLEMENTATION_PLAN 1). |
| U-38 | RESOLVED 2026-11-29 (owner): (a) show/copy strike - yes; (b) AI recommendations wanted -> CLAUDE.md A4 changed (ADR-023). Was: Owner (answer 14): "do not run the trade, just suggest the strike price". (a) Order hand-off (UI-11, offsite basket) is dropped - recorded. (b) "Suggest the strike price": if this means recommending a strike to trade, it conflicts with CLAUDE.md A4 and the AI rules; needs owner clarification (show/copy strike vs recommend). |
| U-39 | RESOLVED 2026-11-29 (owner): owner will host on a VPS of their choice (provider later). Was: U-11 hosting: owner answered "ok" - actual host/operator still needed before 14.1. |
| U-37 | RESOLVED 2026-11-29 (owner): `com.theuns.optionchain` confirmed. Was: Java base package name (IMPLEMENTATION_PLAN O-1). |
| D8 | RESOLVED 2026-11-29 (owner): warn (show the answer with a warning banner); guard default changed to warn. Was: (Part F, not provided) AI guard mode for advice-like output: warn or block. Default block. AI_DESIGN 6.2. |
| D13 | RESOLVED 2026-11-29 (owner): F2 (loopback + declarativeNetRequest) pre-approved if the chromiumapp.org login fails at Step 4.2. Was: Kite redirect fallback if chromiumapp.org login fails (Step 4.2): F1 owner-hosted static reflector page (request_token passes owner host - A1 interpretation) or F2 loopback + declarativeNetRequest (no server). KITE_INTEGRATION_DESIGN 1.5. |
| U-33 | RESOLVED 2026-11-29 (owner): HMAC-SHA-256 with server key. Was: Recovery codes: plain SHA-256 (AUTH_DESIGN) or HMAC-SHA-256 with a server key? |

## NOT VERIFIED facts

From docs/EXTERNAL_FACTS.md (all rows checked 2026-11-27; whole table is due
for re-verification after 2026-12-27 under the 30-day rule).

Full list with questions: docs/EXTERNAL_FACTS.md, "Open questions for the owner".
Step 0.2 resolved: Kite login flow, checksum, token expiry, REST rate limits,
WebSocket URL/limits/packet layout, instruments CSV, quote limits (official pages).

| Fact | Status | Needed before |
|---|---|---|
| Kite chromiumapp.org redirect: console accepts format; end-to-end login untested | Partially verified (owner test) | Step 4.2 |
| Data/WebSocket calls from a non-whitelisted IP | NOT VERIFIED (IP field mandatory in console) | Step 4.2 |
| Rate-limit scope (/quote/ltp, /quote/ohlc; per key or user) | NOT VERIFIED | Step 4.4 |
| WebSocket byte order; index packet sizes | Partially verified 2026-11-29 from official client library (big-endian; index 8/28/32) - confirm with real frame | Step 5.3 |
| Historical max range per request | NOT VERIFIED | Historical feature |
| Instruments gzip delivery | NOT VERIFIED - test in build | MKT-01 |
| Offsite basket details | Search snippet only | UI-11 |
| NSE F&O holidays + F&O timings | Verified 2026-11-29 (owner paste of official page): 16 holidays incl. 15-Jan; close 15:40 | MKT-07 |
| Nifty 50 CSV; BSE contract list | NOT VERIFIED / secondary | MKT-02 |
| Gemini price, live terms | NOT VERIFIED / partially (terms archive) | AI phase |
| Gemini CORS from extension origin | Verified 2026-11-29 by live preflight (curl); confirm inside Chrome | AI build step |
| Gemini 429 / 404-model / restricted-key error shapes; RetryInfo | NOT VERIFIED | AI build step |
| SEBI: RA definition, 30-day lag, algo framework read-only | Secondary only - legal review | Before public release |
| Developer Credits (conflict) | NOT VERIFIED | Not used by product |
| Competing product | Refers to PART A, which is missing | Benchmark |
| chrome.storage.local / sync quotas; IndexedDB quota for extension origin | NOT VERIFIED (Step 1.3) | Instruments step |
| Instruments dump size | NOT VERIFIED - measure | MKT-01 |
| Personal-plan error code; api_secret regeneration; loopback redirect; launchWebAuthFlow via intermediate hop; extension fetch CORS | NOT VERIFIED (Step 1.4) | Steps 4.2-4.5 |
| Kite derivative OI unit; quote ohlc.close meaning; analytics conventions | NOT VERIFIED (Step 1.5) | Step 5.x / analytics build |
| Flyway undo is paid-only; MySQL generated column vs FK SET NULL restriction | NOT VERIFIED (memory) | Step 1.5 |

## Test results history

| Date | Step | Group | Command | Result |
|---|---|---|---|---|
| 2026-11-29 | 5.1 | Frontend unit + component | pnpm test | Passed: 505 tests in 26 files (new: instrumentsJob.test.ts 17 - fixtures NFO 12/4 (reasons lotSize/strike/duplicate token/duplicate symbol), NSE 7/3 (field-count/token/exchange-mismatch), BSE 3/1, BFO 4/1, stored shape w/o last_price, quoted names, headers, no row content/token in logs, 7-byte chunks, every chunking = one-shot, raw gzip + Content-Encoding, idempotent rerun, 30k rows streamed with progress, 403 Token/permission/500, header change, unterminated quote, empty/header-only, size caps (Content-Length + streamed), timeout, mid-stream drop, row builder reasons; instrumentsLoader.test.ts 12 - NEEDS_KITE then start on connect (26 rows, 4 tokens, daily alarm 08:30 IST next day, reasons logged), not due same day/due next day, pre-08:30 list refreshed after 08:30, force, 503 retried, hard failure keeps old list + retry alarm + resume fetches only NFO,BFO, restart repair, 403 -> NEEDS_KITE reported once, K-5 old session not reported, stale progress ignored, retention 3 days -> 2, contract; mainThread.test.ts 5 - no page entry imports the parser/job, worker does (control); instruments.test.tsx 4) |
| 2026-11-29 | 5.1 | Main-thread proof (real Chrome, mock-Kite test build) | OCL_KITE_API_BASE_URL=http://127.0.0.1:18765 OCL_OUT_DIR=dist-kite-mock vite build; OCL_E2E_DIST=dist-kite-mock OCL_E2E_KITE_MOCK=1 playwright test e2e/instruments.spec.ts | Passed 4 runs: load ~7.0-7.5 s for 60,014 rows; side panel max timer gap 19-22 ms, longest long task 0 ms; all exchanges offMainThread=true; CONTROL 700 ms busy loop on the offscreen page -> side panel gap 702 ms (first run's control read 0 ms = measurement bug: read queued behind the block; fixed by counting the open gap) |
| 2026-11-29 | 5.1 | Prod build + scan, audit, Playwright (prod), secret scan | build; scan; audit-js; playwright test; gitleaks | Passed: scan OK (19 files, 16 rules), prod manifest has no mock origin; audit OK; 8 passed, 2 skipped (account, instruments need their builds); vault e2e now also scans 6 IndexedDB stores in real Chrome (loader opens the DB) - clean; no leaks |
| 2026-11-29 | 4.6 | Review regression tests BEFORE fixes | vitest reviewFixes.test.ts | 8 failed (8): K-1 x3, K-2 (bucket blocked ~1 h after -1 h clock change), K-4 (two exchanges), K-6 x2, K-7 - i.e. every finding reproduced |
| 2026-11-29 | 4.6 | After fixes | pnpm run format:check && pnpm lint && pnpm typecheck && pnpm test | Passed: 467 tests in 22 files (2 older error-map expectations updated for K-7) |
| 2026-11-29 | 4.6 | Bundle scan + extra greps + negative control | build; scan; grep dist for 15 markers; planted /gtt etc. in a dist copy | Passed: OK (18 files, 16 rules); 0 grep hits; planted copy exit 1 (5 problems), clean exit 0 |
| 2026-11-29 | 4.6 | Playwright, audit, secret scan | playwright test --trace off; audit-js; gitleaks dir | Passed: 8 passed, 1 skipped; audit OK; no leaks |
| 2026-11-29 | 4.5 | Frontend unit + component | pnpm test | Passed: 459 tests in 21 files (new: vaultHardening.test.ts 17 - idle default/choice applies at once/refused value, background auto-lock + Kite LOCKED, use pushes idle + setting survives restart, 12 h cap, restart = locked, 5 free then wait incl. right passphrase and change-passphrase refused during wait, wrong current counts, change success (new salt/IVs/kdf, session continues, old dead), ATOMIC on injected write failure (byte-identical, old works) and on corrupt entry (no write), weak new refused, lock keeps live Kite session, wipe-all locked (all vault keys gone, set-up works again) and connected (one DELETE), SECURITY whole-session scan of storage.local + 6 IndexedDB stores + session + logs, scanner control; vault.test.tsx 13 - hidden w/o vault, unlocked text + Lock now, idle choice, 4 wrong then countdown 0:30 -> 0:20 -> enabled, countdown from status, VAULT_WAIT countdown, unlock ok, m:ss, change validation/success payload/wrong current on field, wipe needs RESET + cancel, wipe when locked) |
| 2026-11-29 | 4.5 | Security scan findings during development | vaultHardening scan | Two hits, both TEST FIXTURE overlaps, not leaks: secret 'kitetest...' shares 'kitetest' with the api key allowed in storage.session; wrong-attempt phrase contained the word 'passphrase' which appears in log text. Fixtures changed (no shared fragments, no dictionary words); scan rules NOT loosened |
| 2026-11-29 | 4.5 | Negative control | planted kite.session in storage.local (access token on disk); vitest scan test; reverted | Planted: scan FAILED naming apiKey + accessToken in storage.local; reverted: 17 passed |
| 2026-11-29 | 4.5 | Playwright (real Chrome, prod build, PBKDF2 600k) | pnpm exec playwright test --trace off | Passed: 8 passed, 1 skipped. New vault.spec: setup -> auto-lock 15 -> change passphrase -> lock -> wrong (VAULT_WRONG_PASSPHRASE), old passphrase dead, new works -> UI Lock now / unlock form -> scan of chrome.storage.local.get(null) + indexedDB.databases() (none exist yet at runtime) clean -> relaunch same profile: exists + locked + idle 15 kept, status bar LOCKED, badge LOCK, auto-lock alarm present, unlock works; zero console errors |
| 2026-11-29 | 4.5 | Lint, typecheck, format, prod build + scan, audit, secret scan | as Step 4.4 | Passed after fixing 3 lint findings + 1 type error in new code; scan OK (18 files, 12 rules); audit OK; no leaks |
| 2026-11-29 | 4.4 | Limits re-verification | curl kite.trade pages; web-fetch agent; official clients from raw.githubusercontent.com | kite.trade: DNS ENOTFOUND (both ways) - NOT re-verified; pykiteconnect/gokiteconnect/kiteconnectjs fetched: no rate limits in them; routes/params/shapes/columns/timeout re-confirmed |
| 2026-11-29 | 4.4 | Frontend unit (Kite REST against a scriptable local MOCK) | pnpm test | Passed: 429 tests in 19 files (new: tokenBucket.test.ts 34 - 1/s queue [0,1000,2000,3000], 3/s spacing >= 1/3 s, burst, KITE_CLIENT_BUSY on full queue, FIFO + abort leaves queue, pre-aborted, refill cap, config provenance, 24 error-map rows + every row reachable; kiteRest.test.ts 37 - headers/strip, no session, 403 Token -> expired not retried + observer, CSV JSON error, 429 retry ok / 3x -> RATE_LIMITED, Retry-After >= 290 ms, 503+502 HTML+200, 504 retried / 500 not, 4xx not retried, POST/DELETE never retried + no token in logs, jitter bounds [39,59,59]/[0,0,0], timeout x3 < 1.5 s, timeout then ok, caller abort in flight / in backoff, dropped connection, malformed JSON, no envelope, renamed field -> field path only, string price -> 'NSE:INFY.last_price', extra fields dropped, bad candle ts, shared quote bucket spacing >= 185 ms, queue full -> 2 BUSY of 5 and only 3 requests, historical bucket independent, batching 500/500/201 + dedupe + open_interest->oi, absent keys, invalid params refused before any request, historical query + candles, instruments CSV/raw gzip/Content-Encoding gzip/changed header, logs redacted, no order paths) |
| 2026-11-29 | 4.4 | Flakiness | vitest kiteRest + tokenBucket x5 | Passed 71/71 on all 5 runs |
| 2026-11-29 | 4.4 | Negative controls | planted (a) retry on every HTTP status incl. POST, (b) no queue cap; then reverted | Planted: 6 failed (token not retried, 500 not retried, 4xx not retried, POST/DELETE, BUSY x2); reverted: 71 passed |
| 2026-11-29 | 4.4 | Lint, typecheck, format, prod build + scan, audit, Playwright, secret scan | as Step 4.3 | Passed after fixing 6 lint findings in new code; scan OK (18 files, 12 rules); audit OK; Playwright 7 passed, 1 skipped; no leaks |
| 2026-11-29 | 4.3 | Frontend unit + component (Kite against a local MOCK server) | pnpm test | Passed: 358 tests in 17 files (new: connectionMachine.test.ts 102 - all 84 (state, event) pairs: 23 legal with exact target, 61 illegal refused, key rules, reachability, 16 reconcile cases; sessionExpiry.test.ts 9 - IST next/same/exact 06:00, month/year end, DST zone, config validation; kiteConnection.test.ts 28 - login/cancel/timeout/orphan token, 403 -> EXPIRED idempotent without retry, daily alarm early/on time/missed, overnight expiry + auto-lock, reconnect, ERROR/recover, network kept, error mapping, disconnect local-first + DELETE + FAILED + NOT_NEEDED + refused when locked, forget wipe / AI key kept / locked refused, reconcile lock/unlock/restart/4.2 session/storage cleared, badge, no token or full user id in logs/status; kiteConnect.test.tsx 21 - connect, unlock, cancel, rejected login, status bar per state, live expiry + one-click reconnect, disconnect ok/failed, forget confirm/cancel/locked, check) |
| 2026-11-29 | 4.3 | Negative control | planted EXPIRED + KITE_RECOVERED -> CONNECTED in the table; vitest connectionMachine.test.ts; reverted | Planted: 2 failed (illegal pair + key rules); reverted: 102 passed |
| 2026-11-29 | 4.3 | Lint, typecheck, format, prod build + bundle scan, audit, secret scan | pnpm run format:check && pnpm lint && pnpm typecheck; build; scan; node scripts/audit-js.mjs; gitleaks dir | Passed: clean (after fixing 3 lint findings in new code); bundle scan OK (18 files, 12 rules); audit OK (1 moderate below gate); no leaks |
| 2026-11-29 | 4.3 | Playwright (real Chrome, prod build) | pnpm exec playwright test --trace off | Passed: 7 passed, 1 skipped (account e2e needs the backend). New kite-status.spec: fresh profile -> status bar NOT_CONFIGURED, badge '' + tooltip set by the worker via chrome.action, no expiry alarm, zero console errors |
| 2026-11-29 | resume | CI results of pushes 1cf0ed2..267116f (backend) and cedde56..867cc57 (frontend) | GitHub Actions | Backend verify: 3.3 (a486803) and 3.4 (d48954f) GREEN; 3.5+ RED: 3 of 88/92 ITs fail (BUG-1, BUG-2). Frontend check/build/audit green; account e2e RED at the security-events list (BUG-1). Dependency-check red on every push (NVD_API_KEY missing). Secret scan green |
| 2026-11-29 | resume | Local checks before Step 4.3 | frontend gate; ./mvnw -B verify -DskipITs | Frontend 203 passed, scan OK; backend 196 passed, BUILD SUCCESS (wrapper's Maven 3.9.11 zip fetched with curl + SHA-256 checked, because wget through the proxy got a 404 inside mvnw) |
| 2026-11-28 | 0.1 | Application tests | - | Not executed (no code exists) |
| 2026-11-28 | 0.3 | Application tests | - | Not executed (no code exists) |
| 2026-11-28 | 0.2 | Application tests | - | Not executed (no code exists) |
| 2026-11-28 | 0.4 | Application tests | - | Not executed (no code exists) |
| 2026-11-28 | 0.5 | Application tests | - | Not executed (no code exists) |
| 2026-11-28 | 1.1 | Application tests | - | Not executed (no code exists) |
| 2026-11-28 | 1.1 | Mermaid render check | node check.js (mermaid 11.17.2 in headless Chromium via Playwright) | Passed after fix: 4/4 diagrams render (first run: 3 parse errors - reserved word OFF, semicolons in messages) |
| 2026-11-29 | 4.2 | Frontend unit + component (Kite against a local MOCK server) | pnpm test | Passed: 203 tests in 14 files (new: kiteLogin.test.ts 15 - checksum vector; success with header/form/profile/stored-fields/no-leak checks; wrong secret -> checksum rejected; user cancels; 6 malformed redirects; status=error; network failure; state mismatch/replay/expiry; locked vault / not set up; mask. kiteConnect.test.tsx 5 - success, unlock first, wrong passphrase, cancel, rejected login). No real Kite call (recording fetch asserts mock URLs only) |
| 2026-11-29 | 4.2 | Lint, typecheck, format, build + scan, Playwright | as Step 4.1 | Passed: clean; scan OK; Playwright 6 passed, 1 skipped |
| 2026-11-29 | 4.1 | Frontend unit + component | pnpm test | Passed: 183 tests in 12 files (new: kiteWizard.test.tsx 9 - one block per step + validation; kiteSetup.test.ts 12 - config/no currency literal, key format, strength meter, worker handler with a real vault: no fetch, no plaintext in storage/logs, no overwrite, weak passphrase) |
| 2026-11-29 | 4.1 | Lint, typecheck, format, prod build + bundle scan, Playwright | pnpm lint/typecheck/format:check; build; scan; playwright | Passed: clean; scan OK; Playwright 6 passed, 1 skipped (account e2e needs the backend) |
| 2026-11-29 | 3.9 | Backend unit + slice | ./mvnw -B verify -DskipITs | Passed: 196 tests, BUILD SUCCESS (new TokenVersionValidatorTest 2, LockoutServiceTest parallel failures, ClientIpResolverTest IPv6 /64; PendingLinks verified in 3 service tests) |
| 2026-11-29 | 3.9 | Frontend unit + component | pnpm test | Passed: 162 tests in 10 files (new securityReview.test.ts 7, account.test.tsx logout-all failure) |
| 2026-11-29 | 3.9 | Security-review ITs (PasswordAndEmailChangeIT +2, AccountDataIT +2) | ./mvnw -B verify | Not executed locally (no Docker); compile OK; run in CI |
| 2026-11-29 | 3.8 | Unit + component (Vitest) | pnpm test | Passed: 154 tests in 9 files (new: apiClient.test.ts 14 - token storage areas, worker restart, bearer header, RACE 5 concurrent 401s share 1 refresh, refresh refused -> clean logout, 5xx keeps tokens, network -> API_UNAVAILABLE, problem+json mapping, no tokens/passwords in logs; account.test.tsx 16 - register validation + a11y, server field errors, consent outdated, login busy/errors, password never logged, forgot, reset deep link, sessions revoke, export reauth, delete, change password, session ended, sign out, sensitive flag) |
| 2026-11-29 | 3.8 | Playwright (existing 6 + account e2e skipped) | pnpm --filter @ocl/extension exec playwright test (prod build) | Passed: 6 passed, 1 skipped (account e2e needs OCL_E2E_BACKEND=1) |
| 2026-11-29 | 3.8 | Account e2e DRY RUN against a local MOCK (scratchpad, not committed) | OCL_E2E_BACKEND=1 OCL_API_BASE_URL=http://localhost:8080 playwright test | Passed 7/7 after fixing an ambiguous heading selector and limiting the console check to extension contexts. NOT the done-criterion: the real backend run is the CI job "account e2e" |
| 2026-11-29 | 3.5 | Unit + web slice | ./mvnw -B verify -DskipITs | Passed: 192 tests, BUILD SUCCESS (new: DeletionServiceTest 5, SecurityEventQueryServiceTest 2, ExportServiceTest 2; AccountControllerTest 5 -> 9; AuthControllerTest 16 -> 18; LoginServiceTest 4 -> 5; ClientIpResolverTest 3 -> 4) |
| 2026-11-29 | 3.5 | AccountDataIT (11: session list + current; A cannot see/revoke B's sessions (404 = unknown id); revoke own other session; events paged newest-first, only own, bad cursor/limit 400; export only own rows + no secrets; export needs recent auth, refresh keeps auth_time, reauth; delete failures; grace period locks A, B untouched, cancel paths; job deletes due account fully, anonymous record, B intact) + FlywayMigrationIT (8 migrations) | ./mvnw -B verify | Not executed locally (B-5: Docker not permitted); compile OK; runs in CI after push |
| 2026-11-29 | 3.4 | Unit + web slice | ./mvnw -B verify -DskipITs | Passed: 175 tests, BUILD SUCCESS (new: PasswordResetServiceTest 5, AccountServiceTest 10, AccountControllerTest 5; AuthControllerTest 13 -> 16; MailTemplatesTest 3 -> 4; A1GuardTest covers the new endpoints) |
| 2026-11-29 | 3.4 | PasswordAndEmailChangeIT (14: forgot same answer + mail only to real account; reset kills all sessions + replay refused; newer link supersedes older; weak password keeps link; expired/unknown/malformed; reset clears lockout + verifies; change password failures; keeps current session, revokes others; change email failures; verify-new-first + old notified + replay refused; taken address = same 202 + owner notice; taken before confirm = 409; expired/unknown/wrong-purpose confirm) | ./mvnw -B verify | Not executed locally (B-5: Docker not permitted); compile OK; runs in CI after push |
| 2026-11-29 | 3.3 | Unit + web slice | ./mvnw -B verify -DskipITs | Passed: 151 tests, BUILD SUCCESS (new: JwtSecurityTest 6, LockoutServiceTest 2, LoginServiceTest 4; AuthControllerTest 10 -> 13; WebLayerTest/A1GuardTest updated for the resource server) |
| 2026-11-29 | 3.3 | LoginSessionIT (8: login + /me, wrong password = unknown email, unverified, locked + event + mail, rotation chain of 3 + reuse kills family + mail, expired access 401, logout one, logout-all) | ./mvnw -B verify | Not executed locally (B-5: Docker not permitted); compile OK; runs in CI after push |
| 2026-11-29 | 3.3 | scripts/generate-jwt-key.sh | run + Nimbus parse/sign/verify of the output (key deleted after) | Passed: P-256 private JWK, 43-char x/y/d, signature verifies with the public part; bad kid refused (exit 2) |
| 2026-11-29 | 3.2 | CI result of push 353f07c / 84dc122 | GitHub Actions | backend verify: BUILD SUCCESS, failsafe 58 ITs, 0 failures, on MySQL 8.4.11; timing "median new=50 ms existing=40 ms ratio=0.80"; dependency-check failed (NVD_API_KEY missing) |
| 2026-11-29 | 3.2 | Unit + web slice | ./mvnw -B verify -DskipITs | Passed: 136 tests, BUILD SUCCESS (new: AuthControllerTest 10, RegistrationServiceTest 7 incl. one-Argon2-per-path proof, EmailVerificationServiceTest 3, PasswordPolicyTest 8, SmallUnitsTest 3, ClientIpResolverTest 3, MailTemplatesTest 3, RateLimiterTest 2; updated WebLayerTest 19, AppPropertiesValidationTest 8) |
| 2026-11-29 | 3.2 | ITs (RegistrationFlowIT 6, RateLimitIT 1, ApplicationIT updated) | ./mvnw -B verify | Not executed locally (B-5); compile OK; two CI breakers found on review and fixed before any run (Mailpit newest-first ordering; ApplicationIT 404 -> 401 after narrowing public paths) |
| 2026-11-29 | 3.1 | CI result of push 7f3b495 / de1eb8c | GitHub Actions | backend verify: BUILD SUCCESS, failsafe "Tests run: 14, Failures: 0, Errors: 0, Skipped: 0" on MySQL 8.4.11 (FlywayMigrationIT 4, ApplicationIT 5, LocalSeedIT 5); frontend check/build/audit green; secret-scan green x2; dependency-check FAILED: "NvdApiException: Invalid API Key, length of 0" (secret missing). Warning seen: Flyway 11.7.2 says MySQL 8.4 is newer than its tested range (8.1) |
| 2026-11-29 | 3.1 | Unit + slice | ./mvnw -B verify -DskipITs | Passed: 95 tests (DomainRulesTest 17 new), BUILD SUCCESS; A1GuardTest scans V3-V7: no A1 columns |
| 2026-11-29 | 3.1 | Mapping vs schema (offline) | Hibernate DDL generation (MySQL 8.4 dialect, no DB) + validator logic read from bytecode | Expected types compatible with V2-V7; found and fixed token_version long->int before any run |
| 2026-11-29 | 3.1 | Repository ITs (36 new) + updated FlywayMigrationIT/LocalSeedIT | ./mvnw -B verify | Not executed locally (B-5: Docker/MySQL not permitted); compile OK; run in CI after push |
| 2026-11-29 | 2.7 | A1 inventory | grep request mappings / @RequestBody / A1 names; manifest + CSP; network calls in extension src | Passed: only /error handler, 0 request bodies, users table only; extension has no fetch/WebSocket code, CSP connect-src only Kite |
| 2026-11-29 | 2.7 | A1 guard | A1GuardTest (+ planted controller with {apiKey, apiSecret}) | Passed; planted controller FAILED the guard naming both fields; removed -> passes |
| 2026-11-29 | 2.7 | Bundle-scan plant | planted.mock.ts imported by popup -> pnpm build && pnpm scan; then removed | Planted: 4 findings, exit 1; removed: OK (17 files), exit 0, no traces in src/dist |
| 2026-11-29 | 2.7 | Review fixes - frontend | format, lint, typecheck, pnpm test, build, scan, test:e2e, audit | Passed: 124 unit tests, scan OK (17 files, 12 rules), e2e 6/6, audit OK. First runs failed (real findings): zod Function() probe hit by new scan rule; offscreen getManifest missing -> round-trip failed; both fixed |
| 2026-11-29 | 2.7 | Negative controls | ESLint storage.sync probe; vault mutex disabled; old offscreen sender check; migration edit/delete | ESLint exit 1 (2 hits); parallel-unlock test fails without mutex; e2e cannot reproduce no-tab side panel (proven by unit test instead); check-migrations fails on edit and delete (exit 1), passes on add |
| 2026-11-29 | 2.7 | Review fixes - backend | ./mvnw -B verify -DskipITs | Passed: 78 tests, BUILD SUCCESS (first run: totp_code suffix not redacted -> fixed both sides) |
| 2026-11-29 | 2.7 | ITs incl. new marker checks | LocalSeedIT, ApplicationIT, FlywayMigrationIT | Not executed (B-5) |
| 2026-11-29 | 2.6 | Frontend CI commands | pnpm install --frozen-lockfile && format:check && lint && typecheck && test && build && scan && node scripts/audit-js.mjs | Passed (exit 0) after fixing Prettier findings in 2 new files (first chained run wrongly continued past the failing format check - re-run with &&) |
| 2026-11-29 | 2.6 | Audit gate negative tests | AUDIT_LEVEL=moderate; valid suppression; expired suppression | First version: fail / pass / fail, BUT `pnpm audit --ignore` persisted the GHSA into pnpm-workspace.yaml (reverted). Rewritten to filter `pnpm audit --json`: default pass (1 moderate below gate), moderate fail (exit 1), suppressed pass (exit 0), expired fail (exit 1); pnpm-workspace.yaml unchanged |
| 2026-11-29 | 2.6 | Backend CI commands | ./mvnw -B verify -DskipITs; ./mvnw -B verify | 61 tests BUILD SUCCESS; full verify: 11 ITs error "Could not find a valid Docker environment" (B-5) |
| 2026-11-29 | 2.6 | OWASP dependency-check | ./mvnw -B -DskipTests dependency-check:check | Blocked: plugin 13.0.0 resolves, config accepted (no unknown parameters); NVD returned 403 and CISA KEV feed 403 via agent proxy ("no rule or network setting allows this host") |
| 2026-11-29 | 2.6 | Secret scan job | gitleaks git --log-opts=HEAD + gitleaks dir (both worktrees) | Passed: no leaks found (frontend, backend) |
| 2026-11-29 | 2.6 | Workflow syntax | python yaml.safe_load of 3 workflows | Passed: parse OK (actionlint not available - real check is the first CI run) |
| 2026-11-29 | 2.5 | Compose file | docker compose -f backend/docker-compose.yml config --quiet | Passed (valid; images mysql:8.4.11, axllent/mailpit:v1.33.1; ports on 127.0.0.1) |
| 2026-11-29 | 2.5 | Make targets without Docker | make help / lint-all / be-test SKIP_ITS=1 / fe-test / e2e (incl. fe-build) / fe-dev (20 s) | Passed: lint-all exit 0; be-test 61 tests BUILD SUCCESS; fe-test 110/110; scan OK + e2e 5/5; Vite dev server ready |
| 2026-11-29 | 2.5 | Make targets needing Docker / DB | make up / migrate / be-run | Blocked (B-5): up -> "failed to connect to the docker API"; migrate and be-run -> "Communications link failure" (fail fast, profile local active) |
| 2026-11-29 | 2.5 | Seed hash | LocalSeedTest (Argon2PasswordEncoder 16/32/1/19456/2) | Passed: hash matches the documented dev password, wrong password rejected |
| 2026-11-29 | 2.5 | V2 + seed on MySQL | LocalSeedIT, FlywayMigrationIT | Not executed (B-5) |
| 2026-11-29 | 2.4 | Start Docker daemon for Testcontainers | dockerd | Blocked: denied by the session's permission classifier (same as Step 1.3) |
| 2026-11-29 | 2.4 | Formatter | ./mvnw spotless:apply | Failed first (28 files, InvocationTargetException); root cause NoSuchMethodError in spotless-lib glue with gjf 1.37.0 (found with a direct harness); Passed after gjf 1.36.0 + jvm.config |
| 2026-11-29 | 2.4 | Unit + web slice | ./mvnw -B verify -DskipITs | Passed: Tests run 55, Failures 0 (AppPropertiesValidationTest 7, WebLayerTest 18, JsonLogRedactionTest 1, LogRedactorTest 29); spotless, enforcer OK; BUILD SUCCESS. First run found a real redaction bug ($1 printed literally - Matcher.quoteReplacement) - fixed |
| 2026-11-29 | 2.4 | Integration (Testcontainers MySQL 8.4.11) | ./mvnw -B verify | Not executed / Blocked: 9 ITs error with "Could not find a valid Docker environment" (ApplicationIT 6, FlywayMigrationIT 3); BUILD FAILURE |
| 2026-11-29 | 2.3 | Resume checks (before work) | pnpm lint; pnpm typecheck; pnpm build; pnpm scan; pnpm test:e2e; backend ./mvnw -B verify | lint/typecheck/build/scan Passed; e2e 4 passed 1 failed (flaky control test, 2 of 4 runs); backend BUILD SUCCESS |
| 2026-11-29 | 2.3 | Unit tests | pnpm test (Vitest 5.1.0) | Passed: 7 files, 110 tests (AppError 6, logger/redaction 17, bus 33, storage 9, IndexedDB 9, vault 28, architecture 8); PBKDF2 600k create in Node 129 ms |
| 2026-11-29 | 2.3 | Lint / typecheck / format | pnpm lint; pnpm typecheck (6 extension tsconfigs incl. core without DOM); pnpm run format:check | Passed (after fixing 13 lint findings and 4 type errors in new code) |
| 2026-11-29 | 2.3 | Negative gate tests | React import + document use in src/core; test-fake import from src | All caught: ESLint (2 rules), tsc core (no DOM lib), architecture test; restricted test import |
| 2026-11-29 | 2.3 | Build + scan + e2e | pnpm build; pnpm scan; pnpm test:e2e x5 and --repeat-each 3 | Passed: scan OK 17 files 11 rules; e2e 5/5 on every run |
| 2026-11-29 | 2.3 | Backend | ./mvnw -B verify (no backend changes) | Passed: BUILD SUCCESS |
| 2026-11-29 | 2.3 | Secret scan | gitleaks dir . (8.30.1) on both worktrees | First run: 3 findings, all fake test values (vault + logger tests) - replaced with low-entropy / runtime-built values; re-run: no leaks (frontend and backend) |
| 2026-11-29 | 2.2 | Lint / typecheck / format | pnpm lint; pnpm typecheck (6 tsc projects); pnpm run format:check | Passed (after fixing 65 lint findings: missing Node types, generated files linted, 5 real test-code issues) |
| 2026-11-29 | 2.2 | Production build + bundle scan | pnpm build; pnpm scan | Passed: 17 files, 11 rules OK |
| 2026-11-29 | 2.2 | Bundle-scan negative tests | scan dist-dev; scan copy of dist with planted OCL_TEST_ONLY marker | Both exit 1 as expected (localhost; mock + TEST_ONLY markers) |
| 2026-11-29 | 2.2 | E2E (prod build) | pnpm test:e2e (Playwright 1.63.0, Chromium 1243) | Passed 5/5; --repeat-each 3: 15/15 |
| 2026-11-29 | 2.2 | E2E (dev build, HMR server) | OCL_E2E_DIST=dist-dev playwright test --grep round-trip (x3) + HMR edit test | Passed after 2 fixes (HMR port; offscreen dev loader + ready handshake); HMR edit reflected in open side panel |
| 2026-11-29 | 2.2 | Content-script flag | OCL_KITE_CONTENT_SCRIPT=1 pnpm build | Manifest gains content_scripts + kite.zerodha.com host; default build has neither |
| 2026-11-29 | 2.1 | Frontend lint | pnpm lint (eslint 10.15.0, --max-warnings 0) | Passed (exit 0) |
| 2026-11-29 | 2.1 | Frontend typecheck | pnpm typecheck (tsc 6.0.3 x3 packages) | Passed (exit 0) after `corepack enable` (first run failed: global pnpm 10.28.0 rejected by engine-strict) |
| 2026-11-29 | 2.1 | Frontend install | pnpm install --frozen-lockfile | Passed |
| 2026-11-29 | 2.1 | Frontend format | pnpm run format:check | Passed (Markdown excluded after Prettier reformatted CLAUDE.md - change reverted) |
| 2026-11-29 | 2.1 | Backend verify | backend/mvnw -B verify | Passed: BUILD SUCCESS (after 2 real failures fixed: maven-site-plugin unpinned; pom.xml format) |
| 2026-11-29 | 2.1 | Negative gate tests | H2 dep; unformatted Java; `any`+console; type error; staged fake GitHub token | All 5 correctly failed (enforcer, spotless, eslint, tsc, gitleaks hook) and were reverted |
| 2026-11-29 | 2.1 | Secret scan | gitleaks git / dir (8.30.1) | frontend + backend histories: no leaks; working trees: no leaks; 2 findings only in unrelated branch claude/ecommerce-modular-monolith-adli2f |
| 2026-11-29 | 1.8 | Application tests | - | Not executed (no code exists) |
| 2026-11-29 | 1.8 | Plan coverage | python: roadmap steps 2.1-14.5 vs IMPLEMENTATION_PLAN rows | Passed: 58/58 present (+7 foundation steps) |
| 2026-11-29 | 1.8 | Test-ID consistency | python: requirement ids vs mapping; types used vs types defined; matrix rows updated | Passed: 77/77 requirements, 204 test IDs, 12 types all defined, 77 matrix rows updated |
| 2026-11-29 | 1.7 | Application tests | - | Not executed (no code exists) |
| 2026-11-29 | 1.7 | OpenAPI validation | python3 openapi-spec-validator 0.7.1 | Passed after fix: first run failed (unquoted commas in 3 flow-mapping descriptions); now valid 3.1.0, 31 paths, 36 operations, all with x-rate-limits |
| 2026-11-29 | 1.7 | Contract cross-checks | python script: requirement map vs REQUIREMENT_ANALYSIS; catalogue vs openapi; slugs; messages | Passed: 77/77 mapped; 36/36 operations match; all referenced slugs in catalogue (1 false positive in prose); all referenced messages defined (2 false positives = storage keys) |
| 2026-11-29 | 1.7 | Theme contrast | python3 -I contrast.py (WCAG 2.x formula) | Passed: worst text/background contrast 5.12:1 (AA 4.5:1) in both themes |
| 2026-11-29 | 1.5 | Application tests | - | Not executed (no code exists) |
| 2026-11-29 | 1.5 | Worked examples | node anacheck.js (independent reference implementation of every formula) | Passed: 28/28 fixtures match the hand-computed values |
| 2026-11-29 | 1.5 | Config JSON + AI schema re-check | python json parse of analytics.v1.json; aicheck.py on updated AI_DESIGN | Passed: config parses; AI context example still validates with new stance enum |
| 2026-11-29 | 1.6 | Application tests | - | Not executed (no code exists) |
| 2026-11-29 | 1.6 | Gemini CORS preflight + error shapes | curl OPTIONS/POST to generativelanguage.googleapis.com with extension Origin and a fake key | Passed: ACAO echoes extension origin; 400 API_KEY_INVALID and 403 PERMISSION_DENIED shapes observed |
| 2026-11-29 | 1.6 | Doc JSON validity | python3 -I aicheck.py (jsonschema 4.23.0, Draft 2020-12) | Passed: 4/4 JSON blocks parse; schema valid; example validates; extra field rejected; example 870 chars (< 6000 budget) |
| 2026-11-29 | 1.6 | Guard patterns | node guard.js | Passed: 17 regexes compile; 10/10 sample cases (incl. 3 false-positive checks) |
| 2026-11-29 | 1.6 | Mermaid render check | node mcheck.js (mermaid 11.12.0) | Passed: 1/1 |
| 2026-11-29 | 1.4 | Application tests | - | Not executed (no code exists) |
| 2026-11-29 | 1.4 | Mermaid render check | node mcheck.js (mermaid 11.12.0, headless Chromium) | Passed: 2/2 diagrams render |
| 2026-11-29 | 1.4 | Kite call coverage | grep of section 5.1 vs REST/WS/login/basket calls named in sections 3-8 | Passed: 11/11 calls have endpoint, limit, errors, handling |
| 2026-11-29 | 1.4 | kite.trade re-read | WebFetch kite.trade/docs/connect/v3/websocket | Blocked: ENOTFOUND (network policy, B-3) |
| 2026-11-29 | 1.3 | MySQL DDL executed on MySQL 8.4 | - | Blocked: starting Docker daemon denied in this session; to run in Step 1.5 Testcontainers |
| 2026-11-29 | 1.3 | DDL syntax parse | python3 -I ddlcheck.py (sqlglot 25.24.0, mysql dialect) | 12/13 parsed; 1 failure = parser limitation (sqlglot rejects even minimal `GENERATED ALWAYS AS (...) STORED`), not a DDL error |
| 2026-11-29 | 1.3 | Static schema checks | same script | Passed: all time columns DATETIME(6), no CURRENT_TIMESTAMP defaults, all FKs reference users, 0 A1-forbidden column names |
| 2026-11-29 | 1.3 | Requirement mapping | grep/comm of REQUIREMENT_ANALYSIS headers vs DATA_DESIGN section 6 | Passed: 77/77 mapped, 0 missing |
| 2026-11-29 | 1.3 | Mermaid render check | node mcheck.js (mermaid 11.12.0, headless Chromium) | Passed: 1/1 diagram renders |
| 2026-11-28 | 1.2 | Application tests | - | Not executed (no code exists) |
| 2026-11-28 | 1.2 | Mermaid render check | node check.js (mermaid 11.17.2, headless Chromium) | Passed: 7/7 diagrams render on first run |
| 2026-11-28 | 1.1 | ADR completeness | python check: Context, Options, Decision, Date present | Passed: ADR-009..018 all complete (2-3 options each) |
| 2026-11-28 | 0.5 | Document completeness | awk/grep: gap rows have 10 cells; every roadmap step has an estimate | Passed: 28/28 gaps complete; 70/70 steps estimated |
| 2026-11-28 | 0.4 | Document completeness | awk check: every T- row has 6 cells and a non-empty mitigation | Passed: 74/74 threats have a mitigation |
| 2026-11-28 | 0.3 | Document completeness | awk field-count check over REQUIREMENT_ANALYSIS.md | Passed: 77/77 requirements have all 12 fields; matrix has 77 rows |
