# Dependency Register (CLAUDE.md W8)

Every dependency and build tool: exact version, purpose, licence, alternatives.
Versions were chosen on 2026-11-29 as the newest release that was at least
two weeks old and compatible with the rest of the set (supply-chain caution).

## Frontend branch (pnpm workspace, root devDependencies)

| Name | Version | Purpose | Licence | Alternatives considered | Added |
|---|---|---|---|---|---|
| pnpm (package manager, via Corepack) | 12.21.0 | Workspaces, strict lockfile (ADR-024) | MIT | npm 10 workspaces, Yarn 4 | Step 2.1 |
| typescript | 6.0.3 | Type checking (strict) | Apache-2.0 | 7.0.2 rejected: typescript-eslint 8.72.2 supports `<6.1.0` only | Step 2.1 |
| eslint | 10.15.0 | Linting | MIT | Biome (fewer type-aware rules) | Step 2.1 |
| @eslint/js | 10.0.1 | ESLint recommended rules | MIT | - | Step 2.1 |
| typescript-eslint | 8.72.2 | Type-aware TS rules (strictTypeChecked) | MIT | - | Step 2.1 |
| eslint-config-prettier | 10.1.8 | Turns off rules that conflict with Prettier | MIT | 10.1.9 too new (2026-11-27) | Step 2.1 |
| prettier | 3.10.1 | Formatting (TS/JSON/YAML; Markdown excluded) | MIT | dprint | Step 2.1 |
| globals | 17.14.0 | Global variable sets for ESLint | MIT | - | Step 2.1 |

| @types/node | 22.20.5 | Node types for build/test tooling | MIT | - | Step 2.2 |

## Frontend branch - `extension` package (Step 2.2)

| Name | Version | Purpose | Licence | Alternatives considered |
|---|---|---|---|---|
| react / react-dom | 18.3.1 | UI (ADR-009, U-24) | MIT | React 19 (U-24: stay on 18) |
| zod | 4.6.7 (also in `@ocl/shared`) | Runtime validation of every message (F1, F3) | MIT | valibot |
| vite | 8.3.8 | Bundler/dev server | MIT | - |
| @vitejs/plugin-react | 6.3.0 | React support for Vite | MIT | - |
| @crxjs/vite-plugin | 3.0.0 | MV3 build + dev hot reload (ADR-011) | MIT | plain multi-entry Vite (fallback) |
| @types/chrome | 0.3.7 | `chrome.*` API types | MIT | - |
| @types/react / @types/react-dom | 18.3.31 / 18.3.7 | React 18 types | MIT | - |
| @playwright/test | 1.63.0 | E2E tests loading the real extension; same version as the pre-installed Chromium build 1243 | Apache-2.0 | Puppeteer |

## Frontend branch - Step 2.3 (core libraries and unit tests)

Cut-off for "at least two weeks old": released on or before 2026-11-15.

| Name | Version | Where | Purpose | Licence | Alternatives considered |
|---|---|---|---|---|---|
| idb | 8.0.4 (2026-10-06) | `extension` dependency | Promise wrapper over IndexedDB, typed schemas, `upgrade` migrations (ADR-014) | ISC | Dexie 4.4.7, raw IndexedDB |
| vitest | 5.1.0 (2026-11-02) | root devDependency | Unit test runner (TEST_STRATEGY "FU"); reuses the pinned Vite 8.3.8; Node >= 22.12 | MIT | 5.1.1 / 5.1.2 too new (2026-11-18 / 11-25); Jest 30 (needs a separate TS transform) |
| fake-indexeddb | 6.2.8 (2026-11-08) | `extension` devDependency | In-memory IndexedDB for Node unit tests (DATA_DESIGN 3.3 named it); never bundled | Apache-2.0 | Running IndexedDB tests in a real browser (Vitest browser mode, extra setup) |

Runtime: Node.js 22.23.5 (`.nvmrc`; engines `>=22.13.0 <23`). U-3: Node 22
leaves maintenance in 2027 - moving to the current LTS line is a later decision.

## Frontend branch - Step 3.8 (account UI and token handling)

Cut-off for "at least two weeks old": released on or before 2026-11-15.

| Name | Version | Where | Purpose | Licence | Alternatives considered |
|---|---|---|---|---|---|
| react-hook-form | 7.92.0 (2026-11-11) | `extension` dependency | Form state for the account screens (owner's Step 3.8), uncontrolled inputs, built-in focus of the first invalid field | MIT | Formik (heavier, controlled), hand-written state |
| @hookform/resolvers | 7.0.6 (2026-11-11) | `extension` dependency | `zodResolver`: the same zod rules as the bus/API contracts validate the forms | MIT | 7.0.9 too new (2026-11-24); own resolver |
| @testing-library/react | 16.3.3 (2026-08-27) | `extension` devDependency | Component tests by role/label (accessibility-first queries) | MIT | Enzyme (unmaintained) |
| @testing-library/dom | 10.4.2 (2026-09-13) | `extension` devDependency | Required peer of @testing-library/react | MIT | - |
| @testing-library/user-event | 14.6.10 (2026-11-12) | `extension` devDependency | Realistic typing/clicking in component tests | MIT | 14.6.13 too new (2026-11-18); fireEvent only |
| jsdom | 31.0.1 (2026-11-13) | `extension` devDependency | DOM for `*.test.tsx` (opt-in per file: `// @vitest-environment jsdom`); Node `^22.22.2` OK | MIT | happy-dom (fewer a11y/ARIA details); Vitest browser mode |

Not added: `@testing-library/jest-dom` (the six DOM matchers the tests need are in
`extension/test/sidepanel/domMatchers.ts`).

## Backend branch (Maven)

| Name | Version | Purpose | Licence | Alternatives considered | Added |
|---|---|---|---|---|---|
| spring-boot-starter-parent (BOM) | 3.5.16 | Dependency + plugin management (ADR-010, U-25) | Apache-2.0 | Boot 4.x (U-25: stay on 3.5) | Step 2.1 |
| Maven (via wrapper) | 3.9.11, SHA-256 pinned | Build tool | Apache-2.0 | Gradle | Step 2.1 |
| maven-wrapper-plugin | 3.3.4 | Generates `mvnw` | Apache-2.0 | - | Step 2.1 |
| maven-enforcer-plugin | 3.5.0 (Boot-managed) | Java 21, Maven >= 3.9, no H2/HSQLDB/Derby, pinned plugin versions | Apache-2.0 | - | Step 2.1 |
| maven-site-plugin | 3.22.0 | Pinned only to satisfy requirePluginVersions (not used) | Apache-2.0 | - | Step 2.1 |
| spotless-maven-plugin | 3.11.0 | Format check in `verify` (ADR-025); 3.12.0 too new | Apache-2.0 | Checkstyle | Step 2.1 |
| google-java-format | ~~1.37.0~~ -> **1.36.0** (2026-07-29) | Java formatter used by Spotless | Apache-2.0 | palantir-java-format; 2.0.0 (new major, 2026-10-30). **Step 2.4:** 1.37.0 fails with spotless-lib 4.11.0 (`NoSuchMethodError JavaFormatterOptions$Style.valueOf`) - never caught in 2.1 because there was no Java file; 1.36.0 verified with the same glue class. Needs `backend/.mvn/jvm.config` (`--add-exports jdk.compiler/...`) on JDK 21 | Step 2.1, changed 2.4 |

### Backend - Step 3.3 (login, JWT)

| Name | Version | Purpose | Licence | Alternatives considered |
|---|---|---|---|---|
| spring-boot-starter-oauth2-resource-server | Boot BOM 3.5.16 (spring-security-oauth2-resource-server/-jose 6.5.11, com.nimbusds:nimbus-jose-jwt 9.37.4) | Issue (Nimbus) and validate (resource-server `JwtDecoder` filter) ES256 access tokens (ADR-007, ADR-035) | Apache-2.0 | jjwt (second JWT library next to Spring's Nimbus); hand-written filter |

### Backend - Step 2.4 (application skeleton)

Managed by the Spring Boot 3.5.16 BOM (no version in the pom): spring-boot-starter-web,
-validation, -security, -data-jpa, -actuator, -mail, -test, spring-boot-testcontainers,
spring-security-test, flyway-core + flyway-mysql (11.7.2), mysql-connector-j (9.7.0),
Testcontainers junit-jupiter + mysql (1.21.4), maven-failsafe-plugin (3.5.6). All Apache-2.0
except mysql-connector-j (GPL-2.0 with the Universal FOSS Exception) and Testcontainers (MIT).

Pinned outside the BOM (cut-off "at least two weeks old": released on or before 2026-11-15):

| Name | Version | Purpose | Licence | Alternatives considered |
|---|---|---|---|---|
| org.springdoc:springdoc-openapi-starter-webmvc-api | 2.10.0 (2026-10-24; built against Boot 3.5.16) | OpenAPI spec generated from code (B5); `-api` (no Swagger UI) to keep the surface small | Apache-2.0 | 2.10.1 too new (2026-11-20); 3.x targets Boot 4; `-ui` variant (adds Swagger UI) |
| net.logstash.logback:logstash-logback-encoder | 8.1 (2025-04-05) | JSON log encoder + `MaskingJsonGeneratorDecorator` hooks used by our redaction maskers (B5) | Apache-2.0 | 9.0 needs Jackson 3 (`tools.jackson`), Boot 3.5 ships Jackson 2; Boot's built-in structured logging (no masking hook for nested fields) |
| org.bouncycastle:bcprov-jdk18on | 1.87 (2026-11-11) | Argon2 for Spring Security's `Argon2PasswordEncoder`; test scope in Step 2.5, **compile scope since Step 3.2** (registration) | MIT (Bouncy Castle licence) | password4j; 1.86 (older, no reason) |
| com.bucket4j:bucket4j_jdk17-core | 8.22.0 (2026-11-03) | In-process rate limiting (ADR-018, Step 3.2) | Apache-2.0 | 8.23.0 too new (2026-11-22); resilience4j-ratelimiter |
| com.github.ben-manes.caffeine:caffeine | 3.2.4 (Boot BOM) | Bounded, expiring map of rate-limit buckets (no memory DoS by many keys) | Apache-2.0 | ConcurrentHashMap (unbounded) |
| Data: common-password deny-list (`backend/src/main/resources/security/common-passwords.txt`) | SecLists commit 16f750cd4548d4508bab061f474cda9a63da00f6; 1,490 entries | AUTH_DESIGN 2 password policy. Union of NCSC-100k and xato-100k lists, entries >= 12 chars, lower-cased, de-duplicated (source SHA-256 values in the file header). **U-28 proposal - owner to confirm** | MIT (SecLists) | HIBP Pwned Passwords k-anonymity API (external call per registration - rejected for privacy/availability); larger lists |
| Docker image `axllent/mailpit` (CI service container) | v1.33.1 (2026-11-07) | SMTP catcher + web UI for account e2e in CI; local development supplies its own SMTP server (ADR-017) | MIT | v1.34 too new (2026-11-17); MailHog (unmaintained) |
| org.owasp:dependency-check-maven | 13.0.0 (2026-08-03) | Maven vulnerability gate, CVSS >= 7 fails (Step 2.6, docs/CI.md) | Apache-2.0 | Snyk (needs account/token); 12.2.2 (older major) |
| flyway-maven-plugin | 11.7.2 (Boot BOM) | Optional explicit migration against the externally configured database; application startup also migrates | Apache-2.0 | Application startup only |
| Docker image `mysql` (Testcontainers + CI service container) | 8.4.11 (2026-10-19) | Integration tests and account e2e on the same MySQL line as production | GPL-2.0 (test/CI only) | 8.4.13 (named in ADR-010) too new (2026-11-24); there is no 8.4.12 tag |

## Both branches - CI (GitHub Actions, Step 2.6)

Actions pinned by commit SHA - list and update procedure in docs/CI.md section 1
(checkout v7.0.1, setup-node v7.1.0, setup-java v6.3.0, cache v6.1.0; all MIT).

## Both branches - tools

| Name | Version | Purpose | Licence | Alternatives | Added |
|---|---|---|---|---|---|
| gitleaks | 8.30.1 (released 2026-03-12), SHA-256 pinned in `scripts/install-gitleaks.sh` | Secret scanning, pre-commit hook (ADR-026) | MIT | trufflehog, detect-secrets | Step 2.1 |
