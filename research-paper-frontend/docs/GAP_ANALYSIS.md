# Gap Analysis

Step 0.5 - 2026-11-28. Compares the target (CLAUDE.md, REQUIREMENT_ANALYSIS.md,
SECURITY_ANALYSIS.md, COMPLIANCE_ANALYSIS.md) with the actual state
(PROJECT_ANALYSIS.md: no application code on either branch).

**Priority:** P0 = blocks everything after it; P1 = needed for a first private
beta; P2 = needed for public release; P3 = later / optional.
**Complexity:** S / M / L (same scale as the roadmap).
**Roadmap** column points to docs/DEVELOPMENT_ROADMAP.md (proposed).

## 1. Code and infrastructure gaps

| ID | Gap | Business impact | Technical impact | Required change | Dependencies | Priority | Complexity | Roadmap |
|---|---|---|---|---|---|---|---|---|
| G-01 | No frontend workspace or build tooling | Nothing can be built or shown | No TS strict, lint, tests, lockfile | Create npm workspaces, TS strict, ESLint, Vitest, Vite | Phase 0 approval | P0 | M | 1.1 |
| G-02 | No MV3 extension skeleton | No product to install | No contexts, manifest, CSP | Manifest, service worker, side panel, options, CSP | G-01 | P0 | M | 1.2 |
| G-03 | No message bus, logger, storage layer | Security rules unenforced | Every feature would invent its own messaging | Typed zod bus, redacting logger, storage wrappers + IndexedDB migrations | G-02 | P0 | M | 1.3 |
| G-04 | No backend skeleton | No accounts | No Spring Boot app, error format, logging | Spring Boot 3.x / Java 21 skeleton, problem+json, JSON logs with redaction | Phase 0 approval | P0 | M | 1.4 |
| G-05 | No database setup | Accounts cannot persist | No MySQL, migrations, test DB | docker-compose MySQL (pinned), Flyway, Testcontainers base | G-04 | P0 | S | 1.5 |
| G-06 | No CI | Regressions and supply-chain risks undetected | No automated tests, scans | CI for both branches, SHA-pinned actions, secret scanning | G-01, G-04 | P1 | M | 1.6 |
| G-07 | No config mechanism for A5 values | Risk of hardcoded market facts (critical bug per A5) | No validated, versioned config | Config files with schema + source/date fields | G-03, G-04 | P0 | S | 1.7 |
| G-08 | Backend auth not built (ACC-01..05, ACC-14, ACC-17) | No sign-in for sync | No users, tokens, rate limits | Phase 2 | G-05 | P1 | L | 2.1-2.5 |
| G-09 | Account management not built (ACC-06..16) | DPDP rights (export/delete) missing | - | Phase 3 | G-08 | P2 | L | 3.1-3.6 |
| G-10 | Kite vault + login not built (KITE-01..08) | Core product unusable | No sessions, no data | Phase 4 | G-03, B-4 | P0 | L | 4.1-4.5 |
| G-11 | Market data pipeline not built (MKT-01..08) | No option chain | No instruments, ticks, calendar | Phase 5 | G-10 | P0 | L | 5.1-5.5 |
| G-12 | Analytics engine not built (ANA-01..07) | No educational value | - | Phase 6 | G-01 (+ data shapes) | P1 | M | 6.1-6.5 |
| G-13 | UI not built (UI-01..11) | Nothing for users to see | - | Phases 7-9 | G-11, G-12 | P1 | L | 7.1-9.4 |
| G-14 | AI not built (AI-01..08) | Optional feature missing | - | Phase 10 | D6, D7, G-13 | P3 | M | 10.1-10.4 |
| G-15 | Advanced features not built (ADV-01..07) | Competitive depth missing | - | Phases 11-12 | G-12, G-13 | P3 | L | 11.1-12.4 |
| G-16 | Ops not built (backups, deploy, release pipeline) | Cannot run the backend or publish | - | Phase 14 | U-11, G-06 | P2 | M | 14.1-14.3 |

## 2. Documentation and legal gaps

| ID | Gap | Business impact | Technical impact | Required change | Dependencies | Priority | Complexity | Roadmap |
|---|---|---|---|---|---|---|---|---|
| G-17 | No final disclaimer, privacy policy, terms, Limited Use statement | Cannot publish on Web Store; legal exposure | Consent versions (ACC-17) need real documents | Draft texts; owner + lawyer approve | D7, U-21..23 | P2 | M | 13.1 |
| G-18 | No PERMISSIONS_JUSTIFICATION.md | Web Store review risk | Permissions unchecked | Create doc + automated manifest check | G-02 | P2 | S | 13.2 |
| G-19 | Original step pack, PART A and PART F not provided | Roadmap is agent-proposed; benchmark comparison missing; D-decision list incomplete | Possible rework if the pack differs | Owner provides pack/PART A/PART F, or approves this roadmap | Owner | P0 | S | 0.5 approval |

## 3. Knowledge gaps (NOT VERIFIED facts)

| ID | Gap | Business impact | Technical impact | Required change | Dependencies | Priority | Complexity | Roadmap |
|---|---|---|---|---|---|---|---|---|
| G-20 | Kite accepts `chromiumapp.org` redirect? (B-4) | If not, the login design must change | Phase 4.2 blocked | Owner tests with a real Kite app | Owner | P0 | S | before 4.2 |
| G-21 | WebSocket byte order, index ltp packet size; rate-limit scope; historical max range; gzip delivery | Wrong data or throttling | Decoder/limiter could be wrong | Check official client library / forum; build-time tests | - | P1 | S | 4.4, 5.2, 5.3 |
| G-22 | NSE F&O holidays + F&O timings (15:40 close?), Nifty 50 CSV, BSE contract list | Wrong market-status states; wrong universe | MKT-02, MKT-07 config | Owner pastes official pages | Owner | P1 | S | 5.2, 5.5 |
| G-23 | Gemini price, current terms wording, CORS from extension | AI may not work from the extension; wrong warning text | AI-01 design | Throwaway-key test in 10.1; owner checks terms | D6 | P3 | S | 10.1 |
| G-24 | Kite Connect terms of use, exchange data policies (U-21, U-22) | Possible breach of broker/exchange terms | Could restrict AI, CSV export | Owner pastes terms; lawyer if unclear | Owner | P2 | S | before beta |

## 4. Decision gaps

| ID | Gap | Business impact | Technical impact | Required change | Dependencies | Priority | Complexity | Roadmap |
|---|---|---|---|---|---|---|---|---|
| G-25 | D7 SEBI wording / RA / 30-day education lag (U-10, U-15) | Regulatory risk; may change how the product is positioned | Affects ANA-06, AI, disclaimers | Legal review; owner decision | Lawyer | P2 (blocks public release) | M | before 13.1 |
| G-26 | D6 Kite-derived data to Gemini | AI feature may be disallowed or limited | AI-01..05 scope | Owner decision after U-21/U-22 | G-24 | P3 | S | before 10.1 |
| G-27 | Smaller open items: U-6 (2FA/Google timing), U-7 (news), U-8 (deletion/retention), U-9 (email provider), U-11 (hosting), U-12 (remote flag), U-19 (refresh-token storage), U-23 (DPDP Rules) | Each blocks one step | - | Owner answers when the step comes up | Owner | P1-P3 | S | per step |
| G-28 | Zerodha confirmation of ADR-001 (secret in client) | If Zerodha objects, login design changes | Phase 4 | Owner asks on kite.trade forum | Owner | P1 | S | before beta |

## 5. Summary

- 28 gaps: 16 code/infrastructure, 3 documentation/legal, 5 knowledge, 4 decision.
- P0 (block progress): G-01..05, G-07, G-10, G-11, G-19, G-20.
- The only P0 items needing the owner: G-19 (approve roadmap or send the pack) and G-20 (Kite redirect test before Step 4.2).
