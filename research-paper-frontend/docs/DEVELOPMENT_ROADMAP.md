# Development Roadmap

Step 0.5 - 2026-11-28. Status: **APPROVED 2026-11-28** (owner delegated the choice to the agent: "do which is best").

**Origin:** the original step pack (Phases 0-14) was never given to the agent
(Blocker B-1). This roadmap is agent-proposed. It keeps every step number
already referenced elsewhere (0.1-0.5, 4.2 Kite login, 4.4 Kite rate limits,
5.3 WebSocket, "Phase 4" = Kite) and follows the owner's order:
foundation -> auth -> Kite -> data -> analytics -> UI -> AI -> advanced.
If the owner's pack differs, the pack wins and this file is updated.

**Estimates:** S = up to ~2 days, M = ~1 week, L = 2+ weeks (rough, agent).
**Branch:** F = `frontend` (extension + packages), B = `backend`, F+B = both.
**Every step** runs Analyse -> Plan -> Implement -> Test -> Review -> Report (W2),
then U3 audit, then STOP for owner approval (W1).

## Why this order

| Order | Phase(s) | Reason |
|---|---|---|
| 1 | Foundation (1) | Every later step needs the project skeleton, strict TS/Java builds, test harnesses, logging with redaction and CI. Security rules (F6, F7, B5) are cheapest to enforce from day one. |
| 2 | Auth (2-3) | Backend is the owner's strongest area and is independent of Kite; it gives an early, fully testable deliverable. Account is optional (ADR-003), so nothing later is blocked on it, but prefs sync (Phase 9) needs it. |
| 3 | Kite (4) | Nothing market-related works without a Kite session. Highest external risk (redirect acceptance B-4, ADR-001), so it is tackled early to fail fast. |
| 4 | Data (5) | Analytics and UI need real instruments, quotes and ticks. Contains the ADR-005 spike before 5.3. |
| 5 | Analytics (6) | Pure TypeScript, testable with fixtures; can partly run in parallel with Phase 5 because it only needs data shapes. |
| 6 | UI (7-9) | Built on proven data + analytics, so UI work is not blocked by changing contracts. Dev-only screens exist earlier for testing. |
| 7 | AI (10) | Optional feature; depends on analytics outputs and on D6 (and D7 wording). |
| 8 | Advanced (11-12) | Builds on everything above; lowest priority for a first release. |
| 9 | Compliance + release (13-14) | Final legal texts, hardening, ops and store submission need the finished feature set; D7 must be answered before public release. |

---

## Phase 0 - Discovery and analysis (docs only)

| Step | Goal | Branch | Depends on | Risk | Est | Status |
|---|---|---|---|---|---|---|
| 0.1 | Repository discovery, progress tracker, ADR template | F+B | - | Low | S | Partially Completed (roadmap gap - closed by 0.5 if approved) |
| 0.2 | Re-verify and extend external facts | F+B | 0.1 | Medium (network blocked) | S | Completed |
| 0.3 | Requirement analysis and traceability matrix | F+B | 0.1 | Low | M | Completed |
| 0.4 | Security and compliance analysis | F+B | 0.2, 0.3 | Low | M | Completed |
| 0.5 | Gap analysis and roadmap | F+B | 0.1-0.4 | Low | S | This step |

## Phase 1 - Foundation

**Owner's pack overrides (pack wins):** owner's Step 1.1 = "System architecture
and ADRs" (done 2026-11-28, docs/SYSTEM_DESIGN.md + ADR-009..018). The rows
below are the agent's earlier proposal; they will be renumbered to follow the
owner's pack as its steps arrive (U-26).

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 1.1 (owner) | System architecture: component + message-flow diagrams, trust boundaries, ADR-009..018 | F+B | Phase 0 | Low | M |

Agent's earlier proposal (to be renumbered):

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 1.1 | Frontend workspace: npm workspaces (`extension/`, `packages/analytics/`, `packages/shared/`), TypeScript strict, ESLint rules (no `any`, no `dangerouslySetInnerHTML`, no raw `console`), Vitest, exact versions + lockfile (W8) | F | Phase 0 approved | Medium - owner new to this tooling | M |
| 1.2 | MV3 extension skeleton: manifest (minimum permissions), service worker, side panel page, options page, strict CSP, build with Vite, load-unpacked instructions | F | 1.1 | Medium - MV3 build specifics | M |
| 1.3 | Typed message bus (zod-validated, sender checks, timeouts) + redacting logger + storage wrappers (storage.local / storage.session / IndexedDB with migrations) | F | 1.2 | Medium | M |
| 1.4 | Backend skeleton: Spring Boot 3.x on Java 21, Maven wrapper, layered packages, problem+json handler, JSON logging with redaction + request ids, Actuator health only, springdoc | B | Phase 0 approved | Low | M |
| 1.5 | Backend persistence foundation: docker-compose MySQL (pinned version), Flyway baseline, utf8mb4 + collation decisions, Testcontainers base test, `open-in-view=false` | B | 1.4 | Low | S |
| 1.6 | CI for both branches: build, typecheck/lint, unit tests, Testcontainers tests, `npm ci`, dependency audit, secret scanning, actions pinned to SHA | F+B | 1.1, 1.4 | Medium - Docker in CI | M |
| 1.7 | Config strategy: versioned config files for all A5 values (rate limits, timings, holidays, thresholds, model ids) with zod/bean validation and source+date fields | F+B | 1.3, 1.4 | Low | S |

## Phase 2 - Backend auth core

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 2.1 | User + consent schema (Flyway), entities, repositories; email collation; consent records (ACC-17) | B | 1.5 | Low | S |
| 2.2 | Register + email verification (ACC-01, ACC-02); email sending abstraction (provider U-9 pluggable, fake in tests) | B | 2.1 | Medium - U-9 open | M |
| 2.3 | Login with Argon2 + ES256 JWT access tokens (ADR-007) + enumeration-safe responses (ACC-03) | B | 2.2 | Medium - security-critical | M |
| 2.4 | Refresh tokens: hashed, rotation, families, reuse detection; logout (ACC-04, ACC-05) | B | 2.3 | High - concurrency + security | M |
| 2.5 | Rate limiting (Bucket4j) on all auth endpoints + security-event log (ACC-14) + CORS for extension origin | B | 2.3 | Medium | S |

## Phase 3 - Backend account management

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 3.1 | Forgot/reset password, change password (ACC-06, ACC-07, ACC-08) | B | 2.4 | Medium | M |
| 3.2 | Change email, profile (ACC-09, ACC-12) | B | 3.1 | Low | S |
| 3.3 | Active sessions list/revoke (ACC-13) | B | 2.4 | Low | S |
| 3.4 | Data export and account deletion (ACC-15, ACC-16) - retention per U-8 | B | 3.1-3.3 | Medium - U-8 open | M |
| 3.5 | Preferences sync endpoint with allow-listed DTO (ADV-05 backend part) | B | 2.4 | Low | S |
| 3.6 | Optional: TOTP 2FA (ACC-11) and Google sign-in (ACC-10) - only if U-6 says first release | B | 2.4 | Medium | M |

## Phase 4 - Kite connection (extension)

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 4.1 | Encrypted vault: PBKDF2 + AES-GCM, AAD binding, lock/unlock, auto-lock, forget (KITE-02, KITE-07; ADR-001, ADR-002) | F | 1.3 | High - security-critical | M |
| 4.2 | Kite login flow: launchWebAuthFlow, `redirect_params` state check, token exchange with checksum, discard enctoken/public_token (KITE-03, KITE-04). Re-verify login facts first. | F | 4.1, **B-4 owner redirect test** | **High - Kite redirect acceptance NOT VERIFIED** | M |
| 4.3 | Connection status state machine + daily expiry handling via TokenException/403 + disconnect (KITE-05, KITE-06, KITE-08) | F | 4.2 | Medium | M |
| 4.4 | Kite REST client: signing headers, error mapping, zod schemas, client-side rate limiter from config, 429 backoff. Re-verify rate-limit facts first. | F | 4.2 | Medium - rate-limit scope NOT VERIFIED | M |
| 4.5 | Setup wizard (KITE-01) with plain-language Kite app instructions and secret-handling explanation | F | 4.1-4.3 | Low | S |

## Phase 5 - Market data

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 5.1 | Spike for ADR-005: offscreen document (WORKERS reason) + Web Worker + WebSocket lifetime; can workers start from the service worker? Record results. | F | 4.3 | Medium | S |
| 5.2 | Instruments loader (gzip CSV in a Web Worker, IndexedDB keyed by exchange+tradingsymbol) + universe filter (indices + Nifty 50 stocks with options) (MKT-01, MKT-02) | F | 4.4, 5.1 | Medium - gzip delivery NOT VERIFIED; Nifty 50 source | M |
| 5.3 | Kite WebSocket in offscreen document: connect, subscribe/mode, binary decoder (full mode for OI), heartbeat, reconnect (MKT-05). Re-verify WebSocket facts first (byte order). | F | 5.1, 5.2 | High - binary parsing, lifecycle | L |
| 5.4 | Spot quotes + option-chain window around ATM + re-centering with subscription diffing (MKT-03, MKT-04, MKT-06) | F | 5.3 | Medium | M |
| 5.5 | Market status/calendar from config + stale-data detection (MKT-07, MKT-08) | F | 1.7, 5.3 | Medium - F&O timings/holidays NOT VERIFIED | S |

## Phase 6 - Analytics engine (packages/analytics)

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 6.1 | Core metrics: PCR (OI + volume), max pain, OI change with labelled baselines (ANA-01..03) | F | 1.1 (+ data shapes from 5.4) | Low | M |
| 6.2 | OI build-up classification + support/resistance by OI (ANA-04, ANA-05) | F | 6.1 | Low | S |
| 6.3 | Market-stance summary, rule-based, with banned-phrase tests (ANA-06) - wording limited until D7 | F | 6.2 | Medium - D7 | S |
| 6.4 | Intraday OI snapshots in IndexedDB + previous-day OI baseline source (historical `oi=1` vs own snapshot) (ANA-07) | F | 5.4, 6.1 | Medium | M |
| 6.5 | Worker integration: run analytics in Web Workers, throttling, typed results over the bus | F | 5.1, 6.1-6.4 | Medium | S |

## Phase 7 - UI shell and states

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 7.1 | Side panel app shell, routing/tabs, state library per ADR, theme tokens (light/dark) (UI-01, UI-10) | F | 1.2, 4.3 | Medium - owner new to React | M |
| 7.2 | State coverage for every screen: loading/empty/error/expired/disconnected/stale/closed/pre-open/holiday/locked/offline (UI-08) | F | 7.1, 5.5 | Low | M |
| 7.3 | Onboarding with disclaimer acceptance, optional account step (UI-07, LEG-01 draft, ADR-003) | F | 7.1, 4.5 | Low | S |
| 7.4 | Accessibility baseline + automated a11y checks (UI-09) | F | 7.1 | Low | S |

## Phase 8 - Chain and analytics UI

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 8.1 | Selectors (underlying, expiry, window) (UI-02) | F | 5.2, 7.1 | Low | S |
| 8.2 | Option-chain table with per-cell updates + render-count test (UI-03, F5) | F | 5.4, 8.1 | High - performance | L |
| 8.3 | Analytics panel with explanations + glossary (UI-04) | F | 6.5, 7.1 | Low | M |
| 8.4 | Charts (charting library via ADR + W8) (UI-05) | F | 6.4, 8.3 | Medium - dependency choice | M |
| 8.5 | Buy/Sell opens Kite basket via offsite form POST (UI-11, A3) - offsite page to be pasted first | F | 8.2 | Medium - offsite details only from search | S |

## Phase 9 - Settings and account integration

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 9.1 | Settings screens (Kite, display, privacy links) (UI-06) | F | 7.1, 4.5 | Low | S |
| 9.2 | Extension account client: login/register/verify/reset UI, token storage per U-19, refresh handling | F | Phase 2-3, 7.1 | Medium - U-19 open | M |
| 9.3 | Preferences sync client (ADV-05) | F | 3.5, 9.2 | Low | S |
| 9.4 | Account screens: sessions, security log, export, delete (ACC-13..16 UI) | F | 9.2 | Low | M |

## Phase 10 - AI (Gemini)

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 10.1 | Gemini client: own key in vault, free-tier warning, model id from config, CORS test with throwaway key (AI-01). Needs D6. | F | 4.1, 9.1, **D6** | High - D6, CORS NOT VERIFIED | M |
| 10.2 | Guardrails: system instructions, structured context, output post-filter, plain-text rendering, adversarial tests (AI-06) | F | 10.1, **D7 wording** | High - compliance | M |
| 10.3 | Explain chain / explain metric / what changed / Q&A (AI-02..05) | F | 10.2, 6.5 | Medium | M |
| 10.4 | Usage caps + kill switch (AI-07, AI-08; U-12) | F | 10.1 | Low | S |

## Phase 11 - Advanced I

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 11.1 | Greeks + IV solver with reference-value tests (ADV-01) | F | 6.1 | Medium - numerics | M |
| 11.2 | Payoff builder with strategy templates (ADV-02, EXT-09) | F | 11.1, 8.4 | Low | M |

## Phase 12 - Advanced II

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 12.1 | Alerts with notifications (ADV-03) | F | 6.5 | Medium - permission | M |
| 12.2 | Paper-trade journal, local only + local export/import (ADV-04, ADR-006) | F | 7.1 | Low | M |
| 12.3 | Index flow / breadth (ADV-06) - weights source NOT VERIFIED | F | 5.4 | Medium | M |
| 12.4 | News sentiment (ADV-07) - only if U-7 says in scope | F | 10.2 | High - source licensing | M |

## Phase 13 - Compliance deliverables and hardening

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 13.1 | Final disclaimer, privacy policy, terms, Limited Use statement (LEG-01..04) - owner/lawyer approval | F+B | **D7**, U-21..23 | High - legal | M |
| 13.2 | PERMISSIONS_JUSTIFICATION.md + automated manifest check (LEG-05) | F | all F phases | Low | S |
| 13.3 | Security review against SECURITY_ANALYSIS.md: each threat's mitigation verified by a test or review note | F+B | all | Medium | M |
| 13.4 | Re-verification of all EXTERNAL_FACTS rows older than 30 days | F+B | - | Low | S |

## Phase 14 - Operations and release

| Step | Goal | Branch | Depends on | Risk | Est |
|---|---|---|---|---|---|
| 14.1 | Backend deployment (container image, environment config, secrets) - hosting U-11; owner approval | B | 13.3, **U-11** | Medium | M |
| 14.2 | Backups + restore drill (OPS-03) | B | 14.1, U-8 | Medium | S |
| 14.3 | Release pipeline: tagged build in CI, store package, hash recorded; protected release environment (OPS-05) | F | 1.6, 13.x | Medium | S |
| 14.4 | Private beta (unlisted) with owner's own Kite account; collect issues | F+B | 14.1-14.3 | Medium | M |
| 14.5 | Chrome Web Store submission - only with explicit owner approval | F | 14.4, **D7** | High - review outcome | S |

## Critical path

0.5 approval -> 1.1 -> 1.2 -> 1.3 -> 4.1 -> **4.2 (needs B-4 redirect test)** -> 4.3/4.4 -> 5.1 -> 5.2 -> 5.3 -> 5.4 -> 8.2 -> beta.
Backend phases 2-3 can run in parallel with Phase 4-6 (different branch).
Public release additionally needs D7 (and D6 if AI ships).
