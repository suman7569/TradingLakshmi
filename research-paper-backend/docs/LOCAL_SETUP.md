# Local Development Setup

Step 2.5 - 2026-11-29. Fresh machine to running extension + backend. Same file on both branches.

## 1. What you install

| Tool | Version | Why |
|---|---|---|
| Git | any recent | Two checkouts (frontend + backend branches) |
| JDK | **21** (LTS; e.g. Eclipse Temurin 21) | Backend (Maven Enforcer refuses any other major version) |
| Node.js | **22.23.5** (`.nvmrc`; engines `>=22.13.0 <23`) | Extension build, tests |
| pnpm | **12.21.0**, via Corepack (comes with Node) | Package manager (ADR-024) |
| MySQL | 8.4 recommended; provide a database and credentials | Backend local development; Docker is not used to run the app |
| SMTP server | Any reachable development SMTP server (Mailpit optional) | Email verification and account email flows |
| Docker | Optional: Docker Desktop / Engine | Testcontainers integration tests only |
| make | GNU make | Task runner (`make help`) - optional on Windows, see 1.1 |
| Chrome / Chromium | current | Load the unpacked extension |

Maven is **not** installed separately: `backend/mvnw` downloads the pinned Maven 3.9.11.

### 1.1 Per operating system

Package IDs and names below are the usual ones but were **not re-checked in this session**
(network policy); if one is not found, search your package manager (`winget search temurin`,
`brew search temurin`) - only the versions in the table above matter.

**Windows 10/11.** Recommended: **WSL2 (Ubuntu)**, or use the native PowerShell commands below:

```powershell
winget install EclipseAdoptium.Temurin.21.JDK
winget install CoreyButler.NVMforWindows
nvm install 22.23.5
nvm use 22.23.5
corepack enable
winget install Git.Git
```

`make` is not part of Windows: either use Git Bash with `make` (e.g. `choco install make`), or run
the raw commands in section 4 (each `make` target is a one-liner). Set
`git config --global core.autocrlf input` **before cloning** so `mvnw` and shell scripts keep LF
line endings.

For PowerShell, point `JAVA_HOME` at the installed JDK 21 before running Maven:

```powershell
$env:JAVA_HOME = 'C:\Path\To\jdk-21'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
java -version
```

**macOS** (Homebrew):

```bash
brew install --cask temurin@21
brew install nvm git
nvm install 22.23.5
corepack enable
```

`make` ships with the Xcode command line tools (`xcode-select --install`).

**Linux** (Ubuntu/Debian example):

```bash
sudo apt-get update
sudo apt-get install -y temurin-21-jdk make git || sudo apt-get install -y openjdk-21-jdk make git
```

Install nvm with the command from https://github.com/nvm-sh/nvm (README, "Installing and
Updating"; use the current release tag shown there), open a new shell, then:

```bash
nvm install 22.23.5
corepack enable
```

Check everything:

```bash
java -version
node --version
pnpm --version
make --version
```

Expected: Java 21, Node v22.23.5, pnpm 12.21.0. Docker is needed only for Testcontainers integration tests.

## 2. Get the code (two side-by-side checkouts)

The frontend (`extension/`, `packages/`) and backend (`backend/`) are on different branches of
one repository. The Makefile expects two folders next to each other named `rp-frontend` and
`rp-backend` (or set `FE_DIR` / `BE_DIR`).

```bash
git clone --branch frontend https://github.com/sskumaraloha/research-paper.git rp-frontend
```

```bash
cd rp-frontend
git worktree add ../rp-backend backend
```

Install the secret-scan hook in both, and the frontend packages:

```bash
scripts/install-gitleaks.sh && scripts/install-hooks.sh
```

`install-gitleaks.sh` has a pinned checksum for **Linux x64 only** (WSL2 counts as Linux). On macOS
or native Windows install gitleaks **8.30.1** yourself from its GitHub release page, verify it
against the release's checksums file, put it on `PATH` (the hook also looks there), and run only
`scripts/install-hooks.sh`.

```bash
cd ../rp-backend && scripts/install-gitleaks.sh && scripts/install-hooks.sh && cd ../rp-frontend
```

```bash
pnpm install --frozen-lockfile
```

## 3. Daily commands (`make help`)

Run from either checkout.

| Command | What it does |
|---|---|
| `make migrate` | Flyway against the externally configured database (`DB_URL`, `DB_USERNAME`, `DB_PASSWORD`) |
| `make be-run` | Backend on http://localhost:8080 with profile `local` (requires external MySQL connection settings) |
| `make be-test` | `./mvnw verify` - unit, web-slice and Testcontainers integration tests (Docker needed); `make be-test SKIP_ITS=1` without Docker |
| `make fe-dev` | Extension dev server with hot reload; load `extension/dist-dev` unpacked once |
| `make fe-build` | Production build into `extension/dist` + bundle scan |
| `make fe-test` | Frontend unit tests (Vitest) |
| `make e2e` | `fe-build`, then Playwright tests that load the built extension (the account e2e is skipped) |
| `make e2e-account` | Account e2e (register -> email link -> verify -> login -> sessions -> logout) against the running backend and provided MySQL + SMTP services |
| `make lint-all` | Prettier + ESLint + tsc (frontend), Spotless + Enforcer (backend) |

First run:

```bash
# Set DB_URL, DB_USERNAME and DB_PASSWORD for your MySQL database first.
make be-run
```

The MySQL database must already exist. Flyway applies versioned schema migrations at application
startup; the database user must have permission to create and alter tables in that database. Then open
http://localhost:8080/actuator/health (expect `"status":"UP"`; the body may also list
`"groups":["liveness","readiness"]`).

### 3.1 External service settings

| Setting | Required value |
|---|---|---|
| `DB_URL` | JDBC URL for your MySQL 8.x database, e.g. `jdbc:mysql://localhost:3306/optionchain?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true` |
| `DB_USERNAME` / `DB_PASSWORD` | Credentials for that database; keep them out of source control |
| `SMTP_HOST` / `SMTP_PORT` | Reachable development SMTP service if testing email flows (Mailpit is one option) |
| `API_BASE_URL`, `EXTENSION_ORIGINS`, `MAIL_FROM` | Local profile supplies defaults; override if needed |

PowerShell example (replace the database URL and credentials with values for your own MySQL):

```powershell
$env:DB_URL = 'jdbc:mysql://localhost:3306/optionchain?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true'
$env:DB_USERNAME = '<your-mysql-user>'
$env:DB_PASSWORD = '<your-mysql-password>'
Set-Location E:\rp-backend\backend
.\mvnw.cmd spring-boot:run "-Dspring-boot.run.profiles=local"
```

There is no bundled or automatically seeded local account. Register through the app’s account
flow; email-based verification requires the configured SMTP service.

### 3.2 Environment reference

Copy `backend/.env.example` only for local use. Set backend variables in the process
environment or secret manager for deployments:

| Variable | Default / profile behavior |
|---|---|
| `DB_URL` / `DB_USERNAME` / `DB_PASSWORD` | No safe default; required outside configured local database values |
| `API_BASE_URL` | local profile: `http://localhost:8080`; required in `prod` |
| `EXTENSION_ORIGINS` | local profile: fixed development extension ID; required in `prod` |
| `MAIL_FROM` | local profile: `no-reply@localhost`; required in `prod` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USERNAME` / `SMTP_PASSWORD` | local defaults: `localhost:1025`, no credentials |
| `JWT_KEYS` / `JWT_ACTIVE_KID` | local/test may generate a throw-away key; production requires persistent configured values |
| `TOTP_KEYS` | Required only for enabled MFA; key ids and values must come from the secret store |
| `TERMS_VERSION` / `PRIVACY_VERSION` | local values are used in `application-local.yml`; production requires explicit values |
| `ACCOUNT_DELETION_MODE` | defaults to `GRACE_PERIOD` |
| `TRUSTED_PROXIES` | unset by default; configure only trusted proxy addresses |

## 4. Raw commands (Windows without make, or to see what a target does)

Paths: run frontend commands in `rp-frontend`, backend commands in `rp-backend/backend`.

| Target | Command |
|---|---|
| migrate | Set `DB_URL`, `DB_USERNAME`, `DB_PASSWORD`, then run `./mvnw -B flyway:migrate flyway:info` (Windows: `mvnw.cmd ...`) |
| be-run | Set `DB_URL`, `DB_USERNAME`, `DB_PASSWORD`, then run `./mvnw -B spring-boot:run -Dspring-boot.run.profiles=local` |
| be-test | `./mvnw -B verify` (add `-DskipITs` without Docker) |
| fe-dev | `pnpm --filter @ocl/extension dev` |
| fe-build | `pnpm --filter @ocl/extension build` then `pnpm --filter @ocl/extension scan` |
| fe-test | `pnpm test` |
| e2e | fe-build, then `pnpm --filter @ocl/extension test:e2e` |
| e2e-account | `OCL_API_BASE_URL=http://localhost:8080 pnpm --filter @ocl/extension build`, then `OCL_E2E_BACKEND=1 OCL_API_BASE_URL=http://localhost:8080 pnpm --filter @ocl/extension exec playwright test e2e/account.spec.ts` |
| lint-all | `pnpm run format:check && pnpm lint && pnpm typecheck`, and `./mvnw -B validate spotless:check` |

## 5. Load the unpacked extension

1. `make fe-build` (or `make fe-dev` and use `extension/dist-dev`).
2. Chrome -> `chrome://extensions` -> switch on **Developer mode** (top right).
3. **Load unpacked** -> choose `rp-frontend/extension/dist` (or `dist-dev`).
4. The ID must be **`meifdjhfogjajeieamkoadpeigcaglpp`** (from the public key in
   `extension/config/`). The backend's local CORS allows exactly this origin.
5. Toolbar icon (pin it via the puzzle icon) -> **Open app** -> the side panel shows Welcome
   (Sign in / Create account; "Diagnostics" at the bottom shows "Round-trip: ok").
6. The account screens talk to the backend at `OCL_API_BASE_URL` (build time). `make fe-dev`
   uses `http://localhost:8080`; a production build (`make fe-build`) points at the placeholder
   `https://api.optionchain.invalid` unless you set `OCL_API_BASE_URL=http://localhost:8080`.
   The backend requires a configured MySQL database and has no seeded account; use the registration flow.

With `make fe-dev` running, edits reload automatically; after a `make fe-build`, click the reload
arrow on the extension card. More: `extension/README.md`.

## 6. Common problems

| Symptom | Cause | Fix |
|---|---|---|
| `make be-run`: datasource URL missing / "Failed to determine a suitable driver class" | Required database environment variables are unset | Set `DB_URL`, `DB_USERNAME`, and `DB_PASSWORD` to a reachable MySQL 8.x instance |
| `make be-run` / `migrate`: "Communications link failure" | Database host/port is unreachable or credentials are wrong | Start or connect to your MySQL service; verify the JDBC URL and credentials |
| `make be-run`: "Binding to target ... failed" / `apiBaseUrl` / `allowedOrigins` | Required settings missing (fail fast) | Use profile `local` (the make target does), or set `API_BASE_URL`, `EXTENSION_ORIGINS`, `MAIL_FROM` |
| Flyway: "Validate failed: Migration checksum mismatch" | A merged migration file was edited | Never edit merged migrations; add a new `V<n>__...sql` |
| Maven Enforcer: "Java 21 (LTS) is required" | Other JDK on PATH / `JAVA_HOME` | Point `JAVA_HOME` to JDK 21 |
| `./mvnw: Permission denied` or `/bin/sh^M` | Lost exec bit or CRLF line endings | `chmod +x backend/mvnw`; re-clone with `core.autocrlf input` |
| Spotless check fails | Java not formatted | `cd backend && ./mvnw spotless:apply` |
| `be-test` integration tests: "Could not find a valid Docker environment" | Testcontainers needs Docker | Start Docker, or `make be-test SKIP_ITS=1` (tests are then **not** run) |
| `pnpm install`: "Unsupported engine" / wrong pnpm version | Global pnpm of another version | `corepack enable` (uses the pinned 12.21.0) |
| `make e2e`: "Executable doesn't exist" (Playwright) | Browser for Playwright 1.63.0 missing | `cd extension && pnpm exec playwright install chromium` |
| Extension ID is not `meifdjhfogjajeieamkoadpeigcaglpp` | Built with `OCL_OMIT_KEY=1` or loaded the wrong folder | Rebuild without the flag; load `extension/dist` |
| Side panel shows an error / round-trip fails | Old build still loaded | Reload the extension card; check `chrome://extensions` -> Errors |
| `git commit` blocked: "gitleaks not found" / leaks found | Hook installed but binary missing, or a real secret | `scripts/install-gitleaks.sh`; remove the secret - never bypass the hook |
| `make`: "Frontend/Backend checkout not found" | Folders not named/placed as in section 2 | `make <target> FE_DIR=<path> BE_DIR=<path>/backend/pom.xml` |
