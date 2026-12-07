# Option Chain Learning Tool

Option-chain and market-analysis tool for Zerodha Kite users, for the owner's
personal use (ADR-021). Rules: [CLAUDE.md](CLAUDE.md). Design and progress:
[docs/](docs/) - start with [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md).
User-facing steps: [docs/USER_GUIDE.md](docs/USER_GUIDE.md).
Legal drafts for professional review: [docs/legal/](docs/legal/).

## Layout

The repository is a monorepo split across two branches (owner decision; AS-1):

| Path                  | Branch     | What                                                       |
| --------------------- | ---------- | ---------------------------------------------------------- |
| `extension/`          | `frontend` | Chrome MV3 extension (React 18 + Vite + TypeScript)        |
| `packages/analytics/` | `frontend` | Pure TypeScript analytics engine                           |
| `packages/shared/`    | `frontend` | Shared zod schemas, message types, error codes             |
| `backend/`            | `backend`  | Java 21 + Spring Boot 3.5 + MySQL 8.4 (accounts only - A1) |
| `docs/`               | both       | Analysis, design, decisions, progress                      |
| `scripts/`            | both       | Git hooks and tooling scripts (`scan-bundle.mjs`, `audit-js.mjs`: frontend only) |
| `.github/`, `Makefile` | both      | CI workflows (docs/CI.md), task runner (docs/LOCAL_SETUP.md) |

## Architecture

- The browser extension owns Kite/Gemini credentials and all market data.
- The Spring Boot backend owns accounts, sessions, consent, preferences, and
  security events only. It must not receive Kite/Gemini secrets or market data.
- Canonical overview: [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md).
- API, auth, data, and configuration details:
  [docs/API_CONTRACTS.md](docs/API_CONTRACTS.md),
  [docs/AUTH_DESIGN.md](docs/AUTH_DESIGN.md),
  [docs/DATA_DESIGN.md](docs/DATA_DESIGN.md).

## Prerequisites

| Tool     | Version                                        | Used on  |
| -------- | ---------------------------------------------- | -------- |
| Node.js  | 22.23.5 (`.nvmrc`)                             | frontend |
| pnpm     | 12.21.0 (via Corepack, `packageManager` field) | frontend |
| JDK      | 21                                             | backend  |
| Maven    | via `backend/mvnw` (no global install needed)  | backend  |
| Docker   | local MySQL + Mailpit, Testcontainers           | backend  |
| gitleaks | 8.30.1 (`scripts/install-gitleaks.sh`)         | both     |

## First-time setup

```bash
scripts/install-gitleaks.sh
scripts/install-hooks.sh
```

### Frontend branch

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test:fast   # fast CI subset (Vitest)
pnpm test:full   # full suite, including property/performance
```

### Backend branch

```bash
cd backend
./mvnw verify            # unit + web-slice tests, then *IT integration tests (needs Docker: Testcontainers MySQL 8.4)
./mvnw verify -DskipITs  # without Docker: integration tests explicitly skipped
```

## How to run

CI (GitHub Actions, no deploy): [docs/CI.md](docs/CI.md).

Full fresh-machine guide (Windows/Mac/Linux, Docker services, seed user, common problems):
[docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md). Short version: `make help`, `make up`, `make be-run`,
`make fe-dev`.

- Extension: see [extension/README.md](extension/README.md) - `pnpm --filter @ocl/extension build`, then load `extension/dist` unpacked (dev: `pnpm --filter @ocl/extension dev`).
- Backend locally: `cd backend && SPRING_PROFILES_ACTIVE=local ./mvnw spring-boot:run` (needs a local MySQL 8.4 at `localhost:3306/optionchain` - docker-compose comes with the persistence step). Health: `GET /actuator/health`, `/actuator/health/readiness`.
- Tests: see [docs/TEST_STRATEGY.md](docs/TEST_STRATEGY.md). Frontend: `pnpm test:fast` for CI, `pnpm test:full` for nightly/manual, `pnpm test:coverage` for fast coverage, and `pnpm test:coverage:full` for the property-inclusive coverage run. Playwright: `pnpm --filter @ocl/extension test:e2e:fast` for smoke or `test:e2e:full` for the complete suite. Backend: `./mvnw -DskipITs verify` for fast, `./mvnw verify` for full Docker/Testcontainers.

## Build and package commands

| Output | Command |
|---|---|
| Frontend development bundle | `pnpm --filter @ocl/extension dev` |
| Frontend production bundle | `pnpm --filter @ocl/extension build && pnpm --filter @ocl/extension scan` |
| Frontend fast tests | `pnpm test:fast` |
| Frontend full tests | `pnpm test:full` |
| Backend executable JAR | `cd backend && ./mvnw -DskipTests package` |
| Backend tests | `cd backend && ./mvnw -DskipITs verify` (fast) or `./mvnw verify` (Testcontainers) |

## Environment variables

Frontend build variables are documented in `extension/.env.example` and
`extension/manifest.config.ts`: `OCL_API_BASE_URL`, `OCL_KITE_API_BASE_URL`,
`OCL_TERMS_VERSION`, `OCL_PRIVACY_VERSION`, `OCL_OUT_DIR`, `OCL_OMIT_KEY`,
and `OCL_KITE_CONTENT_SCRIPT`. Kite/Gemini credentials stay in the browser
vault and must never be put in environment variables.

## Secrets

Never commit secrets. Copy `*.env.example` to `.env` locally (git-ignored) and
fill values there. The pre-commit hook runs gitleaks on staged changes.



##############################################################################
PHASE 9 - ADVANCED FEATURES  (each step needs separate approval)
##############################################################################

STEP 9.1 - Greeks and IV (Black-Scholes, in-house)
----
This is Step 9.1 only. Design section FIRST in ANALYTICS_DESIGN:
model (Black-76 vs BSM for index options - decide + justify), inputs,
risk-free rate SOURCE (configurable; show in UI), dividend/futures
handling, time-to-expiry convention (calendar vs trading days, expiry
cut-off time), IV solver (bisection/Newton hybrid, bounds, max
iterations, failure -> null). Implement in packages/analytics; tests
vs published reference values (cite them) + no-arbitrage sanity
checks. UI: toggleable Greek columns + IV skew chart.
Done when: reference tests pass (paste output). Report and STOP.
----

STEP 9.2 - Strategy payoff builder
----
This is Step 9.2 only.
Build legs from chain rows (straddle, strangle, verticals, iron
condor, custom up to N legs); payoff at expiry + today (via 9.1);
breakevens, max P/L, margin NOT estimated (out of scope - say so);
lot sizes from data; educational labels everywhere. Tests with
hand-verified payoff tables. Done when: pass. Report and STOP.
----

STEP 9.3 - Alerts
----
This is Step 9.3 only.
Rule builder (metric, operator, value, underlying, expiry scope);
evaluated locally on live data; chrome.notifications; per-rule
cooldown; history log. Rules sync to backend (user-owned rows only -
rule A1 check in review). Tests incl. cooldown and offline queue.
Done when: pass. Report and STOP.
----

STEP 9.4 - Paper trading journal
----
This is Step 9.4 only.
Manual paper trades labelled "PAPER" everywhere; P&L from local data;
notes/tags; CSV export; entries stored via backend (journal_entries)
with offline queue + conflict rule per design. NO virtual orders
inside Kite's real order window (differs from the benchmark
deliberately - lower confusion risk; note this in docs). Tests.
Done when: pass. Report and STOP.
----

STEP 9.5 - Index Flow (benchmark parity, optional)
----
This is Step 9.5 only.
Constituent price/breadth view for an index (advances/declines, %
moves heatmap) using quote data within rate limits (budget the calls;
document the refresh interval maths). Order-book "pressure" only if
depth data is verified available within limits; else mark deferred.
Tests. Done when: pass. Report and STOP.
----

STEP 9.6 - Preferences sync
----
This is Step 9.6 only.
Sync non-sensitive preferences + alert rules + journal across devices
via backend; conflict resolution per design (updated_at LWW unless
designed otherwise); NEVER sync vault contents or market data (test
asserts the sync payload schema cannot carry them). Tests.
Done when: pass. Report and STOP.
----

STEP 9.7 - Backtesting (only if D15 = yes)
----
This is Step 9.7 only.
Uses the user's own historical-candle access. Design first: data
limitations stated, no look-ahead bias (walk-forward evaluation),
fees/slippage as config, results labelled "historical simulation, not
a prediction" (A4). Fixed candle fixtures in tests.
Done when: pass. Report and STOP.
----

STEP 9.8 - Optional: subscription/billing (only if D5 = paid)
----
This is Step 9.8 only. DESIGN ONLY first: India-suitable provider,
GST invoicing, webhook signature verification, server-side entitlement
checks, grace periods, refunds. Implement only after I approve the
design. Report and STOP.
----

STEP 9.9 - Advanced features review
----
This is Step 9.9 only. Review all Phase 9 for correctness, A1/A4
compliance, wording, and sync-payload leakage. Fix High.
Report and STOP. Wait for approval before Phase 10.
----

