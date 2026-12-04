# Local Development Setup

Step 2.5 - 2026-11-29. Fresh machine to running extension + backend. Same file on both branches.

## 1. What you install

| Tool | Version | Why |
|---|---|---|
| Git | any recent | Two checkouts (frontend + backend branches) |
| JDK | **21** (LTS; e.g. Eclipse Temurin 21) | Backend (Maven Enforcer refuses any other major version) |
| Node.js | **22.23.5** (`.nvmrc`; engines `>=22.13.0 <23`) | Extension build, tests |
| pnpm | **12.21.0**, via Corepack (comes with Node) | Package manager (ADR-024) |
| Docker | Docker Desktop (Windows/Mac) or Docker Engine + Compose v2 (Linux) | MySQL + Mailpit (`make up`), Testcontainers integration tests |
| make | GNU make | Task runner (`make help`) - optional on Windows, see 1.1 |
| Chrome / Chromium | current | Load the unpacked extension |

Maven is **not** installed separately: `backend/mvnw` downloads the pinned Maven 3.9.11.

### 1.1 Per operating system

Package IDs and names below are the usual ones but were **not re-checked in this session**
(network policy); if one is not found, search your package manager (`winget search temurin`,
`brew search temurin`) - only the versions in the table above matter.

**Windows 10/11.** Recommended: **WSL2 (Ubuntu)** + Docker Desktop with the WSL2 backend, then
follow the Linux steps inside WSL. Native alternative (PowerShell):

```powershell
winget install EclipseAdoptium.Temurin.21.JDK
winget install CoreyButler.NVMforWindows
nvm install 22.23.5
nvm use 22.23.5
corepack enable
winget install Docker.DockerDesktop
winget install Git.Git
```

`make` is not part of Windows: either use Git Bash with `make` (e.g. `choco install make`), or run
the raw commands in section 4 (each `make` target is a one-liner). Set
`git config --global core.autocrlf input` **before cloning** so `mvnw` and shell scripts keep LF
line endings.

**macOS** (Homebrew; Apple Silicon works - the MySQL and Mailpit images are multi-arch):

```bash
brew install --cask temurin@21
brew install nvm git
nvm install 22.23.5
corepack enable
brew install --cask docker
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

Docker Engine + Compose plugin: follow docs.docker.com/engine/install for your distribution,
then add yourself to the `docker` group (`sudo usermod -aG docker $USER`, log out and in).

Check everything:

```bash
java -version
node --version
pnpm --version
docker compose version
make --version
```

Expected: Java 21, Node v22.23.5, pnpm 12.21.0, Compose v2+.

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
| `make up` | Start MySQL 8.4.11 + Mailpit v1.33.1 (`backend/docker-compose.yml`), wait until healthy |
| `make migrate` | Flyway: apply migrations + the local dev seed to the local database |
| `make be-run` | Backend on http://localhost:8080 with profile `local` (Flyway also runs on start) |
| `make be-test` | `./mvnw verify` - unit, web-slice and Testcontainers integration tests (Docker needed); `make be-test SKIP_ITS=1` without Docker |
| `make fe-dev` | Extension dev server with hot reload; load `extension/dist-dev` unpacked once |
| `make fe-build` | Production build into `extension/dist` + bundle scan |
| `make fe-test` | Frontend unit tests (Vitest) |
| `make e2e` | `fe-build`, then Playwright tests that load the built extension (the account e2e is skipped) |
| `make e2e-account` | Account e2e (register -> Mailpit link -> verify -> login -> sessions -> logout) against the running local backend: needs `make up` and `make be-run` first |
| `make lint-all` | Prettier + ESLint + tsc (frontend), Spotless + Enforcer (backend) |
| `make down` | Stop services (data kept); `make down V=1` also deletes the database volume |

First run:

```bash
make up
make be-run
```

Then open http://localhost:8080/actuator/health (expect `"status":"UP"`; the body may also list
`"groups":["liveness","readiness"]`) and the Mailpit inbox
at http://localhost:8025.

### 3.1 Local services and defaults (local-only, not secrets)

| Service | Address | Credentials |
|---|---|---|
| MySQL 8.4.11 | `127.0.0.1:3306`, database `optionchain` | user `optionchain` / `optionchain-local` (root: `optionchain-root-local`) |
| Mailpit SMTP | `127.0.0.1:1025` | none (any accepted) |
| Mailpit web UI | http://localhost:8025 | none |
| Backend | http://localhost:8080 | profile `local` |

Override with environment variables (`DB_USERNAME`, `DB_PASSWORD`, `MYSQL_ROOT_PASSWORD`,
`DB_PORT`, `SMTP_PORT`, `MAILPIT_UI_PORT`) or a git-ignored `backend/.env`. If you change the port
or credentials, also set `DB_URL` / `DB_USERNAME` / `DB_PASSWORD` for `make be-run`, and
`-Dlocal.db.url=...` for `make migrate`.

### 3.2 Local seed user (profile `local` only)

| Field | Value |
|---|---|
| Email | `dev-user@optionchain.test` |
| Password | `local-dev-only-Passw0rd` |
| State | `ACTIVE`, email verified |

Inserted (or reset to this state) after every Flyway migrate by the callback
`backend/src/local-seed/db/afterMigrate__seed_local_dev_user.sql`. It is used only by the `local`
profile and `make migrate`, is **not packaged in the jar**, and `LocalSeedGuard` stops startup if
it is ever configured without `local` or together with `prod`. Login endpoints arrive with the
auth steps; until then the user is visible in the database:

```bash
docker compose -f backend/docker-compose.yml exec mysql mysql -uoptionchain -poptionchain-local optionchain -e "SELECT email, status, email_verified_at FROM users"
```

## 4. Raw commands (Windows without make, or to see what a target does)

Paths: run frontend commands in `rp-frontend`, backend commands in `rp-backend/backend`.

| Target | Command |
|---|---|
| up | `docker compose -f backend/docker-compose.yml up -d --wait` (in `rp-backend`) |
| down | `docker compose -f backend/docker-compose.yml down` |
| migrate | `./mvnw -B flyway:migrate flyway:info` (Windows: `mvnw.cmd ...`) |
| be-run | `./mvnw -B spring-boot:run -Dspring-boot.run.profiles=local` |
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
   With `make up` + `make be-run` you can sign in as the seed user (section 3.2).

With `make fe-dev` running, edits reload automatically; after a `make fe-build`, click the reload
arrow on the extension card. More: `extension/README.md`.

## 6. Common problems

| Symptom | Cause | Fix |
|---|---|---|
| `make up`: "failed to connect to the docker API" / "Cannot connect to the Docker daemon" | Docker not running | Start Docker Desktop / `sudo systemctl start docker`; Linux: user in `docker` group |
| `make up`: "port is already allocated" (3306 / 1025 / 8025) | Another MySQL or mail tool running | Stop it, or `DB_PORT=3307 make up` (then set `DB_URL` for be-run, `-Dlocal.db.url` for migrate) |
| `make up` waits long the first time | MySQL initialises its data directory (~20-60 s) | Wait; `docker compose -f backend/docker-compose.yml logs mysql` |
| `make migrate` / `be-run`: "Table 'local_dev.marker' doesn't exist" | Database volume created before Step 2.7 (no local-dev marker), or the seed is pointed at a non-local database | Local: `make down V=1 && make up` (recreates the volume and the marker). Never create the marker on a shared database |
| `make be-run` / `migrate`: "Communications link failure" | Database not running or wrong port | `make up` first; check section 3.1 values |
| `make be-run`: "Binding to target ... failed" / `apiBaseUrl` / `allowedOrigins` | Required settings missing (fail fast) | Use profile `local` (the make target does), or set `API_BASE_URL`, `EXTENSION_ORIGINS`, `MAIL_FROM` |
| `make be-run`: "local dev seed ... may only be used with the 'local' profile" | Seed location configured with another profile | Remove `local-seed` from `spring.flyway.locations` outside `local` |
| Flyway: "Validate failed: Migration checksum mismatch" | A merged migration file was edited | Never edit merged migrations; add a new `V<n>__...sql`. Local only: `make down V=1 && make up` |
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
