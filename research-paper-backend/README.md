# Option Chain Learning Tool

Option-chain and market-analysis tool for Zerodha Kite users, for the owner's
personal use (ADR-021). Rules: [CLAUDE.md](CLAUDE.md). Design and progress:
[docs/](docs/) - start with [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md).
User-facing steps: [docs/USER_GUIDE.md](docs/USER_GUIDE.md).

## Layout

The repository is a monorepo split across two branches (owner decision; AS-1):

| Path                   | Branch     | What                                                                             |
| ---------------------- | ---------- | -------------------------------------------------------------------------------- |
| `extension/`           | `frontend` | Chrome MV3 extension (React 18 + Vite + TypeScript)                              |
| `packages/analytics/`  | `frontend` | Pure TypeScript analytics engine                                                 |
| `packages/shared/`     | `frontend` | Shared zod schemas, message types, error codes                                   |
| `backend/`             | `backend`  | Java 21 + Spring Boot 3.5 + MySQL 8.4 (accounts only - A1)                       |
| `docs/`                | both       | Analysis, design, decisions, progress                                            |
| `scripts/`             | both       | Git hooks and tooling scripts (`scan-bundle.mjs`, `audit-js.mjs`: frontend only) |
| `.github/`, `Makefile` | both       | CI workflows (docs/CI.md), task runner (docs/LOCAL_SETUP.md)                     |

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

| Tool                     | Version                                          | Used on  |
| ------------------------ | ------------------------------------------------ | -------- |
| Node.js                  | 22.23.5 (`.nvmrc`)                               | frontend |
| pnpm                     | 12.21.0 (via Corepack, `packageManager` field)   | frontend |
| JDK                      | 21                                               | backend  |
| Maven                    | via `backend/mvnw` (no global install needed)    | backend  |
| MySQL 8.4 + SMTP service | Backend development (provide/connect separately) | backend  |
| Docker                   | Optional: Testcontainers integration tests       | backend  |
| gitleaks                 | 8.30.1 (`scripts/install-gitleaks.sh`)           | both     |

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
./mvnw -DskipITs verify  # fast unit + web-slice suite
./mvnw verify            # full suite, including Docker/Testcontainers *IT tests
```

## How to run

CI (GitHub Actions, no deploy): [docs/CI.md](docs/CI.md).

Full fresh-machine guide (Windows/Mac/Linux, external database configuration, common problems):
[docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md). Short version: `make help`, configure `DB_URL`,
`DB_USERNAME`, and `DB_PASSWORD`, then `make be-run`,
`make fe-dev`.

- Extension: see [extension/README.md](extension/README.md) - `pnpm --filter @ocl/extension build`, then load `extension/dist` unpacked (dev: `pnpm --filter @ocl/extension dev`).
- Backend locally: supply `DB_URL`, `DB_USERNAME`, and `DB_PASSWORD` for a MySQL 8.x database, then run `cd backend && ./mvnw spring-boot:run -Dspring-boot.run.profiles=local`. Flyway applies migrations on startup; no local database or account seed is bundled. Health: `GET /actuator/health`, `/actuator/health/readiness`.
- Tests: see [docs/TEST_STRATEGY.md](docs/TEST_STRATEGY.md). Frontend: `pnpm test:fast` for CI, `pnpm test:full` for nightly/manual, `pnpm test:coverage` for fast coverage, and `pnpm test:coverage:full` for property-inclusive coverage. Playwright: `pnpm --filter @ocl/extension test:e2e:fast` or `test:e2e:full`. Backend: `./mvnw -DskipITs verify` fast or `./mvnw verify` full.

## Build and package commands

| Output | Command |
|---|---|
| Frontend development bundle | `pnpm --filter @ocl/extension dev` |
| Frontend production bundle | `pnpm --filter @ocl/extension build && pnpm --filter @ocl/extension scan` |
| Backend executable JAR | `cd backend && ./mvnw -DskipTests package` |
| Backend test report | `cd backend && ./mvnw verify`; JaCoCo: `backend/target/site/jacoco/` |
| Dependency vulnerability scan | `cd backend && ./mvnw dependency-check:check` |

## Environment variables

Backend variables in `backend/src/main/resources/application.yml`:

| Variable | Required | Purpose |
|---|---|---|
| `DB_URL` / `DB_USERNAME` / `DB_PASSWORD` | production, and external-DB local use | MySQL datasource |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USERNAME` / `SMTP_PASSWORD` | account email flows | SMTP transport |
| `API_BASE_URL` | production | Public backend origin |
| `EXTENSION_ORIGINS` | production | Exact CORS origins |
| `MAIL_FROM` | production | Sender address |
| `JWT_KEYS` / `JWT_ACTIVE_KID` | production | ES256 JWK set and active signing key |
| `TOTP_KEYS` | only when MFA is enabled | AES-GCM key-id/key material |
| `ACCOUNT_DELETION_MODE` | optional | `GRACE_PERIOD` default or `IMMEDIATE` |
| `TERMS_VERSION` / `PRIVACY_VERSION` | production | Consent document versions |
| `TRUSTED_PROXIES` | optional | Trusted reverse-proxy addresses |

Frontend build variables: `OCL_API_BASE_URL`, `OCL_KITE_API_BASE_URL`,
`OCL_TERMS_VERSION`, `OCL_PRIVACY_VERSION`, `OCL_OUT_DIR`, `OCL_OMIT_KEY`,
and `OCL_KITE_CONTENT_SCRIPT`. Kite/Gemini credentials must never be supplied
through environment variables; they stay in the browser vault.

## Secrets

Never commit secrets. Copy `*.env.example` to `.env` locally (git-ignored) and
fill values there. The pre-commit hook runs gitleaks on staged changes.
