# Implementation Plan (Phases 2-14)

Step 1.8 - 2026-11-29. Ordered tasks per roadmap step, dependencies and the
files/modules each step touches. Builds on every Phase 1 design document:
SYSTEM_DESIGN, AUTH_DESIGN, DATA_DESIGN, KITE_INTEGRATION_DESIGN,
ANALYTICS_DESIGN, AI_DESIGN, FRONTEND_DESIGN, API_CONTRACTS, openapi.yaml.
Tests per step: TEST_STRATEGY.md (test IDs `T-<REQ>-<type>`).

Tags: `[TA]`, `[UBD]`, `[PI]`. **Every step** still runs Analyse -> Plan ->
Implement -> Test -> Review -> Report (W2) and stops for approval (W1). Every
new dependency is proposed with exact version, licence and alternatives at
the step that adds it (W8); none is added by this plan.

## 0. Repository layout (target)

```
backend branch                                   frontend branch
backend/                                         package.json (npm workspaces), package-lock.json
  pom.xml, mvnw, .mvn/                           tsconfig.base.json, eslint.config.js, vitest.workspace.ts
  docker-compose.yml (MySQL 8.4.x pinned)        packages/
  src/main/java/<basePkg>/                         shared/src/        (zod schemas, message types, AppError)
    config/      (properties records, CORS,        analytics/src/     (pure metrics, ANALYTICS_DESIGN)
                  security filter chain)           analytics/test/fixtures/
    common/      (problem+json, logging MDC,     extension/
                  redaction, clock, UUIDv7)        manifest.config.ts, vite.config.ts
    auth/        (register, login, tokens,          config/ (kite.v1.json, ai.v1.json, analytics.v1.json,
                  refresh, mfa, google)                     market-calendar.v1.json, ui.v1.json)
    account/     (profile, password, email,       src/
                  sessions, events, export,          background/  (service worker: bus, vault, kite client,
                  deletion, consents)                              backend client, state machine)
    sync/        (preferences, alert rules)          offscreen/   (WebSocket, workers host)
    mail/        (MailSender port + SMTP adapter)    workers/     (tick decoder, instruments parser, analytics)
    ratelimit/   (Bucket4j)                          sidepanel/   (React app: screens, components, stores)
  src/main/resources/                                popup/ options/ handoff/
    application.yml, db/migration/V*.sql             shared/      (bus client, storage module, logger, theme)
    openapi/openapi.yaml, templates/mail/, static/app/ (landing pages)   ai/prompts/v1/
  src/test/java/... (unit, slice), src/it/java/... (Testcontainers, failsafe)  [TA]
  src/gatling/ (load tests, ADR-020)               e2e/ (Playwright tests) + mocks/ (kite-rest, kite-ws, gemini, backend)
                                                   scripts/scan-bundle.mjs
```

`<basePkg>` = `com.theuns.optionchain` (owner confirmed 2026-11-29, U-37).

## 1. Foundation steps not covered by the owner's Phase 1 (approval needed - O-2)

The approved roadmap's Phase 1 contained build-foundation steps (skeletons,
bus, persistence, CI, config). The owner's pack turned Phase 1 into design
steps 1.1-1.8, so those foundations are re-inserted at the start of the phase
that first needs them. **Proposed numbering: 2.0a-c (backend) and 4.0a-d
(extension).**

| Step | Tasks (in order) | Depends on | Files / modules |
|---|---|---|---|
| **2.0a Backend skeleton** | 1 Maven project + wrapper, Java 21, Spring Boot 3.5.x BOM (ADR-010; U-25 open); 2 packages per section 0; 3 `ProblemDetail` global handler + slug catalogue enum (API_CONTRACTS 3); 4 Logback JSON + redaction converter + MDC request id (B5); 5 Actuator health/readiness only; 6 springdoc; 7 injected `Clock` bean (UTC); 8 UUIDv7 generator (ADR-016) | Phase 1 approved | `pom.xml`, `common/**`, `config/**`, `application.yml`, `logback-spring.xml` |
| **2.0b Persistence foundation** | 1 docker-compose MySQL 8.4.x (exact tag); 2 Flyway config (DATA_DESIGN 2.2); 3 `V1__baseline_conventions.sql`; 4 Testcontainers base class (MySQL, reuse off in CI); 5 `MigrationsApplyOnEmptyDatabaseTest` and `SchemaA1GuardTest` (forbidden column names, DATA_DESIGN 1.16); 6 `open-in-view=false`, `ddl-auto=validate`, JDBC UTC settings | 2.0a | `docker-compose.yml`, `db/migration/V1__*.sql`, `src/it/java/.../support/MySqlContainerBase.java` |
| **2.0c Backend CI** | 1 GitHub Actions workflow: `./mvnw verify` (surefire + failsafe), JaCoCo gate, OpenAPI lint of `openapi.yaml`, jar-content scan (no test classes/fakes), OWASP dependency check, secret scan; 2 actions pinned to commit SHA; 3 migration-edit check (DATA_DESIGN 2.4) | 2.0b | `.github/workflows/backend.yml`, `scripts/check-migrations.sh` |
| **4.0a Frontend workspace** | 1 npm workspaces + exact versions + lockfile (W8); 2 TS strict base config; 3 ESLint rules (no `any` without comment, no `dangerouslySetInnerHTML`, no raw `console`, no `chrome.storage.sync`); 4 Vitest workspace | Phase 1 approved | root `package.json`, `tsconfig.base.json`, `eslint.config.js`, `vitest.workspace.ts` |
| **4.0b MV3 skeleton** | 1 Vite + CRXJS build (ADR-011); 2 manifest with minimum permissions (`storage`, `sidePanel`, `identity`, `offscreen`; host `api.kite.trade`, `ws.kite.trade`, backend origin); strict CSP; 3 empty pages: sidepanel, popup, options, offscreen, handoff; 4 service worker entry; 5 load-unpacked guide | 4.0a | `extension/manifest.config.ts`, `extension/src/*/index.html`, `vite.config.ts` |
| **4.0c Bus, logger, storage** | 1 `packages/shared`: envelope, message registry (API_CONTRACTS 5) with zod schemas, AppError codes; 2 bus client/server with sender-context check + timeouts; 3 redacting logger (F7); 4 storage module: `storage.local`/`session` typed keys (DATA_DESIGN 4) + IndexedDB via `idb` with v1 migration (DATA_DESIGN 3); 5 `scan-bundle.mjs` (TEST_STRATEGY 4) | 4.0b | `packages/shared/src/{messages,errors}.ts`, `extension/src/shared/{bus,logger,storage}/**` |
| (note) | **4.0c delivered by the owner's pack Step 2.3 (2026-11-29)** with changed paths: `packages/shared/src/{errors,logger,bus}` and `extension/src/core/{bus,storage,idb,vault}` (ADR-028). The vault crypto/lock core of 4.1 (tasks 1-3) was also delivered there; 4.1 keeps the `vault.*` bus handlers and the unlock benchmark in a real browser. `scan-bundle.mjs` came with Step 2.2. | - | - |
| **4.0d Config + frontend CI** | 1 versioned config files with zod schemas + `source`/`checkedOn` fields (A5); 2 workflow: `npm ci`, typecheck, lint, Vitest, prod build, bundle scan, Playwright smoke; `npm audit`; SHA-pinned actions | 4.0c | `extension/config/*.json`, `packages/shared/src/config/*.ts`, `.github/workflows/frontend.yml` |

## 2. Phase 2 - Backend auth core (backend branch)

| Step | Ordered tasks | Depends on | Files / modules |
|---|---|---|---|
| 2.1 Schema + consents | 1 `V2__create_users_and_consents.sql` (DATA_DESIGN 1.3, 1.4); 2 `EmailNormalizer` (+ tests); 3 entities + repositories (explicit SQL for email lookup, B2); 4 `GET /legal/versions` (if U-34 approves); 5 consent service (append-only) | 2.0b | `auth/domain/User*.java`, `account/consent/**`, `V2__*.sql` |
| 2.2 Register + verify | 1 `V3__create_email_and_reset_tokens.sql`; 2 token generator + SHA-256 hex hasher; 3 password policy (NFKC, deny-list U-28) + Argon2 encoder from config; 4 `POST /auth/register` with equal-work paths; 5 `MailSender` port, async after-commit queue, fake in tests, SMTP adapter (ADR-017; provider U-9); 6 `POST /auth/verify-email`, `resend-verification`; 7 landing page `/app/verify-email` (static, CSP) | 2.1 | `auth/register/**`, `auth/token/**`, `mail/**`, `static/app/verify-email.*`, `V3__*.sql` |
| 2.3 Login + JWT | 1 ES256 key set loading (`JWT_KEYS`), `NimbusJwtEncoder/Decoder` (ADR-015); 2 custom `ver` validator with cache; 3 `POST /auth/login` (dummy hash, progressive lockout state); 4 security filter chain (stateless, CSRF off for `/api/**`, CORS from config) | 2.2 | `auth/login/**`, `auth/jwt/**`, `config/SecurityConfig.java` |
| 2.4 Refresh + logout | 1 `V4__create_refresh_tokens.sql`; 2 rotation with `SELECT ... FOR UPDATE` (explicit SQL); 3 reuse detection -> family revoke + event + mail; 4 idle/absolute expiry, family limit; 5 `/auth/refresh`, `/auth/logout`, `/auth/logout-all` | 2.3 | `auth/refresh/**`, `V4__*.sql` |
| 2.5 Rate limits + events | 1 Bucket4j buckets per API_CONTRACTS 2 (config); 2 trusted-proxy client-IP resolver; 3 `V5__create_security_events.sql` + writer (never blocks the action); 4 429 problem + `Retry-After` | 2.3 | `ratelimit/**`, `account/events/**`, `V5__*.sql` |

## 3. Phase 3 - Backend account management (backend branch)

| Step | Ordered tasks | Depends on | Files / modules |
|---|---|---|---|
| 3.1 Password flows | 1 forgot/reset (tokens, revoke all, `token_version++`); 2 landing page `/app/reset-password`; 3 `PATCH /account/password`; 4 `POST /auth/reauth` (U-27) | 2.4 | `account/password/**`, `static/app/reset-password.*` |
| 3.2 Email + profile | 1 `PATCH /account/email` + notices; 2 `/account/email/confirm` + landing page; 3 `GET/PATCH /me` | 3.1 | `account/email/**`, `account/profile/**` |
| 3.3 Sessions | 1 `GET /account/sessions` (families), `DELETE /{id}` (404 for others'); 2 security events list with keyset cursor | 2.4, 2.5 | `account/sessions/**`, `account/events/**` |
| 3.4 Export + deletion | 1 `V10__create_deletion_requests.sql`; 2 export assembler (no secrets) + recent-auth check; 3 delete IMMEDIATE / GRACE_PERIOD (config, D4/U-8) + scheduler; 4 `/auth/cancel-deletion` (if approved); 5 purge jobs (DATA_DESIGN 5.1); 6 `CascadeDeleteTest` | 3.1-3.3 | `account/export/**`, `account/deletion/**`, `account/retention/**` |
| 3.5 Sync endpoints | 1 `V8__create_user_preferences.sql` (+ JSON_SCHEMA_VALID check if approved); 2 `/account/preferences` GET/PUT/DELETE with version; 3 `V9__create_alert_rules.sql` + `/account/alert-rules` (after U-31); 4 `/account/consents` | 2.4 | `sync/**`, `V8__*.sql`, `V9__*.sql` |
| 3.6 TOTP + Google (**deferred - U-6: later**) | 1 `V6__create_mfa_tables.sql`, AES-GCM secret store (`TOTP_KEYS`); 2 setup/confirm/disable, recovery codes (U-33); 3 MFA challenge in login + `/auth/mfa/verify`; 4 `V7__create_user_identities.sql`, Google ID-token verifier (verify U-29 facts first), `/auth/google`, link/unlink | 2.4 | `auth/mfa/**`, `auth/google/**`, `V6__*.sql`, `V7__*.sql` |

## 4. Phase 4 - Kite connection (frontend branch)

| Step | Ordered tasks | Depends on | Files / modules |
|---|---|---|---|
| 4.1 Vault | 1 crypto module: PBKDF2 (600k floor), AES-GCM, AAD, blob schema (KITE 2.1); 2 unlock/lock/auto-lock, `vault.attempts`; 3 reset/forget; 4 bus handlers `vault.*`; 5 benchmark unlock time | 4.0c | `extension/src/background/vault/**`, `packages/shared/src/messages/vault.ts` |
| 4.2 Login + token exchange | 1 **owner end-to-end redirect test (B-4)**; D13 fallback only if it fails; 2 `kite.login.prepare/complete` (state, parse, checksum, allow-listed response); 3 side-panel `launchWebAuthFlow` caller; 4 verify CORS/host permission for api.kite.trade (O-6) | 4.1, **B-4** | `background/kite/login/**`, `sidepanel/features/kite/ConnectButton.tsx` |
| 4.3 State machine + expiry | 1 `kite.status` machine (KITE 4.1) in `storage.session`; 2 TokenException handler, 06:00 IST proactive expiry; 3 `kite.disconnect` (local first, DELETE once); 4 events `kite.status.changed` | 4.2 | `background/kite/status/**` |
| 4.4 REST client | 1 token buckets from `kite.v1.json`; 2 `AbortController` timeouts; 3 retry with full jitter (GET only); 4 error mapping (KITE 5.4); 5 zod schemas K4-K9; 6 `kite.rest` handler; re-verify rate-limit facts first | 4.2 | `background/kite/rest/**`, `packages/shared/src/kite/schemas.ts` |
| 4.5 Setup wizard | 1 5-step wizard (FRONTEND 3.7) with config-driven plan text; 2 redirect URL + copy; 3 vault creation; 4 test connection | 4.1-4.3 | `sidepanel/features/kite/wizard/**` |

## 5. Phase 5 - Market data (frontend branch)

| Step | Ordered tasks | Depends on | Files / modules |
|---|---|---|---|
| 5.1 ADR-005 spike | 1 offscreen doc (WORKERS) + worker + WebSocket lifetime; 2 can workers start from the SW?; 3 record results in EXTERNAL_FACTS; revise ADR-005 if needed | 4.3 | `extension/src/offscreen/**` (spike branch, then kept or removed) |
| 5.2 Instruments + universe | 1 fetch `/instruments/{exch}` (gzip test, O-2); 2 CSV parse in worker with zod per row, in-scope filter; 3 `instruments` store + `meta.activeDate` swap (U-32); 4 universe derivation (indices + Nifty 50 list from config) | 4.4, 5.1 | `workers/instruments/**`, `offscreen/market/instruments.ts` |
| 5.3 WebSocket | 1 re-verify WS facts (real frame capture, owner-approved); 2 decoder in tick worker (KITE 6.4); 3 subscription manager with hard cap; 4 silence watchdog, reconnect with jitter, resubscribe; 5 handshake-failure diagnosis | 5.1, 5.2 | `offscreen/ws/**`, `workers/ticks/**` |
| 5.4 Spot + chain window | 1 ATM (ANALYTICS 7) + window by index; 2 initial `/quote` snapshot in chunks of 500; 3 re-centring with hysteresis + diff; 4 `chain.open/update/close` + port `chain:<id>` batches | 5.3 | `offscreen/chain/**` |
| 5.5 Market status + stale | 1 `market-calendar.v1.json` (owner-pasted F&O holidays/timings, O-11); 2 status machine (KITE 8); 3 stale thresholds; 4 `market.status*` events | 4.0d, 5.3 | `background/market/**`, `extension/config/market-calendar.v1.json` |

## 6. Phase 6 - Analytics engine (frontend branch, `packages/analytics`)

| Step | Ordered tasks | Depends on | Files / modules |
|---|---|---|---|
| 6.1 PCR, max pain, OI change | 1 input schema (paise, integers); 2 PCR (both scopes); 3 max pain (BigInt, tie rule); 4 OI change with baseline source; 5 fixtures D1/D2/E1-E3 + property tests | 4.0a (+ shapes from 5.4) | `packages/analytics/src/{schema,pcr,maxPain,oiChange}.ts`, `test/fixtures/**` |
| 6.2 Build-up + S/R | 1 build-up (bps integer tests); 2 S/R with tie rules; 3 fixtures a-j, D3 | 6.1 | `src/{buildUp,supportResistance}.ts` |
| 6.3 Stance | 1 votes + integer label tests; 2 config schema; 3 fixtures S1-S5; 4 display string table reviewed for A4 | 6.2 | `src/stance.ts`, `extension/config/analytics.v1.json` |
| 6.4 Snapshots + baseline | 1 snapshot writer (typed arrays) on timer; 2 retention/cleanup job + quota handling; 3 previous-day OI: own close snapshot, else K9 historical (needs O-4) | 5.4, 6.1 | `offscreen/snapshots/**`, `workers/analytics/baseline.ts` |
| 6.5 Worker integration | 1 analytics worker; 2 throttling (once per batch); 3 `analytics.snapshot/history/diff` handlers | 5.1, 6.1-6.4 | `workers/analytics/**`, `offscreen/analytics/**` |

## 7. Phase 7 - UI shell and states (frontend branch)

| Step | Ordered tasks | Depends on | Files / modules |
|---|---|---|---|
| 7.1 Shell + theme | 1 React app, routes/tabs; 2 zustand + TanStack Query (ADR-012); 3 theme tokens (FRONTEND 6) light/dark/system; 4 popup with `sidePanel.open` | 4.0b, 4.3 | `sidepanel/app/**`, `shared/theme/**`, `popup/**` |
| 7.2 State coverage | 1 state resolver with precedence (FRONTEND 4.1); 2 banners/chips; 3 per-screen state components (FRONTEND 4.2) | 7.1, 5.5 | `sidepanel/state/**` |
| 7.3 Onboarding | 1 tour + Welcome; 2 disclaimer acceptance (`onboarding` key); 3 optional account path | 7.1, 4.5 | `sidepanel/features/onboarding/**` |
| 7.4 Accessibility | 1 axe checks in component tests; 2 keyboard map; 3 reduced motion | 7.1 | `sidepanel/a11y/**` |

## 8. Phase 8 - Chain and analytics UI (frontend branch)

| Step | Ordered tasks | Depends on | Files / modules |
|---|---|---|---|
| 8.1 Selectors | 1 underlying search, expiry, window; 2 persist to `prefs` | 5.2, 7.1 | `sidepanel/features/chain/Selectors.tsx` |
| 8.2 Chain table | 1 tick store keyed by token; 2 cell components with selector subscriptions; 3 ATM/ITM/spot line/OI bars/badges/freshness/flash; 4 sticky + virtualisation > 60 rows; 5 grid keyboard nav; 6 render-count test | 5.4, 8.1 | `sidepanel/features/chain/table/**` |
| 8.3 Analytics cards | 1 PCR, max pain, S/R, stance cards with reasons + disclaimer; 2 glossary/static explainers | 6.5, 7.1 | `sidepanel/features/analytics/**` |
| 8.4 Charts | 1 visx charts (ADR-013): OI by strike, OI change, PCR/max pain over day, payout curve; 2 table alternatives | 6.4, 8.3 | `sidepanel/features/charts/**` |
| ~~8.5 Kite order window~~ | **Removed (ADR-022).** | - | - |
| (was 8.5) | 1 paste offsite page first (O-5); 2 `order.handoff.create/get`; 3 `order-handoff.html` form POST on click; 4 post-redirect behaviour test (O-8) | 8.2 | `handoff/**`, `background/handoff/**` |

## 9. Phase 9 - Settings and account integration (frontend branch)

| Step | Ordered tasks | Depends on | Files / modules |
|---|---|---|---|
| 9.1 Settings | 1 options page sections (FRONTEND 3.10); 2 clear-local-data; 3 legal links | 7.1, 4.5 | `options/**` |
| 9.2 Account client | 1 SW backend client (`api.call`, single-flight refresh, ADR-019 storage); 2 Register/Verify/Login/Forgot screens; 3 auth events | Phases 2-3, 7.1 | `background/backend/**`, `sidepanel/features/account/auth/**` |
| 9.3 Prefs sync | 1 push/pull with version + conflict notice; 2 sync toggle (DELETE on off); 3 alert-rule shape sync (U-31) | 3.5, 9.2 | `background/backend/sync.ts` |
| 9.4 Account screens | 1 sessions, events, password/email change; 2 export (reauth flow); 3 delete + local-data prompt; 4 MFA/Google screens if U-6 | 9.2 | `sidepanel/features/account/**` |

## 10. Phase 10 - AI (frontend branch)

| Step | Ordered tasks | Depends on | Files / modules |
|---|---|---|---|
| 10.1 Key + client | 0 **AI_DESIGN revision for ADR-023 (recommend mode) approved**; 1 D6 resolved (free tier allowed); 2 enable flow + free-tier opt-in (AI 3); 3 `vault.setGeminiKey`, `models.get` validation; 4 SSE client in side panel + offscreen fallback; 5 Chrome CORS confirmation (AI O-2) | 4.1, 9.1, **D6** | `sidepanel/features/ai/client/**`, `offscreen/ai/**` |
| 10.2 Guardrails | 1 prompt files v1 + manifest hashes; 2 guard patterns + modes (**D8**); 3 sanitised markdown renderer; 4 adversarial suite | 10.1, **D7/D8** | `extension/src/ai/prompts/v1/**`, `sidepanel/features/ai/guard/**` |
| 10.3 Features | 1 context builder (schema + truncation); 2 explain chain / metric / what changed / Q&A; 3 history store | 10.2, 6.5 | `workers/analytics/aiContext.ts`, `sidepanel/features/ai/**` |
| 10.4 Caps + kill switch | 1 usage meter; 2 cooldown; 3 kill switch layers | 10.1 | `sidepanel/features/ai/usage/**` |

## 11. Phases 11-12 - Advanced (frontend branch)

| Step | Ordered tasks | Depends on | Files / modules |
|---|---|---|---|
| 11.1 Greeks + IV | 1 model ADR (Black-76 vs Black-Scholes); 2 IV solver with bounds; 3 rate input config; 4 reference-value tests | 6.1 | `packages/analytics/src/greeks/**` |
| 11.2 Payoff builder | 1 legs model, payoff at expiry/today; 2 templates (EXT-09); 3 hand-off to basket (<=10 legs) | 11.1, 8.4 | `sidepanel/features/payoff/**` |
| 12.1 Alerts | 1 `notifications` permission + justification; 2 rule evaluator in analytics worker; 3 dedupe window, `alert_log`; 4 paused states | 6.5 | `workers/analytics/alerts.ts`, `sidepanel/features/alerts/**` |
| 12.2 Journal | 1 IndexedDB `journal` CRUD + P&L; 2 export/import file (local only, ADR-006) | 7.1 | `sidepanel/features/journal/**` |
| 12.3 Index flow | 1 weights source (config, NOT VERIFIED); 2 ltp-mode subscriptions within cap; 3 breadth chart | 5.4 | `workers/analytics/breadth.ts`, `sidepanel/features/charts/Breadth.tsx` |
| 12.4 News (only if U-7) | 1 source + licence ADR; 2 fetch + tag | 10.2, **U-7** | (not planned until U-7) |

## 12. Phases 13-14 - Compliance, hardening, release

| Step | Ordered tasks | Depends on | Files / modules |
|---|---|---|---|
| 13.1 Legal texts | 1 disclaimer, privacy (from DATA_DESIGN 5), terms, Limited Use; 2 owner/lawyer approval (**D7**, U-21..23); 3 version bump in config | D7 | `docs/legal/**`, `extension/src/options/legal/**`, backend `legal` config |
| 13.2 Permissions | 1 PERMISSIONS_JUSTIFICATION.md; 2 manifest-vs-document test | all F | `docs/PERMISSIONS_JUSTIFICATION.md`, `scripts/check-permissions.mjs` |
| 13.3 Security review | 1 each SECURITY_ANALYSIS threat -> test id or review note; 2 fix gaps | all | `docs/SECURITY_REVIEW.md` |
| 13.4 Facts re-check | 1 re-verify EXTERNAL_FACTS rows > 30 days | - | `docs/EXTERNAL_FACTS.md` |
| 14.1 Deploy backend | 1 container image; 2 env/secrets; 3 hosting (**U-11**), owner approval | 13.3 | `backend/Dockerfile`, deploy docs |
| 14.2 Backups | 1 encrypted backups; 2 restore drill incl. re-applying deletions | 14.1, U-8 | ops runbook |
| 14.3 Release pipeline | 1 tagged build, store zip, hash; 2 protected environment | 4.0d, 13.x | `.github/workflows/release.yml` |
| 14.4 Private beta | 1 unlisted build with owner's account; 2 issue triage | 14.1-14.3 | - |
| 14.5 Personal install | **Changed by ADR-021 (personal use only):** packaged/unlisted or load-unpacked build for the owner; no public store listing | 14.4 | install guide |

## 13. Critical path and parallel tracks

```
Frontend: 4.0a → 4.0b → 4.0c → 4.1 → 4.2 (B-4) → 4.3/4.4 → 5.1 → 5.2 → 5.3 → 5.4 → 8.2 → beta
                                         6.1-6.3 (parallel, fixtures only) ↗
Backend:  2.0a → 2.0b → 2.0c → 2.1 → 2.2 → 2.3 → 2.4 → 2.5 → 3.x  (parallel with frontend)
Join:     9.2 needs Phases 2-3;  10.x needs D6/D7/D8;  13.1/14.5 need D7
```

## 14. Open items

| ID | Item |
|---|---|
| O-1 | Java base package name |
| O-2 | Approve re-inserted foundation steps 2.0a-c and 4.0a-d (numbering) |
| U-26 | If the owner's pack has its own Phase 2-14 list, this plan is re-mapped to it |
