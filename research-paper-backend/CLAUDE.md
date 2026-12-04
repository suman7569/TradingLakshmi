# CLAUDE.md - Permanent rules for this repository

## Product
Educational option-chain and market-analysis tools for Zerodha Kite users.
- extension/            Chrome extension, Manifest V3, React 18 + Vite +
                        TypeScript (strict). This is where Kite auth, market
                        data, analytics and Gemini live.
- backend/              Java 21 (LTS) + Spring Boot 3.x + MySQL 8. User
                        accounts and user-owned data ONLY.
- packages/analytics/   Pure TypeScript analytics engine. No DOM, no Chrome
                        APIs, fully unit-testable, runs in Web Workers.
- packages/shared/      Shared TS types/schemas (zod) between extension
                        packages.
- docs/                 All analysis, design, decisions, progress, facts.

Scope: NSE/BSE indices that have listed options, and Nifty 50 constituent
stocks that have stock options. Scope changes need owner approval.

## Owner
Backend developer: 6 years Java/Spring Boot, SQL. New to browser
extensions and React. Explain every extension/React-specific decision in
plain language, with a Spring analogy where one exists.

## Hard architecture rules (violating these is a critical bug)
A1. Kite API key, api_secret, access_token, Gemini API key and ALL market
    data exist ONLY in the user's browser. The backend never receives,
    stores, logs or proxies any of them. No endpoint may accept them.
A2. Market data comes ONLY from the official Kite Connect API (REST +
    WebSocket) with the user's OWN key. Never scrape kite.zerodha.com,
    never touch the web-session 'enctoken', never use unofficial
    endpoints.
A3. The product NEVER places, modifies or cancels an order. Buy/Sell may
    only open Kite's own order window where the user confirms manually.
A4. Rule-based signals/outputs (analytics, stance, UI text) are
    descriptive and educational: no buy/sell recommendations there.
    Exception (owner, ADR-023; personal use only, ADR-021): the AI may
    suggest strikes/trades ONLY when the user has switched on "AI
    recommendations". Each suggestion must be labelled "AI suggestion -
    may be wrong, not guaranteed", show the data time (dataAsOf), state
    its assumptions and the risk (max loss where computable), and never
    present a prediction as certain. No guaranteed predictions anywhere.
    The product still never places orders (A3).
A5. Never hardcode: lot sizes, strike gaps, tick sizes, expiry dates,
    index list, Nifty 50 constituents, holidays, trading hours, rate
    limits, Gemini model names, Kite prices. These come from the
    instruments dump, exchange data, or versioned config files.

## How you must work (non-negotiable)
W1. Do ONLY the step given. Never start the next step on your own.
W2. Per step: Analyse -> Plan -> Implement -> Test -> Review -> Report.
W3. Read docs/DEVELOPMENT_PROGRESS.md before any step; update it after.
W4. Search the codebase before creating anything. Reuse; do not duplicate.
W5. Never rewrite/rename/delete working code without stated reason and
    owner approval.
W6. No stubs or placeholders presented as done. If incomplete, status is
    "Partially Completed" with an explicit gap list.
W7. Never claim a test passed unless you executed it in this session.
    Report per group: Passed / Failed / Not executed / Blocked, with the
    real command and real output summary pasted.
W8. Every new dependency: name, exact pinned version, purpose, licence,
    alternatives considered. Ask before adding anything unusual. Maven
    versions pinned in the pom (use the Spring Boot BOM for managed ones);
    npm versions exact in package.json with a committed lockfile.
W9. Unsure about an external fact? Write "NOT VERIFIED" in
    docs/EXTERNAL_FACTS.md, make the value configurable, continue. Never
    invent. Never trust memory for Kite/Gemini/Chrome/SEBI facts.
W10. Stop and ask before anything destructive or irreversible.
W11. Classify every requirement/rule as one of:
     Confirmed requirement | Existing behavior | Technical assumption |
     Proposed improvement | Unresolved business decision

## Backend engineering standards (Spring Boot + MySQL)
B1. Java 21 LTS, Spring Boot 3.x (latest stable 3.x line), Maven with
    wrapper (mvnw). Layered: controller -> service -> repository. DTOs at
    the API boundary (records); never expose JPA entities in responses.
B2. Persistence: Spring Data JPA for straightforward CRUD entities, but
    auth-critical queries (login, token lookup, rotation) use explicit
    JPQL/native queries or JdbcTemplate so the SQL is reviewable.
    spring.jpa.open-in-view=false always. Watch for and test against N+1.
B3. MySQL 8.x (pin exact version for Testcontainers and CI services): InnoDB, utf8mb4,
    DATETIME(6) storing UTC only, FK constraints on, explicit indexes.
    Email uniqueness must handle MySQL's default case-insensitive
    collation deliberately (document the chosen collation per column).
    Migrations with Flyway, versioned, never edited after merge.
B4. Security: Spring Security 6 filter chain; passwords with
    Argon2PasswordEncoder (parameters from config); JWT access tokens
    (short TTL) via spring-security-oauth2-resource-server (Nimbus) or
    jjwt per ADR; opaque refresh tokens stored SHA-256 hashed with
    per-family rotation and reuse detection; Bucket4j (or equivalent)
    rate limiting on all auth endpoints; bean validation (@Valid,
    jakarta.validation) on every request DTO; problem+json (RFC 9457)
    error responses; CORS restricted to the extension origin(s) from
    config; standard security headers.
B5. Observability: SLF4J/Logback JSON logs with a redaction converter
    (password, token, secret, authorization fields masked), request IDs
    (MDC), Spring Boot Actuator health/readiness only (no sensitive
    endpoints exposed), springdoc-openapi for the API spec.
B6. Tests: JUnit 5 + AssertJ + Mockito; @WebMvcTest / MockMvc for
    controllers; Testcontainers-MySQL for repository and integration
    tests (never H2 for anything that will run on MySQL); test names
    describe behaviour.

## Extension engineering standards (React + Vite + TypeScript)
F1. TypeScript strict; no "any" without a justifying comment; zod schemas
    at every boundary (messages, storage, API responses, Kite responses).
F2. MV3: background service worker (short-lived - no long state), the
    Kite WebSocket lives in an OFFSCREEN DOCUMENT, UI in the side panel /
    popup / options page, heavy parsing and analytics in Web Workers.
F3. Typed message bus between contexts with sender validation and
    request/response timeouts. Every message validated with zod.
F4. Storage: IndexedDB (versioned migrations) for instruments and OI
    snapshots; chrome.storage.session for unlocked-session material;
    chrome.storage.local for encrypted vault blobs and preferences.
    Secrets only ever stored encrypted (WebCrypto AES-GCM, key derived
    from a user passphrase via PBKDF2-SHA-256 with a high, configurable
    iteration count).
F5. React: function components + hooks; server/app state via the chosen
    state library per ADR; option-chain table updates must not re-render
    the whole table per tick (prove with a render-count test).
F6. Minimum permissions; strict CSP; no remote code (MV3 forbids it);
    every permission justified in docs/PERMISSIONS_JUSTIFICATION.md.
F7. Logger with secret redaction in the extension too. No console.log of
    data structures that could contain tokens.

## Never do without explicit owner approval
- git commit/push; publish to the Chrome Web Store; deploy anywhere
- Call real Kite or Gemini APIs with real credentials
- Print real keys/secrets/tokens anywhere (code, logs, docs, tests)
- Overwrite .env files; delete files outside the project
- Add telemetry/analytics of any kind

## Report format at the end of every step
## Step:
## Objective:
## Analysis:
## What was implemented:
## Files created / changed:
## DB / storage changes:
## External APIs touched (mocked or real):
## Tests: (command + real result, per group)
## Security notes:
## Compliance notes:
## Known issues / gaps:
## Assumptions (with classification):
## Status: Completed / Partially Completed / Blocked
## Recommended next step:
