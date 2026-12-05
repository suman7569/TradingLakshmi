# Test Strategy

Step 1.8 - 2026-11-29. How every part of the product is tested, how mocks are
kept out of production, coverage targets, how each test type runs in CI, and
planned test IDs per requirement (section 8; also written into the
traceability matrix, REQUIREMENT_ANALYSIS section 10).

Rules from CLAUDE.md that govern testing: W7 (never claim a test passed
unless run; report Passed / Failed / Not executed / Blocked with real command
and output), B6 (JUnit 5, AssertJ, Mockito, MockMvc, Testcontainers-MySQL,
never H2), F5 (render-count test), real Kite/Gemini calls only with owner
approval.

Tags: `[TA]`, `[UBD]`, `[PI]`. Test tools are proposed here; each is added
with exact version, licence and alternatives at the step that first needs it
(W8). **Nothing is installed by this step.**

## 1. Test types and IDs

Test ID = `T-<REQ>-<TYPE>`, e.g. `T-ACC-03-BA` = abuse tests for login. One ID
names a test **group** (a test class or spec file); the file carries the ID in
its name or a tag, so CI reports can be traced back.

| Type   | Layer                            | Tooling (proposed)                                                                                                                     | Scope                                                                                                     |
| ------ | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **BU** | Backend unit                     | JUnit 5 + AssertJ + Mockito                                                                                                            | Services, policies, token hashing, email normalisation, rate-limit rules - no Spring context              |
| **BW** | Backend web slice                | `@WebMvcTest` + MockMvc + Spring Security test                                                                                         | Controllers: validation, status codes, problem+json, auth rules, CORS headers                             |
| **BI** | Backend repository + integration | Testcontainers **MySQL 8.4.x (same tag as docker-compose)**; `@SpringBootTest` full context; **never H2**                              | SQL, Flyway, FK cascades, `FOR UPDATE` rotation, collation, end-to-end HTTP flows with a fake mail sender |
| **BC** | Contract                         | Response bodies validated against `openapi.yaml` component schemas (OpenAPI 3.1 schemas are JSON Schema 2020-12) + springdoc spec diff | Every endpoint, every documented status                                                                   |
| **BA** | Auth abuse                       | BI-style tests that attack                                                                                                             | Enumeration, brute force, lockout, token reuse, tampered JWT, CSRF/CORS, mass assignment                  |
| **BL** | Load                             | **Gatling** (ADR-020 proposed)                                                                                                         | Auth endpoints under load: latency, no 5xx, rate limits hold                                              |
| **FU** | Extension unit                   | **Vitest** (node + jsdom)                                                                                                              | Pure modules: vault crypto, bus, Kite client, parsers, analytics, guard                                   |
| **FC** | Component                        | Vitest + **Testing Library** (React) + axe-core                                                                                        | Screens and components: states, keyboard, ARIA, render counts                                             |
| **FP** | Property                         | **fast-check** with Vitest                                                                                                             | Invariants in ANALYTICS_DESIGN; parsers; state machines                                                   |
| **FE** | End-to-end                       | **Playwright** loading the built extension + mock servers (section 3)                                                                  | User journeys across contexts                                                                             |
| **RV** | Review / manual                  | Checklist recorded in the step report                                                                                                  | Legal texts, restore drill, manual a11y walkthrough                                                       |
| **CI** | Pipeline check                   | Scripts in CI                                                                                                                          | Bundle scan, manifest-vs-permissions, migration-edit check                                                |

## 2. Backend

### 2.1 Unit (BU)

- Pure Java; `Clock` injected; no Spring context; Mockito only for ports
  (mail, clock, repositories in service tests).
- Examples: `EmailNormalizerTest`, `PasswordPolicyTest` (NFKC length, deny-list,
  contains-email), `RefreshTokenHasherTest` (hex SHA-256, 64 chars),
  `LockoutPolicyTest` (steps 1m/5m/15m/1h), `TotpVerifierTest` (RFC 6238 test
  vectors, replay step).

### 2.2 Web slice (BW)

- `@WebMvcTest(XController)` + `@Import(SecurityConfig)`; every DTO field rule,
  unknown field -> 400, wrong content type -> 415, problem+json shape (`type`
  slug, `correlationId`), auth required/forbidden, CORS preflight for allowed
  and disallowed origins.

### 2.3 Repository + integration (BI) - Testcontainers MySQL

- Step 2.4: integration tests are `*IT.java` under `src/test/java` (failsafe, `verify`), container
  config `support/MySqlTestcontainersConfig` (`@ServiceConnection`, `mysql:8.4.11`). They need a
  Docker daemon; `-DskipITs` skips them explicitly (never silently).
- One MySQL container per test JVM (singleton pattern); Flyway runs all
  migrations; each test cleans its data (truncate in order) `[TA]`.
- Required tests (from DATA_DESIGN 2.4): `MigrationsApplyOnEmptyDatabaseTest`,
  `MigrationUpgradeTest`, `SchemaA1GuardTest`, `CascadeDeleteTest`,
  `EmailUniquenessTest`; plus `RefreshRotationConcurrencyTest` (two threads,
  same token -> exactly one wins, the other triggers reuse handling as
  designed), N+1 checks with Hibernate statistics on list endpoints (B2).
- Full flows over HTTP (`@SpringBootTest(webEnvironment=RANDOM_PORT)`):
  register -> verify (token read from the fake mail outbox) -> login ->
  refresh -> logout.
- **H2 is banned:** a Maven Enforcer rule fails the build if `com.h2database`
  appears in the dependency tree.

### 2.4 Contract (BC)

- Source of truth: `backend/src/main/resources/openapi/openapi.yaml`.
- (a) In BW/BI tests, every response body is validated against the matching
  component schema with a JSON Schema 2020-12 validator (library chosen
  under W8; candidates: networknt json-schema-validator; Atlassian
  swagger-request-validator if its OpenAPI 3.1 support is confirmed - NOT VERIFIED).
- (b) CI generates the springdoc spec from the running app and diffs it
  against the draft (paths, methods, status codes, required fields);
  differences fail the build unless the draft is updated in the same PR.
- (c) The extension's zod schemas for API responses are tested against the
  same example payloads (shared fixture files) - both sides agree.

### 2.5 Auth abuse (BA)

| Attack                                                                                    | Expected                                                                                                        |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Register with existing email (verified / unverified)                                      | Identical 202 body/headers; timing within tolerance of new-email path (statistical test, generous bound `[TA]`) |
| Login unknown email vs wrong password                                                     | Identical 401 body; Argon2 dummy hash executed (spy)                                                            |
| Brute force one email                                                                     | Progressive lockout steps; 429 + `Retry-After`; same for non-existent email                                     |
| Brute force from one IP across emails                                                     | IP bucket 429                                                                                                   |
| JWT `alg=none`, HS256 with public key, wrong `kid`, expired, wrong `iss`/`aud`, old `ver` | 401                                                                                                             |
| Refresh token reuse                                                                       | Family revoked, event written, mail queued, 401 `refresh-token-reused`                                          |
| Session id of another user                                                                | 404                                                                                                             |
| Mass assignment (extra fields like `emailVerified`, `status`, `id`)                       | 400                                                                                                             |
| A1 fields (`apiKey`, `accessToken` in prefs, `price` in alert rule)                       | 400                                                                                                             |
| CORS from a non-allowed origin                                                            | No `Access-Control-Allow-Origin`                                                                                |
| Reset / verify token replay or expiry                                                     | 400 `token-invalid`                                                                                             |
| MFA code replay (same step)                                                               | 401                                                                                                             |
| Oversized bodies                                                                          | 413 / 400                                                                                                       |
| Log redaction                                                                             | Passwords, tokens, codes never appear in captured log output                                                    |

### 2.6 Load (BL) - **manual by the owner** (ADR-020 rejected 2026-11-29)

The owner runs load tests manually; the pass criteria below are the checklist. No load-test tool is added and no CI job runs BL.

- Scenarios: login (valid + invalid mix), refresh rotation, register + verify,
  `/me`. Target environment: docker-compose stack on the CI runner or a staging
  host (U-11).
- Pass criteria `[TA]`: p95 login < 800 ms at 20 req/s (Argon2 cost dominates),
  0 % 5xx, rate limits return 429 (not 5xx) when exceeded, no DB connection
  pool exhaustion.
- Runs nightly / on demand, not on every PR (cost, noise).

## 3. Extension

### 3.1 Unit (FU) - Vitest

- Node environment for pure modules; `jsdom` only where DOM is needed.
- `chrome.*` APIs replaced by a typed in-memory fake (`test/fakes/chrome.ts`)
  covering `storage.local/session`, `runtime` messaging (with sender objects),
  `identity`, `offscreen`, `sidePanel`. The fake is the **only** place
  `chrome` is mocked. (Step 2.3: implemented as `extension/test/fakes/chrome.fake.ts`,
  runtime messaging + storage so far; unit tests run with `pnpm test` at the repo root.)
- WebCrypto: Node's `crypto.webcrypto` (same API) for vault tests; PBKDF2
  iteration count lowered **only** via test config with an explicit
  `TEST_ONLY` marker, plus one test at the real 600,000 to prove the floor.
- Examples: vault round trip / wrong passphrase / tampered blob / IV
  uniqueness; checksum vector; token-response allow-list; error mapping table
  KITE 5.4 row by row; token bucket timing (fake timers); WS decoder against
  golden frames; AI guard fixtures; prompt manifest hashes.

### 3.2 Component (FC) - Testing Library

- Render screens with a fake bus; assert every state in FRONTEND 4.2 per screen.
- **Render-count test (F5):** React Profiler around the chain table; 100 tick
  batches touching 5 tokens -> table/row renders stay 1, only touched cells
  re-render.
- axe-core on every screen in light and dark themes; keyboard-only flows
  (tab order, grid arrows, dialogs return focus).

### 3.3 Property (FP) - fast-check

- Every "Invariants" paragraph of ANALYTICS_DESIGN (PCR >= 0 or null; max pain
  in strike set; ATM monotone; stance sign symmetry; build-up sign mapping;
  S/R ordering) with arbitrary chains (strikes ascending, OI integers incl.
  0/null).
- Also: WS decoder never throws on random bytes (returns error result); state
  machines (KITE 4.1) never reach an undefined state; truncation keeps AI
  context within budget.
- CI uses a **fixed seed** per run (logged) so failures reproduce; nightly job
  runs with random seeds and more cases.

### 3.4 End-to-end (FE) - Playwright with the real extension

- Build the extension in **e2e mode** (`vite build --mode e2e`): identical code,
  but config files point to local mock servers (section 3.5). Load with
  `chromium.launchPersistentContext(userDataDir, { args: ['--disable-extensions-except=<dist>', '--load-extension=<dist>'] })`.
  Whether extensions load in headless mode in the pinned Playwright/Chromium is
  NOT VERIFIED - CI runs headed under `xvfb-run` if needed.
- Journeys: onboarding + disclaimer; Kite wizard -> connect -> chain live ->
  expiry at 06:00 (time advanced via mock) -> reconnect; vault lock/unlock;
  market closed/holiday banners; Buy -> hand-off page form POST captured by the
  mock (and **no** order endpoint ever hit); AI enable -> explain (streaming) ->
  cancel; account register -> verify -> login -> sessions -> delete.
- Login through `launchWebAuthFlow`: the mock login page redirects to
  `https://<ext-id>.chromiumapp.org/?request_token=...`. Whether Chrome
  intercepts that redirect from a local page in automation is NOT VERIFIED;
  fallback: the journey starts from `kite.login.complete` with a crafted final
  URL, and the real Kite login stays a manual owner test (B-4).

### 3.5 Mock servers (e2e and integration) - `extension/e2e/mocks/`

| Mock                           | Serves                                                                                                                                                                            | Behaviour switches (per test via control endpoint `POST /__control`)                                                                                                                                                                                                                                     |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **mock-kite-rest** (Node http) | `/session/token`, `DELETE /session/token`, `/user/profile`, `/instruments/:exch` (fixture CSV, gzip on/off), `/quote`, `/quote/ltp`, `/quote/ohlc`, `/instruments/historical/...` | `{error: 'TokenException' \| 'InputException' \| 429 \| 502 \| 503 \| 504}`, latency, expire-token-now, wrong checksum, Personal-plan permission error; records every request (assert headers `X-Kite-Version: 3`, `Authorization: token ...`; assert **no** `/orders` path ever requested)              |
| **mock-kite-ws** (Node `ws`)   | `wss` URL with `api_key`/`access_token` check                                                                                                                                     | Emits the **real binary format**: big-endian, `u16` packet count, `u16` length + packet; ltp 8 / index quote 28 / index full 32 / quote 44 / full 184 bytes (KITE_INTEGRATION_DESIGN 6.4); 1-byte heartbeats; text `error`/`message` frames; scripted sequences (silence, drop, handshake reject, burst) |
| **mock-gemini** (Node http)    | `GET /v1beta/models/{m}`, `POST ...:generateContent`, `POST ...:streamGenerateContent?alt=sse`                                                                                    | SSE streams split mid-word and mid-pattern; `finishReason` STOP / MAX_TOKENS / SAFETY; `promptFeedback.blockReason`; errors 400 `API_KEY_INVALID` (exact shape observed 2026-11-29), 403, 404 model, 429, 500/503/504; slow stream (timeouts, cancel); CORS headers like the real service                |
| **mock-kite-login**            | `/connect/login` page                                                                                                                                                             | Redirects to the chromiumapp.org URL with `request_token`, `status`, `state` (or `status=cancelled`)                                                                                                                                                                                                     |
| **mock-basket**                | `POST /connect/basket`                                                                                                                                                            | Captures `api_key` + `data`, returns a simple page; test asserts payload (<= 10 orders, LIMIT, lot multiples)                                                                                                                                                                                            |
| backend                        | Real backend in docker-compose (MySQL + app) for account journeys; or a MockServer-style stub for UI-only tests                                                                   | -                                                                                                                                                                                                                                                                                                        |

**Binary encoder independence:** the WS mock builds frames with its own small
encoder written from the documented layout, **not** by reusing the
extension's decoder. Golden frames (hex files) are hand-assembled once from
the layout and checked by both the decoder tests (FU) and the mock's own
tests, so a symmetric mistake in encoder and decoder cannot pass silently.
A real captured frame (owner-approved, Step 5.3) is added as a golden file.

## 4. Mocks: labelling and exclusion from production

| Rule                                                                    | How                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Location                                                                | Mocks, fakes and fixtures live only in `**/test/**`, `**/e2e/**`, `**/__fixtures__/**`; file names `*.mock.ts` / `*.fake.ts`; backend fakes only in `src/test` / `src/it`                                                                                                                                                                     |
| Label                                                                   | Every mock/fake module exports `export const __TEST_ONLY__ = 'OCL_TEST_ONLY_7f3c'` and logs a startup banner "MOCK SERVER - NOT PRODUCTION"                                                                                                                                                                                                   |
| Import boundary                                                         | ESLint `no-restricted-imports`: production source (`extension/src/**`, `packages/*/src/**`) may not import from test/e2e/fixture paths                                                                                                                                                                                                        |
| Build                                                                   | Production build (`vite build`, mode `production`) uses production config only; e2e config files are not included in the production bundle                                                                                                                                                                                                    |
| **Bundle-scan script** `scripts/scan-bundle.mjs` (CI, after prod build) | Fails if `dist/` contains: the marker `OCL_TEST_ONLY_7f3c`; hosts `localhost`, `127.0.0.1` (except the D13 F2 loopback rule if approved), `mock-`; strings `TEST_ONLY`, `__control`; test key patterns; source maps with `test/` paths; any `/orders` Kite path (A3); `chrome.storage.sync` (DATA_DESIGN 4.3); `eval(` / `new Function(` (F6) |
| Config guard                                                            | Production zod schema for configs only allows `https://api.kite.trade`, `wss://ws.kite.trade`, `https://kite.zerodha.com`, `https://generativelanguage.googleapis.com`, and the configured backend origin                                                                                                                                     |
| Backend jar scan                                                        | CI lists the boot jar (`jar tf`) and fails on classes matching `*Fake*`, `*Mock*`, `*Test*`, or on `application-test.yml`                                                                                                                                                                                                                     |

## 5. Coverage targets (gates in CI) `[TA]`

| Package / module                                                   | Lines | Branches |
| ------------------------------------------------------------------ | ----- | -------- |
| `packages/analytics`                                               | 95 %  | 90 %     |
| `packages/shared` (schemas, bus types, errors)                     | 90 %  | 85 %     |
| `extension/src/background/vault`, `kite`, `backend` client, bus    | 90 %  | 85 %     |
| `extension/src/workers` (decoder, parsers)                         | 90 %  | 85 %     |
| `extension/src/sidepanel` UI                                       | 70 %  | 60 %     |
| Backend `auth`, `account`, `ratelimit`, `common/security` (JaCoCo) | 90 %  | 85 %     |
| Backend overall                                                    | 80 %  | 70 %     |

Coverage is a floor, not a goal; security-critical paths additionally need
the named BA/FU tests above. `[PI]` Mutation testing (PIT for backend auth,
Stryker for analytics) as a nightly job.

Run frontend coverage with `pnpm test:coverage`; the strict wall-clock market
review is run separately with `pnpm test:performance`, because coverage
collection and host contention make its 50 ms timing assertion unstable.
Backend `./mvnw verify` writes the
JaCoCo HTML/XML report under `target/site/jacoco`; integration coverage needs
the Testcontainers Docker environment described above.

## 6. How each test type runs in CI (GitHub Actions, OPS-04 `[TA]`)

| Workflow / job             | Trigger                            | Steps                                                                                                                                                                               | Types             |
| -------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `backend.yml` / build-test | Every push/PR on `backend`         | Fast: `./mvnw -B -DskipITs verify` (surefire BU/BW); nightly/manual: `./mvnw -B verify` (adds failsafe BI/BA/BC with Docker/Testcontainers); JaCoCo; Enforcer; migration-edit check | BU BW BI BA BC CI |
| `backend.yml` / security   | Every PR                           | OWASP dependency check, secret scan                                                                                                                                                 | CI                |
| `backend-load.yml`         | Nightly + manual                   | docker-compose up; Gatling scenarios; publish report                                                                                                                                | BL                |
| `frontend.yml` / check     | Every push/PR on `frontend`        | `pnpm install --frozen-lockfile`; Prettier; ESLint; `pnpm typecheck`; `pnpm test:fast` (FU/FC; property/performance excluded)                                                       | FU FC             |
| `frontend.yml` / build     | Every PR                           | `vite build` (prod); `scan-bundle.mjs`; manifest-vs-permissions check; `npm audit`                                                                                                  | CI                |
| `frontend.yml` / e2e       | Every push/PR                      | Fast smoke only: Playwright tests tagged `@fast`                                                                                                                                    | FE                |
| `frontend.yml` / e2e       | Nightly schedule + manual dispatch | Full Playwright suite, plus mock-Kite instruments test; full Vitest suite via `pnpm test:full`                                                                                      | FE FU FC FP       |
| All workflows              | -                                  | Actions pinned to commit SHA; no secrets needed (no real Kite/Gemini calls in CI)                                                                                                   | -                 |

### Step 12.2 - regression suite split

| Suite        | Vitest selection                                                                                | Backend selection                                  | Playwright selection                  | Trigger                          |
| ------------ | ----------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------- | -------------------------------- |
| Fast CI      | `pnpm test:fast`: FU/FC except property/performance files                                       | `./mvnw -B -DskipITs verify`                       | Test titles containing `@fast`        | Every push/PR                    |
| Full/nightly | `pnpm test:full`: includes property and timing tests                                            | `./mvnw -B verify`: adds Testcontainers `*IT.java` | `test:e2e:full`: all Playwright tests | Daily schedule + manual dispatch |
| Coverage     | `pnpm test:coverage`: fast files; `pnpm test:coverage:full`: property included, timing excluded | `./mvnw verify` with Docker                        | -                                     | Fast PR or manual/nightly        |

The property/performance files carry explicit full/nightly comments. Playwright smoke titles contain `@fast @full`; expensive/stateful cases contain `@full`. Untested requirement rows are not promoted to covered by tagging.

Real Kite or Gemini calls are **never** part of CI; they are manual owner-
approved checks recorded in EXTERNAL_FACTS (CLAUDE.md "Never do without
approval").

## 7. ADR-020 (proposed) - load-test tool

Recorded in DECISIONS.md as **Proposed**; owner approval needed.

| Option                                     | Pros                                                                                                       | Cons                                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Gatling** (Java/Scala DSL, Maven plugin) | Same language/build as the backend (owner's strength); scenarios in code reviewed like tests; HTML reports | JVM start-up; the community vs enterprise feature split must be checked     |
| k6 (JavaScript, Go binary)                 | Very light; good CI story                                                                                  | Another language for backend tests; licence AGPL-3.0 to be checked under W8 |
| Apache JMeter                              | Mature, GUI                                                                                                | XML test plans, harder to review in PRs                                     |

Proposal: **Gatling**, version and licence confirmed under W8 at Step 2.5
(first load test).

## 8. Planned test IDs per requirement

Generated from one mapping (also written into REQUIREMENT_ANALYSIS section 10).
`—` = no automated test by decision (scope open / deferred).

<!-- TEST-ID-TABLE:START -->

| Req     | Planned test IDs                                                                                       | Focus                                                           |
| ------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| ACC-01  | T-ACC-01-BU, T-ACC-01-BW, T-ACC-01-BI, T-ACC-01-BC, T-ACC-01-BA, T-ACC-01-BL, T-ACC-01-FC, T-ACC-01-FE | equal-work duplicate-email paths, consent rows, password policy |
| ACC-02  | T-ACC-02-BU, T-ACC-02-BW, T-ACC-02-BI, T-ACC-02-BC, T-ACC-02-BA, T-ACC-02-FE                           | token hash/expiry/supersede, landing page confirm               |
| ACC-03  | T-ACC-03-BU, T-ACC-03-BW, T-ACC-03-BI, T-ACC-03-BC, T-ACC-03-BA, T-ACC-03-BL, T-ACC-03-FC, T-ACC-03-FE | dummy hash, lockout, MFA branch, token issue                    |
| ACC-04  | T-ACC-04-BW, T-ACC-04-BI, T-ACC-04-BC, T-ACC-04-FU                                                     | family revoke; local clear even if server fails                 |
| ACC-05  | T-ACC-05-BU, T-ACC-05-BI, T-ACC-05-BC, T-ACC-05-BA, T-ACC-05-BL, T-ACC-05-FU                           | rotation, reuse detection, concurrency, single-flight client    |
| ACC-06  | T-ACC-06-BU, T-ACC-06-BW, T-ACC-06-BI, T-ACC-06-BC, T-ACC-06-BA                                        | no enumeration, token invalidation                              |
| ACC-07  | T-ACC-07-BU, T-ACC-07-BI, T-ACC-07-BC, T-ACC-07-BA, T-ACC-07-FE                                        | revoke all, token_version++, lockout reset                      |
| ACC-08  | T-ACC-08-BU, T-ACC-08-BW, T-ACC-08-BI, T-ACC-08-BC, T-ACC-08-BA, T-ACC-08-FC                           | current password + TOTP, other sessions revoked                 |
| ACC-09  | T-ACC-09-BU, T-ACC-09-BI, T-ACC-09-BC, T-ACC-09-BA, T-ACC-09-FC                                        | notices to both addresses, uniqueness race                      |
| ACC-10  | T-ACC-10-BU, T-ACC-10-BW, T-ACC-10-BI, T-ACC-10-BC, T-ACC-10-BA, T-ACC-10-FC                           | ID-token checks, never auto-link                                |
| ACC-11  | T-ACC-11-BU, T-ACC-11-BI, T-ACC-11-BC, T-ACC-11-BA, T-ACC-11-FC                                        | RFC 6238 vectors, replay, recovery codes                        |
| ACC-12  | T-ACC-12-BW, T-ACC-12-BI, T-ACC-12-BC, T-ACC-12-FC                                                     | DTO has no internal fields                                      |
| ACC-13  | T-ACC-13-BW, T-ACC-13-BI, T-ACC-13-BC, T-ACC-13-BA, T-ACC-13-FC                                        | 404 for other users, revoke stops refresh                       |
| ACC-14  | T-ACC-14-BU, T-ACC-14-BI, T-ACC-14-BC, T-ACC-14-FC                                                     | one event per trigger, no secrets, paging                       |
| ACC-15  | T-ACC-15-BU, T-ACC-15-BI, T-ACC-15-BC, T-ACC-15-BA, T-ACC-15-FC, T-ACC-15-FE                           | cascade, anonymised audit row, local-data prompt                |
| ACC-16  | T-ACC-16-BU, T-ACC-16-BI, T-ACC-16-BC, T-ACC-16-BA, T-ACC-16-FC                                        | recent auth, no secrets in export                               |
| ACC-17  | T-ACC-17-BU, T-ACC-17-BI, T-ACC-17-BC, T-ACC-17-FC                                                     | append-only, outdated version 409                               |
| KITE-01 | T-KITE-01-FC, T-KITE-01-FE                                                                             | plan text from config, redirect URL copy                        |
| KITE-02 | T-KITE-02-FU, T-KITE-02-FP, T-KITE-02-FC                                                               | AES-GCM round trip, tamper, iteration floor, auto-lock          |
| KITE-03 | T-KITE-03-FU, T-KITE-03-FE                                                                             | state check, cancel path                                        |
| KITE-04 | T-KITE-04-FU, T-KITE-04-FE                                                                             | checksum vector, response allow-list                            |
| KITE-05 | T-KITE-05-FU, T-KITE-05-FE                                                                             | TokenException + 06:00 expiry, WS stop, no silent retry         |
| KITE-06 | T-KITE-06-FU, T-KITE-06-FE                                                                             | local-first disconnect                                          |
| KITE-07 | T-KITE-07-FU, T-KITE-07-FC                                                                             | wipe scope                                                      |
| KITE-08 | T-KITE-08-FU, T-KITE-08-FP                                                                             | state machine transitions                                       |
| MKT-01  | T-MKT-01-FU, T-MKT-01-FE                                                                               | CSV zod, atomic swap, keep previous day                         |
| MKT-02  | T-MKT-02-FU                                                                                            | universe from data/config                                       |
| MKT-03  | T-MKT-03-FU, T-MKT-03-FE                                                                               | LTP chunking, rate bucket                                       |
| MKT-04  | T-MKT-04-FU, T-MKT-04-FP                                                                               | ATM, window by index                                            |
| MKT-05  | T-MKT-05-FU, T-MKT-05-FP, T-MKT-05-FE                                                                  | golden frames, heartbeat, reconnect, limit guard                |
| MKT-06  | T-MKT-06-FU, T-MKT-06-FP                                                                               | subscription diff, hysteresis                                   |
| MKT-07  | T-MKT-07-FU, T-MKT-07-FP                                                                               | calendar config, status transitions                             |
| MKT-08  | T-MKT-08-FU, T-MKT-08-FE                                                                               | stale thresholds, as-of labels                                  |
| ANA-01  | T-ANA-01-FU, T-ANA-01-FP                                                                               | fixtures D1/E1/E2, invariants                                   |
| ANA-02  | T-ANA-02-FU, T-ANA-02-FP                                                                               | fixtures D1/D2/E3, BigInt                                       |
| ANA-03  | T-ANA-03-FU, T-ANA-03-FP                                                                               | baseline order, never fake 0                                    |
| ANA-04  | T-ANA-04-FU, T-ANA-04-FP                                                                               | fixtures a-j, integer thresholds                                |
| ANA-05  | T-ANA-05-FU, T-ANA-05-FP                                                                               | fixtures D1/D3                                                  |
| ANA-06  | T-ANA-06-FU, T-ANA-06-FP                                                                               | fixtures S1-S5, banned-phrase check                             |
| ANA-07  | T-ANA-07-FU, T-ANA-07-FE                                                                               | snapshot write/read/prune, quota                                |
| UI-01   | T-UI-01-FC, T-UI-01-FE                                                                                 | shell, popup Open app                                           |
| UI-02   | T-UI-02-FC                                                                                             | selectors from data                                             |
| UI-03   | T-UI-03-FC, T-UI-03-FE                                                                                 | render-count test, ATM/ITM, keyboard grid                       |
| UI-04   | T-UI-04-FC                                                                                             | cards with reasons + disclaimer                                 |
| UI-05   | T-UI-05-FC                                                                                             | charts + table alternative                                      |
| UI-06   | T-UI-06-FC, T-UI-06-FE                                                                                 | settings sections, clear data                                   |
| UI-07   | T-UI-07-FC, T-UI-07-FE                                                                                 | disclaimer gate, skip account                                   |
| UI-08   | T-UI-08-FC, T-UI-08-FE                                                                                 | state precedence, per-screen matrix                             |
| UI-09   | T-UI-09-FC, T-UI-09-FE, T-UI-09-RV                                                                     | axe, keyboard walkthrough                                       |
| UI-10   | T-UI-10-FC                                                                                             | tokens light/dark, contrast                                     |
| UI-11   | — (dropped, ADR-022)                                                                                   | removed from scope                                              |
| AI-01   | T-AI-01-FU, T-AI-01-FC, T-AI-01-FE                                                                     | opt-in timestamp, key validation                                |
| AI-02   | T-AI-02-FU, T-AI-02-FE                                                                                 | context allowed fields, streaming                               |
| AI-03   | T-AI-03-FU, T-AI-03-FE                                                                                 | metric enum, static fallback                                    |
| AI-04   | T-AI-04-FU, T-AI-04-FE                                                                                 | diff only, not-enough-history                                   |
| AI-05   | T-AI-05-FU, T-AI-05-FE                                                                                 | pre-check refusal, history retention                            |
| AI-06   | T-AI-06-FU, T-AI-06-FP                                                                                 | guard fixtures, cross-chunk, both modes                         |
| AI-07   | T-AI-07-FU                                                                                             | caps, estimates, reset boundary                                 |
| AI-08   | T-AI-08-FU, T-AI-08-FE                                                                                 | zero fetches with switch on                                     |
| ADV-01  | T-ADV-01-FU, T-ADV-01-FP                                                                               | reference values, IV bounds                                     |
| ADV-02  | T-ADV-02-FU, T-ADV-02-FC                                                                               | payoff math, <=10 legs hand-off                                 |
| ADV-03  | T-ADV-03-FU, T-ADV-03-FC, T-ADV-03-BI, T-ADV-03-BC                                                     | evaluator, dedupe, shape-only sync                              |
| ADV-04  | T-ADV-04-FU, T-ADV-04-FC                                                                               | CRUD, P&L, export/import, local only                            |
| ADV-05  | T-ADV-05-BI, T-ADV-05-BC, T-ADV-05-BA, T-ADV-05-FU                                                     | allow-list, unknown fields 400, version conflict                |
| ADV-06  | T-ADV-06-FU                                                                                            | breadth math                                                    |
| ADV-07  | —                                                                                                      | scope open (U-7)                                                |
| ADV-08  | —                                                                                                      | deferred (ADR-008)                                              |
| OPS-01  | T-OPS-01-BU, T-OPS-01-FU                                                                               | redaction in both logs                                          |
| OPS-02  | T-OPS-02-BW, T-OPS-02-FU                                                                               | problem+json shape, AppError mapping                            |
| OPS-03  | T-OPS-03-RV                                                                                            | restore drill                                                   |
| OPS-04  | T-OPS-04-CI                                                                                            | pipelines green, gates enforced                                 |
| OPS-05  | T-OPS-05-CI, T-OPS-05-RV                                                                               | release build, approval gate                                    |
| LEG-01  | T-LEG-01-FC, T-LEG-01-RV                                                                               | disclaimer present on required screens                          |
| LEG-02  | T-LEG-02-RV                                                                                            | policy matches DATA_DESIGN 5                                    |
| LEG-03  | T-LEG-03-RV                                                                                            | owner/lawyer approval                                           |
| LEG-04  | T-LEG-04-RV                                                                                            | statement matches behaviour                                     |
| LEG-05  | T-LEG-05-CI                                                                                            | manifest vs justification check                                 |

<!-- TEST-ID-TABLE:END -->

## 9. Open items

| ID      | Item                                                                                                |
| ------- | --------------------------------------------------------------------------------------------------- |
| ADR-020 | Approve Gatling for load tests                                                                      |
| O-1     | Headless extension loading in Playwright; chromiumapp.org interception in automation (NOT VERIFIED) |
| O-2     | Contract-validation library for OpenAPI 3.1 (W8)                                                    |
| O-3     | Coverage numbers are proposals                                                                      |
