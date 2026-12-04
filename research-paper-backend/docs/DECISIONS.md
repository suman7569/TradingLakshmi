# Architecture Decision Records

One ADR per significant decision. Number sequentially (ADR-001, ADR-002, ...).
Never edit an Accepted ADR; supersede it with a new one and link both.

Status values: Proposed | Accepted | Rejected | Superseded by ADR-NNN

---

## ADR template

```markdown
## ADR-NNN: <short title>

- **Date:** YYYY-MM-DD
- **Status:** Proposed | Accepted | Rejected | Superseded by ADR-NNN

### Context
What problem are we solving? What constraints apply (CLAUDE.md rules,
external facts, owner requirements)? Link EXTERNAL_FACTS rows if relevant.

### Options
1. **Option A** - description. Pros: ... Cons: ...
2. **Option B** - description. Pros: ... Cons: ...

### Decision
Which option was chosen and why.

### Consequences
What becomes easier, what becomes harder, follow-up work, risks.
```

---

## Records

## ADR-001: Kite api_secret is held in the browser, encrypted, per user

- **Date:** 2026-11-28
- **Status:** Accepted (owner)

### Context
CLAUDE.md A1 requires the Kite api_key, api_secret and access_token to exist
only in the user's browser. The token exchange needs a checksum
SHA-256(api_key + request_token + api_secret) (EXTERNAL_FACTS, section A).
Zerodha's User page warns: "Never expose your api_secret by embedding it in a
mobile app or a client side application."

### Options
1. **Each user's own secret, encrypted in their own browser** (vault per KITE-02;
   AES-GCM, PBKDF2-SHA-256). Pros: keeps A1; no shared secret is ever
   distributed; nothing reaches our backend. Cons: literally a client-side
   secret, against Zerodha's general warning.
2. **Token exchange on our backend.** Pros: matches Zerodha's guidance.
   Cons: violates A1 (backend would see secret and token). Not allowed.
3. **Local helper process on the user's machine.** Pros: secret outside the
   browser. Cons: extra install, same trust model as option 1, more complexity.

### Decision
Option 1. Rationale: the warning targets a developer shipping its own secret
to many users; here every user brings their own Kite app, and the secret never
leaves that user's machine unencrypted.

### Consequences
- Vault design (KITE-02) and redaction tests (OPS-01) are security-critical.
- The setup wizard (KITE-01) must explain that the secret stays only on this
  device and why.
- Follow-up: ask Zerodha (kite.trade forum) to confirm this use is acceptable;
  record the answer in EXTERNAL_FACTS.md. If Zerodha objects, revisit.
- Related open item: the same question for the user's Gemini API key (Google
  also warns against client-side keys) - decided in ADR-002.

## ADR-002: User's Gemini API key is held in the browser, encrypted, per user

- **Date:** 2026-11-28
- **Status:** Accepted (owner)

### Context
CLAUDE.md A1 keeps the Gemini API key only in the browser. Google's API-key
page says never to expose API keys on the client side (EXTERNAL_FACTS, section C).

### Options
1. User's own key, encrypted in the same local vault as ADR-001.
2. Call Gemini through our backend - violates A1. Not allowed.

### Decision
Option 1, same reasoning as ADR-001: each user brings their own key; it never
leaves their machine unencrypted; we never hold anyone's key.

### Consequences
- AI-01 stores the key in the KITE-02 vault; redaction tests cover it.
- Settings must tell the user to restrict the key in Google AI Studio / Cloud
  console where possible, and to use a key created only for this tool.
- Usage caps (AI-07) protect the user's quota if the key leaks.

## ADR-003: Backend account is optional

- **Date:** 2026-11-28
- **Status:** Accepted (owner delegated the choice to the agent; owner may revisit)

### Context
U-4: must a user create a backend account to use Kite, market data and analytics?
Under A1 all of those run entirely in the browser; the backend holds only
account and user-owned data.

### Options
1. **Account required** before any feature. Pros: one user model; easier future
   paid tier. Cons: extra friction; we collect personal data (email) that the
   core features do not need; DPDP data-minimisation cost; product unusable if
   the backend is down.
2. **Account optional** - all core features work without one; an account adds
   sync, backup across browsers and (opt-in) journal sync. Pros: lowest friction,
   least personal data, works offline from our backend, matches A1. Cons: two
   user types to support; a future paid tier would need sign-in at that point.

### Decision
Option 2.

### Consequences
- Onboarding (UI-07): account step is optional and skippable.
- Disclaimer acceptance for Visitors is stored locally; consent records (ACC-17)
  apply when an account is created.
- Every UI state must work signed-out; account features show "sign in to sync".
- A future paid tier would add a sign-in requirement only for paid features
  (separate ADR then).

## ADR-004: Paper-trade journal may sync to the user's account (opt-in)

- **Date:** 2026-11-28
- **Status:** Superseded by ADR-006 (owner kept CLAUDE.md A1 unchanged)

### Context
U-5: journal entries (ADV-04) contain prices. CLAUDE.md A1 says ALL market data
stays in the browser. The owner wants users to be able to store their journal
in their account if they choose.

### Options
1. Local only (previous default).
2. **Opt-in sync of user-authored journal entries**, stored per user account.

### Decision
Option 2, with limits:
- Off by default; user turns it on per account (consent recorded, ACC-17 style).
- Only fields the user saved in an entry (instrument, side, qty, entry/exit
  price, time, notes). No live quotes, chains, OI or snapshots are ever sent.
- Stored per user; included in export (ACC-16) and deleted with the account (ACC-15).
- Turning sync off offers to delete the server copy.

### Consequences
- Conflicts with the literal text of A1. Proposed CLAUDE.md A1 addition (needs
  owner approval before any code): "Exception: paper-trade journal entries the
  user explicitly saved may be synced to their own account when the user opts
  in (ADR-004). Live quotes, chains, OI and snapshots never leave the browser."
- Backend gets a journal table and endpoints (ACC rules apply: validation,
  auth, rate limits, no market feed fields).
- Privacy policy (LEG-02) must describe it.

## ADR-005: Kite WebSocket host - offscreen document (keep CLAUDE.md F2), verify by spike

- **Date:** 2026-11-28
- **Status:** Accepted (owner delegated the choice to the agent) - pending a verification spike before Step 5.3

### Context
U-16. CLAUDE.md F2 puts the WebSocket in an offscreen document. EXTERNAL_FACTS
(section D): since Chrome 116 a WebSocket keeps the service worker alive; no
offscreen "reason" is specific to WebSockets; only one offscreen document per
extension.

### Options
1. **Service worker holds the WebSocket** (Chrome's own tutorial pattern).
   Pros: no offscreen document; no reason to justify. Cons: the worker is still
   restarted on extension update/reload and after any 30 s gap; decoding
   3000-instrument full-mode ticks on the same thread as all event handling;
   and analytics must run in Web Workers (F2), which may not be creatable from
   an extension service worker (NOT VERIFIED).
2. **Offscreen document holds the WebSocket and the analytics Web Workers**,
   created with reason WORKERS (a genuine reason, because analytics run in
   workers) and a clear justification. Pros: keeps F2 unchanged; one long-lived
   page for socket + workers; service worker stays thin. Cons: must keep the
   offscreen document alive and re-create it if closed; reason must be honest
   for Web Store review.

### Decision
Option 2 (no CLAUDE.md change). Before Step 5.3, a small spike must confirm:
(a) WORKERS reason is accepted and the document is not closed while ticking;
(b) whether Web Workers can be created from the service worker (if yes, re-check
this ADR). Fallback: option 1 with a 20 s keepalive and minimum Chrome 116.

### Consequences
- Manifest needs the `offscreen` permission (justify in PERMISSIONS_JUSTIFICATION.md).
- Service worker re-creates the offscreen document on wake if missing.
- Spike results recorded in EXTERNAL_FACTS.md.

## ADR-006: Paper-trade journal stays local only (supersedes ADR-004)

- **Date:** 2026-11-28
- **Status:** Accepted (owner)

### Context
ADR-004 allowed opt-in journal sync, which needed an exception to CLAUDE.md A1
("ALL market data exist ONLY in the user's browser"). The owner chose to keep
A1 unchanged (U-17).

### Options
1. Amend A1 and keep ADR-004.
2. Keep A1; journal stays in the browser.

### Decision
Option 2. Journal entries (ADV-04) are stored only in the browser (IndexedDB).
No journal table or endpoints on the backend.

### Consequences
- ADV-04 / ADV-05: no journal sync; journal is not part of backend export or
  deletion. Local export/import file remains possible (stays on the user's device).
- Backend stays free of any price data, which keeps the data-vending position
  simpler (COMPLIANCE_ANALYSIS section 3).
- Users moving to another browser must export/import the journal themselves.

## ADR-007: Backend JWT access tokens use asymmetric signing (ES256)

- **Date:** 2026-11-28
- **Status:** Accepted (owner)

### Context
T-AUTH-05: a leaked signing key lets an attacker mint tokens for any user.
CLAUDE.md B4 allows spring-security-oauth2-resource-server (Nimbus) or jjwt per ADR.

### Options
1. Asymmetric (ES256): private key only in the backend's token issuer; verification uses the public key.
2. Symmetric HMAC (HS256): one shared secret signs and verifies.

### Decision
Option 1, ES256. Key pair from the environment/secret store, never in the repo;
`kid` header for rotation; algorithm allow-list (only ES256) on verification.
Library choice (Nimbus via resource server vs jjwt) is decided in the backend
auth step under W8.

### Consequences
- Key rotation procedure documented in the auth step.
- Tests: tokens signed with another key, `alg=none`, HS256 and expired tokens are rejected.

## ADR-008: No kite.zerodha.com content script in the first release

- **Date:** 2026-11-28
- **Status:** Accepted (owner)

### Context
ADV-08 (Kite-page helpers) needs host permission on kite.zerodha.com, breaks
when Kite changes its page, and carries Critical/High threats T-CS-01..05 and
extra Web Store review risk.

### Options
1. Include in first release (optional permission).
2. Skip in first release; may return later as an opt-in feature.
3. Drop from scope.

### Decision
Option 2.

### Consequences
- First-release manifest has no content scripts and no host permission on kite.zerodha.com.
- Threats T-CS-01..05 do not apply to the first release; re-assess if ADV-08 returns.
- U-7 is half answered: ADV-08 deferred; ADV-07 (news sentiment) still open.

## ADR-009: Frontend stack - React 18 + Vite + TypeScript (strict)

- **Date:** 2026-11-28
- **Status:** Accepted (FIXED by owner in CLAUDE.md); U-24 resolved 2026-11-29: React 18

### Context
CLAUDE.md fixes the extension stack to React 18 + Vite + TypeScript strict.
Registry check 2026-11-28 (npm): `react` latest = 19.3.1 (published 2026-11-26);
latest React 18 = 18.3.1 (published 2024-04-26). Libraries chosen below all
accept React 18 in their peer dependencies (zustand >=18, jotai >=18,
@tanstack/react-query ^18||^19, @visx/xychart ^18||^19).

### Options
1. **React 18.3.1 + Vite + TS strict** (as fixed).
2. React 19.x + Vite + TS strict.
3. Other frameworks (Svelte, Preact, Vue) - excluded by owner.

### Decision
Option 1, because it is fixed by the owner. Reasons it fits: largest ecosystem
and hiring pool; function components + hooks map well to the "UI only
displays" model; TypeScript strict gives compile-time safety similar to Java;
Vite gives fast builds and a plugin for MV3 (ADR-011).

### Consequences
- React 18 receives no new feature releases (last release 2024-04-26); future
  libraries may drop React 18. Owner question U-24: keep 18 or move to 19.
- All dependency versions pinned exactly (W8) when Phase 1 tooling is installed.

## ADR-010: Backend stack - Java 21 + Spring Boot 3.x + MySQL 8 + Maven

- **Date:** 2026-11-28
- **Status:** Accepted (FIXED by owner in CLAUDE.md); U-25 resolved 2026-11-29: Spring Boot 3.5.x

### Context
CLAUDE.md fixes Java 21 LTS, Spring Boot 3.x (latest stable 3.x), MySQL 8.x,
Maven with wrapper. Checks 2026-11-28:
- Maven Central: latest Spring Boot 3.x = **3.5.16** (2026-06-25); Spring Boot **4.2.0** released 2026-11-19.
- Docker Hub `mysql`: newest 8.x tags are **8.4.13** (2026-11-24) - the 8.4 LTS line.
- JDK in this environment: OpenJDK 21.0.13.1.

### Options
1. **Java 21 + Spring Boot 3.5.x + MySQL 8.4 LTS + Maven wrapper** (as fixed).
2. Java 21/25 + Spring Boot 4.x + MySQL 8.4.
3. Other stacks - excluded by owner.

### Decision
Option 1. Reasons: owner has 6 years of Spring Boot + SQL experience (fastest,
safest to review); Spring Security 6 covers B4 directly; Java 21 is LTS;
MySQL **8.4** is chosen within "MySQL 8.x" because it is the line still
receiving updates on Docker Hub (8.4.13, 2026-11-24) - exact tag pinned in
docker-compose (B3).

### Consequences
- No Spring Boot 3.x release since 2026-06-25 while 4.x is active; whether 3.5
  still gets free security fixes is NOT VERIFIED. Owner question U-25.
- If U-25 moves to 4.x, ADR-015 and ADR-018 must be re-checked for compatibility.

## ADR-011: MV3 build tooling for Vite

- **Date:** 2026-11-28 (maintenance check date)
- **Status:** Accepted (owner approved 2026-11-29)

### Context
The extension has several entry points (service worker, side panel, popup,
options, offscreen document, Web Workers) and a manifest. Vite needs a way to
build MV3 output with correct paths and dev reload.

Maintenance check (npm registry, 2026-11-28):

| Candidate | Latest | Last release | Vite peer range | Licence |
|---|---|---|---|---|
| `@crxjs/vite-plugin` | 3.0.0 | 2026-09-24 (also 2.6.0-2.7.1 Jun-Jul 2026) | ^3 ... ^8 | MIT |
| `@samrum/vite-plugin-web-extension` | 5.1.1 | **2024-09-26** | ^4.0.3 \|\| ^5 only | MIT |
| Plain multi-entry Vite config | (Vite itself 8.4.0, 2026-11-26) | - | - | MIT |

### Options
1. **CRXJS** - reads `manifest.json`, builds all entries, MV3 support, HMR for
   extension pages; actively released in 2026; supports current Vite 8.
2. **@samrum/vite-plugin-web-extension** - no release for over two years;
   peer range stops at Vite 5, so it cannot be used with current Vite without
   forcing peers. Rejected.
3. **Plain multi-entry Vite** - `build.rollupOptions.input` for each HTML/JS
   entry, manifest copied as a static file. Fewest dependencies; but manual
   handling of hashed file names in the manifest, worker bundling and no dev
   reload.

### Decision
Option 1 (CRXJS 3.x), exact version pinned at install (W8). Fallback: option 3
if CRXJS breaks a requirement (e.g. offscreen document or worker bundling) -
recorded as a new ADR if used.

### Consequences
- One dev dependency with a large impact on the build; its output is checked
  in CI (manifest permissions test, LEG-05).
- Offscreen HTML and worker entries must be verified to bundle correctly in the
  first tooling step.

## ADR-012: React state management for high-frequency ticks + backend calls

- **Date:** 2026-11-28
- **Status:** Accepted (owner approved 2026-11-29)

### Context
The chain table can show hundreds of cells (e.g. 2 x window strikes x ~8
columns) updating several times per second. F5 requires that a tick does not
re-render the whole table (proved by a render-count test). Backend calls
(accounts, prefs) need caching, retries and loading/error states.

Registry check 2026-11-28: zustand 5.1.0 (2026-11-06, MIT, peer react >=18);
@reduxjs/toolkit 2.15.0 (2026-11-18, MIT) + react-redux (peer react ^18||^19);
jotai 3.0.2 (2026-11-09, MIT, peer react >=18); @tanstack/react-query 5.108.4
(2026-11-23, MIT, peer react ^18||^19).

### Options
1. **zustand** - one small store; components subscribe with selectors
   (`useStore(s => s.cells[key].oi)`), so only components whose selected value
   changed re-render; `setState` can be called from outside React (message
   handlers) without providers.
2. **Redux Toolkit** - also selector-based and well tooled, but more
   boilerplate (slices, actions, provider); every update goes through
   dispatch + reducer + all subscribed selectors; larger bundle.
3. **jotai** - atom per cell (atomFamily) gives very fine-grained updates, but
   thousands of atoms to create/clean when the strike window re-centers; v3 is
   a new major (Nov 2026).
Plus, for backend calls: **TanStack Query** vs hand-written fetch state.

### Decision
- **zustand** for market/UI state, with this pattern (the important part,
  whichever library):
  1. Store is a flat map keyed by `exchange:tradingsymbol` (not by row).
  2. The analytics worker sends only changed cells (ChainDelta, section 3.1 of
     SYSTEM_DESIGN.md), already coalesced per frame.
  3. Each cell component subscribes to exactly one value with a selector;
     rows are memoised; equality checks are shallow.
  4. Render-count test proves a single-cell tick re-renders only that cell.
- **TanStack Query** for backend calls only (not for ticks).

### Consequences
- Two small runtime dependencies; both MIT.
- Owner explanation: a zustand selector is like a JPA projection on one field
  plus an event listener that fires only when that field changes.

## ADR-013: Charts library

- **Date:** 2026-11-28
- **Status:** Accepted (owner approved 2026-11-29)

### Context
Charts needed (UI-05): OI by strike (CE vs PE bars), OI change by strike,
max-pain payout curve, intraday OI/PCR trend (time series), payoff diagram
(ADV-02). Most are **category (strike) axis** charts, not candlesticks.
Strict CSP: no eval, no remote code.

Registry check 2026-11-28:

| Candidate | Latest / last release | Licence | Attribution requirement |
|---|---|---|---|
| `lightweight-charts` (TradingView) | 5.3.0 / 2026-11-10 | Apache-2.0 | README: "This license requires specifying TradingView as the product creator. You shall add the attribution notice from the NOTICE file and a link to https://www.tradingview.com/ ..." The `attributionLogo` chart option satisfies the link requirement. |
| `@visx/*` (Airbnb) | 4.0.0 / 2026-06-11; peer react ^18\|\|^19 | MIT | Keep MIT licence text in third-party notices. |
| `echarts` (Apache) | 6.1.0 / 2026-05-19 | Apache-2.0 | Keep licence + NOTICE in distributed bundle. |

### Options
1. **Lightweight Charts** - excellent for time-series price charts; weak fit
   for strike-axis bar charts and payoff curves; attribution link required in
   the UI.
2. **visx** - low-level React + D3 building blocks; any chart shape (bars by
   strike, curves, payoff with shaded regions); SVG, small per-chart bundles,
   MIT; more code to write per chart.
3. **ECharts** - complete, many chart types out of the box, canvas, good
   performance; large bundle; Apache-2.0 NOTICE handling; React wrapper is a
   separate package.

### Decision
Option 2 (**visx**) for all first-release charts: the chart shapes are custom
and strike-based, React-native components fit ADR-012, and MIT has the lightest
obligations. Revisit Lightweight Charts only if candlestick/price charts are
added later (then the TradingView attribution notice + link becomes a release
checklist item).

### Consequences
- More chart code to write and test (component tests with fixtures).
- A third-party notices file lists visx (and D3 sub-packages) licences.

## ADR-014: IndexedDB wrapper

- **Date:** 2026-11-28
- **Status:** Accepted (owner approved 2026-11-29)

### Context
IndexedDB stores instruments (tens of thousands of rows per day, bulk
replace), OI snapshots and the paper journal (ADR-006). F4 requires versioned
migrations. Code runs in Web Workers, the offscreen document and UI pages.

Registry check 2026-11-28: `idb` 8.0.4 (2026-10-06, ISC); `dexie` 4.4.7
(2026-10-23, Apache-2.0).

### Options
1. **idb** - thin promise wrapper over the native API (same concepts:
   databases, object stores, transactions, `upgrade` callback for
   migrations); very small; typed schemas via TypeScript generics.
2. **Dexie** - higher-level: query builder, bulk helpers, live queries,
   declarative versioning; larger; more "magic" between our code and IndexedDB.
3. **Raw IndexedDB** - no dependency, but callback/event API is error-prone
   (transaction auto-commit pitfalls).

### Decision
Option 1 (**idb**). Our access patterns are simple (put/get by key, ranges by
date); explicit `upgrade(db, oldVersion)` migrations map directly to F4 and
are easy to test; smallest dependency.

### Consequences
- Bulk instrument load written as one transaction with batched puts inside the
  worker; performance measured in the instruments step (switch to Dexie via a
  new ADR only if too slow).

## ADR-015: JWT library (backend)

- **Date:** 2026-11-28
- **Status:** Accepted (owner approved 2026-11-29)

### Context
ADR-007 chose ES256 access tokens. We must issue and validate JWTs.
Maven Central check 2026-11-28: `com.nimbusds:nimbus-jose-jwt` latest 10.11
(updated 2026-11-27; used by Spring Security's JOSE module);
`io.jsonwebtoken:jjwt-api` latest 0.13.0 (2025-08-20).

### Options
1. **Spring Security OAuth2 Resource Server + `spring-security-oauth2-jose`
   (Nimbus)** - `JwtDecoder` validates signature/exp/iss/aud in the standard
   filter chain; `NimbusJwtEncoder` issues tokens; versions managed by the
   Spring Boot BOM.
2. **jjwt** - simple fluent API, but separate version management outside the
   BOM, custom filter needed for validation, slower release cadence.

### Decision
Option 1. Reasons: standard Spring Security integration (less custom security
code to review), BOM-managed versions (W8), algorithm allow-list configurable
(only ES256), active maintenance.

### Consequences
- Our backend is both issuer and resource server; key pair loaded from
  environment/secret store; `kid` for rotation (ADR-007).
- Tests: forged signature, `alg=none`, HS256, expired, wrong `iss`/`aud` rejected.

## ADR-016: MySQL primary key strategy

- **Date:** 2026-11-28
- **Status:** Accepted (owner approved 2026-11-29)

### Context
InnoDB stores rows in primary-key order (clustered index). Random keys (UUIDv4)
cause page splits and poor insert locality; every secondary index also stores
the primary key, so key size matters. Some ids appear in API responses (e.g.
session ids for "revoke this session", ACC-13) where sequential numbers would
leak counts and invite guessing (T-AUTH-07).

### Options
1. **BIGINT AUTO_INCREMENT everywhere** - best insert locality, 8 bytes,
   simplest JPA (`IDENTITY`); but sequential ids exposed in the API.
2. **UUIDv7 in BINARY(16) everywhere** - time-ordered, so inserts are mostly
   append-only (good locality, unlike UUIDv4); not guessable; generated in the
   app; 16 bytes in every index; harder to read in SQL; JDK 21 has no built-in
   UUIDv7 generator (NOT VERIFIED - check before use).
3. **Hybrid**: BIGINT AUTO_INCREMENT internal primary key + UUIDv7
   `public_id BINARY(16) UNIQUE` only on tables whose ids leave the backend.

### Decision
Option 3. Internal joins and foreign keys use BIGINT (best InnoDB locality,
familiar to the owner); API exposes only `public_id` (UUIDv7, time-ordered so
its unique index also inserts in order). Tables without exposed ids (consent,
security events, token hashes) have no `public_id`.

### Consequences
- One extra unique index on exposed tables; mapping public_id -> id in the
  repository layer; DTOs never contain the BIGINT id.
- UUIDv7 generator: small in-house implementation with tests, or a library via
  W8 (e.g. `com.github.f4b6a3:uuid-creator` 6.1.1, last release 2025-04-13) -
  decided in the persistence foundation step.

## ADR-017: Email delivery

- **Date:** 2026-11-28
- **Status:** Accepted for architecture; production provider: Google SMTP (owner, U-9, 2026-11-29; credentials later, dummy until then)

### Context
Transactional emails only (verification, reset, email change, security
alerts). Users are in India. Local development must never send real email.
Web search 2026-11-28 (vendor/blog sources, not verified on vendor pricing pages):
- Amazon SES: about USD 0.10 per 1,000 emails; Mumbai region (ap-south-1) available; reportedly new bundled plans from 2026-07-21.
- Zoho ZeptoMail (Indian vendor): about USD 2.50 per 10,000 emails (credits); transactional-only service.
- Postmark: about USD 15/month for 10,000; strong deliverability reputation (vendor and comparison claims).
- SendGrid: about USD 19.95/month for 50,000.
Docker Hub: `axllent/mailpit` latest tag v1.34 (2026-11-17).

### Options
1. **spring-boot-starter-mail over SMTP + provider chosen by config** - any
   provider with SMTP works; switching provider is a config change.
2. Provider-specific HTTP API SDK - richer features (webhooks for bounces)
   but vendor lock-in and an extra dependency.
Local: **Mailpit** (catches all mail, web UI) vs a real test inbox.

### Decision
- Option 1 (spring-boot-starter-mail, SMTP) for all environments.
- **Mailpit** (pinned image tag) in docker-compose for local dev and
  integration tests.
- Production provider: recommend **Amazon SES (ap-south-1)** if the backend is
  hosted on AWS (U-11), otherwise **Zoho ZeptoMail**; both are low cost and
  transactional-focused. Final choice after a test send to Gmail/Outlook/Indian
  ISP inboxes and checking current pricing pages (U-9).

### Consequences
- SPF, DKIM, DMARC set up on the sending domain (T-MAIL-04).
- Bounce/complaint handling via provider webhook can be added later (new ADR).

## ADR-018: Rate limiting

- **Date:** 2026-11-28
- **Status:** Accepted (owner approved 2026-11-29)

### Context
B4 requires rate limiting on all auth endpoints. Maven Central check
2026-11-28: `com.bucket4j:bucket4j_jdk17-core` 8.23.0 (updated 2026-11-22);
the older `com.bucket4j:bucket4j-core` artifact stopped at 8.10.1 (2024-04-18),
so the JDK17+ artifact is the maintained one.

### Options
1. **Bucket4j in-process** - token buckets in memory per key (IP, email,
   account), bounded cache with expiry; no extra infrastructure.
2. **Bucket4j with a distributed backend (e.g. Redis)** - shared limits across
   instances; needs Redis to run, secure and monitor.
3. Rate limiting only at a reverse proxy / API gateway - coarse (per IP), no
   per-account limits.

### Decision
Option 1 while the backend runs as a single instance. Limits come from config
(A5). Keys: per IP and per normalised email/account for login, register,
forgot-password, resend, refresh.

### Consequences / upgrade path
1. Trigger: more than one backend instance (or zero-downtime deploys with two
   overlapping instances).
2. Then: switch Bucket4j's `ProxyManager` to a shared backend - Redis
   (Lettuce/Redisson integrations) or a database-backed proxy manager if
   avoiding Redis (availability for MySQL NOT VERIFIED - check then).
3. Optionally add coarse per-IP limits at the reverse proxy as a first line.
4. Limits are lost on restart in option 1 - acceptable (short windows).

## ADR-019: Extension storage of backend tokens

- **Date:** 2026-11-28
- **Status:** Accepted (owner, Step 1.2 prompt)

### Context
U-19: where the extension keeps the backend access and refresh tokens.
The service worker can be killed at any time; users expect to stay signed in
after a browser restart.

### Options
1. Access token in memory + storage.session; refresh token in storage.local (plain).
2. Both in storage.session only - user must sign in after every browser restart.
3. Refresh token encrypted with the Kite vault key - only works for users who
   created a vault and unlocked it; account is optional and independent (ADR-003).

### Decision
Option 1 (specified by the owner in Step 1.2).

### Consequences
- Residual risk: refresh token is on disk in the browser profile, readable by
  malware or anyone copying the profile (not by websites or other extensions).
- Mitigations (AUTH_DESIGN.md section 6): rotation on every refresh with reuse
  detection, 7-day idle and 30-day absolute family lifetime, sessions screen and
  logout-all, re-authentication for sensitive actions, security emails.
- Option 3 may be added later as an opt-in hardening (new ADR).

## ADR-020: Load-test tool for backend auth endpoints

- **Date:** 2026-11-29
- **Status:** Rejected 2026-11-29 (owner: load testing will be done manually by the owner)

### Context
TEST_STRATEGY.md requires a basic load test for auth endpoints (login,
refresh, register, `/me`) to prove latency, no 5xx and that rate limits answer
429 under load. The owner is a Java/Spring developer; tests should be
reviewable like code.

### Options
1. **Gatling** - Java/Scala DSL, Maven plugin, scenarios as code, HTML reports.
2. **k6** - JavaScript scenarios, single Go binary, light; a second language for backend tests; licence (AGPL-3.0) to check under W8.
3. **Apache JMeter** - mature, GUI; XML plans are hard to review in pull requests.

### Decision
Proposed: option 1 (Gatling). Exact version and licence confirmed under W8 at
the first load-test step (2.5). Runs nightly/on demand, not per PR.

### Consequences
- `backend/src/gatling/` scenarios; `backend-load.yml` workflow.
- If rejected, k6 is the fallback; TEST_STRATEGY 2.6 criteria stay the same.

## ADR-021: Product scope - personal use only

- **Date:** 2026-11-29
- **Status:** Accepted (owner, answer to D7)

### Context
D7 asked whether SEBI rules (research-analyst definitions, finfluencer rules,
30-day education price-data lag) allow a public tool showing live data and a
market-stance reading. The owner answered: "which is legal for personal use
only - do that".

### Options
1. Public distribution (Chrome Web Store listing) - needs legal review of D7.
2. **Personal use only** - the owner runs the extension for their own Kite account.

### Decision
Option 2. The agent draws no legal conclusion; this records the owner's scope choice.

### Consequences
- Roadmap 14.5 (public store submission) is replaced by private/unlisted or
  load-unpacked distribution for the owner; any wider release needs a new ADR and D7 legal review.
- Educational, non-advice wording (A4) and disclaimers stay unchanged - CLAUDE.md is not changed.
- The backend still supports accounts (personal use may still use sync across browsers).

## ADR-022: No order hand-off to Kite

- **Date:** 2026-11-29
- **Status:** Accepted (owner, answer 14: "do not run the trade")

### Context
UI-11 planned Buy/Sell buttons that open Kite's offsite basket for the user to confirm (A3-compliant).

### Decision
Dropped. The product does not open Kite's order window or build baskets.

### Consequences
- UI-11, KITE_INTEGRATION_DESIGN section 7, K11, `order.handoff.*` messages, the hand-off page, the payoff-builder hand-off and roadmap step 8.5 are removed from scope.
- The "Offsite orders" page no longer needs to be pasted.
- Owner's "just suggest the strike price" is open (U-38): showing or copying a strike/tradingsymbol is fine; recommending a strike to trade conflicts with A4.

## ADR-023: AI strike/trade recommendations (changes CLAUDE.md A4)

- **Date:** 2026-11-29
- **Status:** Accepted (owner: "change rule because I need the recommendation from the AI")

### Context
A4 banned buy/sell recommendations everywhere. The owner wants the AI to
recommend strikes. The product is for personal use only (ADR-021); orders are
still never placed by the product (A3).

### Options
1. Keep A4 - AI explains only; user copies strike/symbol (U-38 option a).
2. **Opt-in AI recommendations** with mandatory labelling, data time,
   assumptions and risk, rule-based analytics stay descriptive.
3. Recommendations everywhere (analytics + AI) - rejected: mixes the
   deterministic engine with opinions and removes the user's control.

### Decision
Option 2; CLAUDE.md A4 rewritten accordingly (2026-11-29). Option 1's
"show/copy strike" (U-38 a) is also built.

### Consequences
- AI_DESIGN needs a revision before Phase 10: new "recommend" template and
  output schema (strike, side, reasoning, assumptions, max loss, invalidation
  level, dataAsOf), switch + one-time acknowledgement in Settings (off by
  default), system rules split (explain mode vs recommend mode), guard (D8
  warn) applies to explain mode only, risk text under every suggestion.
- ANALYTICS_DESIGN (stance) is unchanged - still descriptive.
- Disclaimer text (LEG-01) must say suggestions are AI-generated, may be
  wrong, and the user alone decides and places any trade in Kite.
- Any wider (non-personal) release would need this ADR and D7 re-opened.

## ADR-024: pnpm workspaces for the frontend monorepo

- **Date:** 2026-11-29
- **Status:** Accepted (owner's Step 2.1 asked for pnpm workspaces with justification)

### Context
The frontend branch holds `extension/`, `packages/analytics/`, `packages/shared/`.
IMPLEMENTATION_PLAN had assumed npm workspaces.

### Options
1. **pnpm workspaces** - content-addressed store; strict `node_modules` (a
   package can only import what it declares, which catches missing
   dependencies early); lifecycle scripts of dependencies are blocked unless
   allowed (supply-chain safety); fast; one lockfile.
2. npm workspaces - no extra tool; flat `node_modules` lets packages use
   undeclared dependencies by accident; install scripts run by default.
3. Yarn 4 (Berry) - Plug'n'Play changes module resolution; more tooling friction with Vite/CRXJS.

### Decision
Option 1, pnpm 12.21.0 pinned in `packageManager` and `engines`, used via
Corepack; `save-exact` and `engine-strict` in `.npmrc`; lockfile committed and
installed with `--frozen-lockfile` in CI. TypeScript pinned to 6.0.3 because
typescript-eslint 8.72.2 does not support TypeScript 7.

### Consequences
- Developers run `corepack enable` once (README); otherwise a global pnpm of
  another version is rejected by `engine-strict` (seen and fixed in Step 2.1).
- IMPLEMENTATION_PLAN references to npm workspaces / package-lock are superseded.

## ADR-025: Spotless (google-java-format) instead of Checkstyle

- **Date:** 2026-11-29
- **Status:** Accepted (owner's Step 2.1: "Checkstyle or Spotless - pick in ADR")

### Options
1. **Spotless + google-java-format** - formats automatically (`spotless:apply`)
   and fails `verify` on drift; no style debates in review; also sorts the POM.
2. Checkstyle - reports violations but does not fix them; rule set to maintain.
3. Both - more overhead than value at this size.

### Decision
Option 1: spotless-maven-plugin 3.11.0, google-java-format 1.37.0 (GOOGLE
style), unused-import removal, import order, sortPom; `check` bound to `verify`.

### Consequences
- Run `./mvnw spotless:apply` before committing Java.
- Checkstyle can be added later for non-format rules (e.g. banned APIs) if needed.

## ADR-026: gitleaks pre-commit hook

- **Date:** 2026-11-29
- **Status:** Accepted (owner's Step 2.1: "gitleaks (or equivalent) pre-commit hook")

### Decision
gitleaks 8.30.1, installed by `scripts/install-gitleaks.sh` with a pinned
SHA-256; versioned hook `scripts/hooks/pre-commit` enabled via
`scripts/install-hooks.sh` (`core.hooksPath`); the hook **blocks** the commit if
gitleaks is missing or finds a leak. No Python/Node hook framework is needed,
so the hook works the same on both branches.

### Consequences
- CI will also run gitleaks on every push (CI step).
- Finding (Step 2.1): two `generic-api-key` hits exist in another project's
  branch of this repository (`claude/ecommerce-modular-monolith-adli2f`,
  commits 5532221 and da6b930); `frontend` and `backend` histories are clean.

## ADR-027: Step 2.2 extension skeleton choices

- **Date:** 2026-11-29
- **Status:** Accepted (agent, within the owner's Step 2.2)

### Decisions
1. **Kite content script wired but off by default.** The owner's Step 2.2 asked for an
   empty content script and a kite.zerodha.com host permission; ADR-008 (owner) says no
   Kite-page content script in the first release. Both are honoured: the script is built
   and added to the manifest only with `OCL_KITE_CONTENT_SCRIPT=1`. Making it default
   needs the owner to revisit ADR-008.
2. **`alarms` permission added** (owner's expected list): the service worker must wake at
   fixed times (06:00 expiry, instruments load, auto-lock, clean-up) even when no page is
   open. Supersedes the "offscreen `setTimeout`, no alarms permission" notes in
   KITE_INTEGRATION_DESIGN 2.3 and DATA_DESIGN 3.7.
3. **Stable extension ID** via a committed public key (`extension/config/dev-extension-key.pub.b64`,
   ID `meifdjhfogjajeieamkoadpeigcaglpp`), kept in production builds for personal use
   (ADR-021); `OCL_OMIT_KEY=1` for a store upload.
4. **Offscreen ready handshake.** The offscreen page sends `offscreen.ready` once its
   listener is registered; the service worker waits for it (5 s timeout) after
   `createDocument` before forwarding messages. Found in Step 2.2: without it the first
   message can arrive before the listener exists ("Receiving end does not exist").
5. **CRXJS dev mode** needs a small dev-only Vite plugin that writes a loader page for the
   offscreen document (CRXJS only writes loaders for pages named in the manifest), and an
   explicit HMR port. Production uses `build.rolldownOptions.input` for the offscreen page
   (Vite 8 deprecates `rollupOptions`).
6. **E2E coverage of hidden contexts.** Playwright does not expose the offscreen document
   and its worker as pages; the test attaches to them through the DevTools protocol, and
   two control tests prove error capture works for the offscreen page and the service worker.

## ADR-028: Step 2.3 core library choices

- **Date:** 2026-11-29
- **Status:** Accepted (agent, within the owner's Step 2.3) - owner may revisit

### Context
Step 2.3 asked for a typed message bus, a redacting logger, an IndexedDB wrapper, a
typed chrome.storage wrapper, the vault module and an AppError standard, with tests,
and "no non-UI module imports React or touches the DOM".

### Options and decisions
1. **Where the code lives.** Options: (a) the IMPLEMENTATION_PLAN 4.0c paths
   (`extension/src/shared/{bus,logger,storage}`, `background/vault`); (b) pure parts in
   `packages/shared`, chrome-dependent parts in a new `extension/src/core/`.
   **Chosen (b):** `packages/shared` = AppError, logger + redaction, bus contracts (no
   chrome, no DOM; usable in workers and tests); `extension/src/core/{bus,storage,idb,vault}`
   = transport and storage. `extension/src/shared` keeps mixing UI helpers (React hooks,
   CSS), so a separate `core` folder gives a clear boundary that tools can enforce:
   `core` is type-checked with `lib: WebWorker` (no DOM types), ESLint forbids React
   imports and `window`/`document` in all non-UI folders, and a unit test scans them.
2. **Vault check value (`vault.meta`).** Options: (a) only per-slot blobs as in
   DATA_DESIGN 4.2 - unlock would need an existing Kite slot to test the passphrase;
   (b) a `vault.meta` record with the KDF parameters and an AES-GCM encrypted constant.
   **Chosen (b):** a vault can exist before any key is entered, the passphrase is proven
   without touching a slot, and a slot that then fails its auth tag is reported as
   `VAULT_CORRUPT` (tampering) instead of "wrong passphrase". Slots keep the documented
   `{v, kdf, iv, ct}` shape; their `kdf` must equal `vault.meta.kdf`. One salt per vault;
   a new salt on every passphrase change and iteration upgrade.
3. **Session key.** As designed (DATA_DESIGN 4.1): raw key bytes in `storage.session`,
   re-imported as a non-extractable `CryptoKey` on each use. The alternative (key only in
   offscreen-document memory, T-VLT-05) stays open for Step 4.1.
4. **Passphrase normalisation:** NFKC before PBKDF2 and for the length rule (same style as
   AUTH_DESIGN 2), so the same passphrase typed on another keyboard/IME unlocks.
5. **Test-only low iteration count.** The production config schema refuses < 600,000;
   tests get a low count only through `extension/test/fakes/vaultConfig.fake.ts`
   (marker `OCL_TEST_ONLY_7f3c`), and one test runs the real 600,000 (TEST_STRATEGY 3.1).
6. **Invalid stored values are not dropped.** `chrome.storage` reads that fail their schema
   raise `STORAGE_INVALID_VALUE` and keep the value (silently dropping a vault blob would
   destroy the user's keys). IndexedDB reads raise `DB_INVALID_RECORD`; callers of cache
   stores may then reload (DATA_DESIGN 3).
7. **Wire error shape** gains optional `details` (`AppError.safeDetails`, e.g.
   `VAULT_WAIT {until}`), redacted again on serialisation; `cause` never crosses contexts.
8. **Over-redaction accepted:** the logger masks any key containing `token` (so
   `instrumentToken` is masked too) - safer than an allow-list; revisit if it hurts debugging.

### Consequences
- The Step 2.2 ping still uses its own schemas and `extension/src/shared/sender.ts`; moving
  it onto the bus (and removing the older sender helper) needs owner approval (W5).
- `vault.meta` added to DATA_DESIGN 4.2; API_CONTRACTS 5.1 error shape updated.
- Vault reset in Step 4.x must also clear `kite.session` / `kite.status` (KITE 2.5);
  `wipe()` clears only the vault's own keys.

## ADR-029: Step 2.4 backend skeleton choices

- **Date:** 2026-11-29
- **Status:** Accepted (agent, within the owner's Step 2.4) - owner may revisit

### Decisions
1. **Base package** `com.theuns.optionchain` (owner, U-37) instead of the step text's
   placeholder `com.<owner>.optionsapp`; sub-packages exactly as the step lists: `config`,
   `web` (`controller`, `advice`, `problem`), `service`, `repo`, `domain`, `security`, `email`, `common`.
2. **JSON logs:** logstash-logback-encoder 8.1 with our own `SensitiveFieldMasker` (key names,
   any depth, case-insensitive) and `SensitiveValueMasker` (credential shapes in every string,
   incl. message and stack trace) in `MaskingJsonGeneratorDecorator`. Rejected: Boot's built-in
   structured logging (no masking hook for nested fields / MDC). `local` profile logs readable
   text through a `%redactedMsg` converter. Same rules as the extension logger.
3. **Readiness path:** Spring's standard probe paths `/actuator/health/liveness` and
   `/actuator/health/readiness` (the step wrote `/actuator/readiness`); readiness group =
   `readinessState` + `db`. Details never shown; only `health` is exposed; mail health off.
4. **Problem catalogue additions** (slugs may only be added): `forbidden` (403),
   `method-not-allowed` (405), `not-acceptable` (406), for framework-level errors that had no slug.
   `/error` is replaced by a problem+json controller.
5. **Deny by default:** anonymous requests to denied routes get 401 `unauthorized` (entry point);
   `/api/v1/auth/**` is open and answers 404 `not-found` until controllers exist. springdoc's
   `/v3/api-docs` is enabled only in `local` and is still denied by security - exposing it is a
   later decision.
6. **Required settings** validated at startup (`AppProperties`, `@Validated`): `app.api-base-url`
   (absolute http(s)), `app.cors.allowed-origins` (only `chrome-extension://<32 a-p>`),
   `app.cors.max-age`, `app.mail.from`. JWT/TOTP keys are not required yet (added with login).
7. **Integration tests** are `*IT.java` in `src/test/java`, run by failsafe in `verify` (no
   separate `src/it` source root -> no extra plugin). They need Docker and **fail** without it
   (no silent skip); `-DskipITs` skips them explicitly.
8. **MySQL test image `mysql:8.4.11`** (W8 two-week rule) instead of 8.4.13 in ADR-010;
   docker-compose must use the same tag.
9. **google-java-format 1.36.0** replaces 1.37.0 (incompatible with Spotless 3.11.0), plus
   `backend/.mvn/jvm.config` exports for JDK 21 - a latent Step 2.1 defect found now.
10. **V1 file name** `V1__baseline.sql` (owner's step) instead of DATA_DESIGN's planned
    `V1__baseline_conventions.sql`; content: conventions comment + `SELECT 1`.

## ADR-030: Step 2.5 local development environment

- **Date:** 2026-11-29
- **Status:** Superseded in part by ADR-045; retained as the historical Step 2.5 decision.

### Decisions
1. **Seed needs a users table early.** Options: (1) create `V2__create_users.sql` now with the
   exact DATA_DESIGN 1.3 DDL + an Argon2id-hashed dev user; (2) same table, user without a
   password; (3) defer the seed. **Owner chose (1).** BouncyCastle is added in test scope only
   (the hash was generated with Spring Security's `Argon2PasswordEncoder`, AUTH_DESIGN 0 parameters,
   and `LocalSeedTest` proves it matches). Consents move to V3.
2. **Seed mechanism:** a Flyway `afterMigrate` callback (idempotent upsert, editable, not
   checksummed) in `backend/src/local-seed/db`, referenced as `filesystem:` location only by
   `application-local.yml` and the flyway-maven-plugin - so it is **not in the jar**.
   `LocalSeedGuard` (a `FlywayConfigurationCustomizer`) aborts start-up before migrate if the
   seed location appears without `local` or with `prod`. Rejected: versioned seed migration
   (would sit in schema history and need renumbering), `R__` script (DATA_DESIGN 2.3 forbids data),
   Java `ApplicationRunner` (needs the password encoder bean that comes with registration).
3. **docker-compose** in `backend/` (backend branch): `mysql:8.4.11` (same tag as the tests)
   with utf8mb4 / `utf8mb4_0900_ai_ci` / UTC server defaults and a healthcheck that logs in as the
   app user; `axllent/mailpit:v1.33.1` with `readyz` healthcheck. Ports bound to 127.0.0.1 only.
   No Redis (no ADR requires it - ADR-018 is in-process).
4. **Task runner:** one root `Makefile`, identical on both branches, finds the other checkout
   (`../rp-frontend`, `../rp-backend`) or takes `FE_DIR` / `BE_DIR`. Windows: WSL2/Git Bash, or the
   raw-command table in LOCAL_SETUP.md. Rejected: package scripts (cannot reach the backend branch's
   Maven project), a second runner such as `just` (extra tool).
5. **`migrate`** = flyway-maven-plugin (version from the Boot BOM) against the local database incl.
   the seed, with local defaults overridable via `-Dlocal.db.*`; never bound to the build.

## ADR-031: Step 2.6 CI pipeline

- **Date:** 2026-11-29
- **Status:** Accepted (agent, within the owner's Step 2.6) - platform needs owner confirmation (D10)

### Decisions
1. **Platform GitHub Actions.** The step says "per D10", but no D10 exists in the docs; the code
   is on GitHub and TEST_STRATEGY 6 already planned Actions. Alternatives (GitLab CI, Jenkins)
   would need a mirror or a server.
2. **Three workflow files, identical on both branches**, scoped by branch filters - `.github/`
   joins the shared-file list (like `docs/`, `Makefile`).
3. **Maven scan: OWASP dependency-check** (no account) rather than Snyk (token, third-party
   upload of the dependency list). Needs an `NVD_API_KEY` secret for usable speed. OSS Index
   analyzer off (needs an account); test scope skipped (not shipped).
4. **JS scan: `pnpm audit --json`** (same npm advisory data as `npm audit`, works with the pnpm
   lockfile) filtered by `scripts/audit-js.mjs` (not `--ignore`, which persists ignores into
   pnpm-workspace.yaml), which enforces reviewed, expiring suppressions in
   `audit-suppressions.json` (frontend-only files, like `scan-bundle.mjs`).
5. **Suppressions expire** (max 90 days) on both sides; expiry re-fails the build (docs/CI.md 4).
6. **CI never skips the Testcontainers ITs** (`-DskipITs` is local-only); the verify job checks
   `docker info` first.

## ADR-032: Step 2.7 foundation review - findings and dispositions

- **Date:** 2026-11-29
- **Status:** Accepted (agent; owner approval needed before Phase 3)

### Context
Owner's Step 2.7: review all Phase 2 output, confirm A1 cannot be violated yet, prove the bundle
scan catches a planted mock marker, fix High issues. "U2-style" is not defined in the docs; the
review was run as a severity-ranked review against CLAUDE.md (A, W, B, F rules), correctness,
security, tests and doc consistency, by two independent reviewers (frontend; backend + CI) plus
the agent's own checks. Every finding was re-verified before action.

### Fixed (High)
- Backend: ApplicationIT exact health body (would fail: root health lists `groups`); LocalSeedIT
  expected DataIntegrityViolationException (MySQL CHECK = 3819/HY000 is not mapped) - both would
  have failed on the first CI run.
- Frontend: redaction missed secrets in JSON text (`"access_token":"..."`) and prefixed/suffixed
  names (newPassword, client_secret, request_token, enctoken, totp_code, Basic auth) - fixed on
  BOTH sides (same rule), tests per case; ESLint `chrome.storage.sync` ban matched nothing -
  `no-restricted-syntax` selectors added (verified catching dot and computed access).

### Fixed (Medium / Low, cheap and security-relevant)
- Local seed could reach a non-local database via Maven/Flyway overrides: the seed now first reads
  `local_dev.marker`, created only by the docker-compose init script (separate schema so Flyway
  still sees an empty `optionchain`); fails loudly elsewhere. Seed uses row alias instead of
  deprecated `VALUES()`.
- Migration-edit gate (B3) did not exist: `scripts/check-migrations.sh` in backend CI.
- Bundle scan gaps: any `/orders` path (A3), `Function(` without `new`, computed `['sync']`,
  mock hosts, all text files scanned. Found a real hit: zod 4's CSP feature probe - allowed as a
  documented exact-snippet exception.
- Offscreen sender check accepted any own page without a tab (side panel, popup) - now the strict
  core check; this exposed that offscreen documents have no `chrome.runtime.getManifest` -> the
  sender policy falls back to the built service-worker name, pinned by the e2e manifest test.
- Offscreen creation race (await an in-progress creation first). Vault operations serialised
  (parallel unlocks skipped the wait / lost failures; changePassphrase vs putSecret);
  removeSecret needs an unlocked vault; wait-test claim now asserted.
- V2 (not yet merged): `status` uses `ascii_bin` (case-sensitive CHECK), REVERSE comment.
- Local text logs redact stack traces (`%redactedEx`); default in-memory user removed; `make migrate`
  shows `flyway:info`; A1 guard requires record DTO request bodies; doc mismatches fixed
  (AUTH_DESIGN headers/config key, alarms supersession, TEST_STRATEGY CI row, LOCAL_SETUP health
  body, gitleaks on macOS/Windows, DATA_DESIGN V3 numbering, CI cache comment).

### Deferred (with reason)
- `/api/v1/auth/**` permitAll for all methods - tighten to the public POST list when the first auth
  endpoints land (needs the real paths; the web-slice tests use this prefix today).
- HSTS behind a TLS-terminating proxy (`server.forward-headers-strategy`) - depends on hosting (U-11).
- E2E can run against a stale `dist/` (`make e2e` builds first; CI has no e2e yet).
- OI snapshot zod refinements (array lengths, ascending strikes) - with the snapshot step (6.4).
- Iteration upgrade blocks unlock if one slot is corrupt - handle with the vault handlers (4.1).
- Over-redaction of `instrumentToken` (accepted, ADR-028); `GET /error` directly returns 500 (harmless).

## ADR-033: Step 3.1 auth schema and repositories

- **Date:** 2026-11-29
- **Status:** Accepted (agent, within the owner's Step 3.1)

### Decisions
1. **Tables:** consents, email_verification_tokens, password_reset_tokens, refresh_tokens,
   security_events (users exists since V2). `user_identities`, `totp_secrets`, `recovery_codes`,
   `mfa_challenges` are **not** created: D2/D3 are not recorded as approved and U-6 says Google
   sign-in and TOTP come later.
2. **One migration per table** (V3-V7), exact DATA_DESIGN DDL, each with a `-- REVERSE:` comment;
   enum-like CHECK columns use `ascii_bin` (case-sensitive, same rule as users.status).
3. **Mappings checked against Hibernate's validator logic** (read from hibernate-core 6.6.53 and
   Connector/J 9.7.0 bytecode because no database is available to the agent): `INT UNSIGNED` is
   reported as `Types.INTEGER`, so `users.token_version` maps to `int` (a `long` would fail
   `ddl-auto: validate`); `BIGINT UNSIGNED` = `Types.BIGINT` (Long ids); token hashes mapped as
   `CHAR`; UUIDs as `BINARY(16)`; IPs as `VARBINARY`; enums STRING (accepted against VARCHAR);
   metadata `JSON` (Map via Jackson).
4. **Repositories:** auth-critical statements are explicit JPQL (B2) - user by normalised email /
   public id, token by hash (`PESSIMISTIC_WRITE` = `SELECT ... FOR UPDATE` for refresh rotation),
   family / all-sessions revocation, supersede older unused tokens, purge by expiry.
   `ConsentRepository` and `SecurityEventRepository` extend `Repository` (insert + read only, no
   update/delete methods) and their entities are `@Immutable` (append-only). Security events use
   keyset pagination on `(created_at, id)`. Entities refuse non-hex token hashes (a raw token can
   never be stored by mistake) and secret-looking metadata keys.
5. **Tests:** `@DataJpaTest` + Testcontainers MySQL 8.4.11 per repository (lookups, uniqueness,
   CHECKs, FKs, EXPLAIN-proven index use), a real two-transaction row-lock test, a cascade-delete
   test, information_schema checks (all FKs CASCADE/RESTRICT, all time columns DATETIME(6)), and
   database-free domain-rule unit tests.

## ADR-034: Step 3.2 register and email verification

- **Date:** 2026-11-29
- **Status:** Accepted (agent, within the owner's Step 3.2)

### Decisions
1. **Anti-enumeration:** new / existing-unverified / existing-verified all return `202
   {"status":"CHECK_EMAIL"}`, all run exactly **one** Argon2 hash (proved deterministically by a
   unit test counting `encode` calls; statistically by an IT comparing median times), and all mail
   is sent **asynchronously after commit** (`@TransactionalEventListener(AFTER_COMMIT)` + `@Async`
   executor with MDC propagation). A concurrent duplicate insert (unique key) also returns 202.
2. **Mail:** `EmailService` port + `SmtpEmailService` (JavaMailSender); templates are plain
   `.html` + `.txt` files with `{{placeholder}}` and HTML escaping - no template engine dependency.
   Link base from `app.api-base-url`, token in the URL fragment. Locally SMTP = Mailpit.
3. **Landing page** `/app/verify-email` (static HTML + JS, own filter chain with a strict page CSP:
   self script, self connect, no framing, no referrer) is included because the mail link must work;
   it posts the token only when the user presses Confirm (AUTH_DESIGN 3).
4. **Reused token fails** (`400 token-invalid`), as the owner's Step 3.2 tests require; AUTH_DESIGN's
   idempotent re-use `[TA]` is not implemented. Unknown / expired / superseded / used share one message.
5. **Security chain:** the `/api/v1/auth/**` wildcard is gone (ADR-032 deferral closed); exactly
   register, verify-email and resend-verification are public POSTs. `anyRequest()` changed from
   `denyAll()` to `authenticated()` - with no authentication mechanism yet this still refuses
   everyone, and protects all non-public routes once JWT arrives.
6. **Rate limits** (Bucket4j + bounded Caffeine cache): register per IP, per normalised email
   (shared by register and resend - and later forgot-password), resend per IP, verify per IP;
   values from config (AUTH_DESIGN 12 defaults); 429 + `Retry-After`. Client IP = socket address
   unless it is a configured trusted proxy (then right-most untrusted X-Forwarded-For hop).
7. **Password policy:** NFKC, 12..128 code points, no composition rules, deny-list
   (case-insensitive), not containing the email local part (>= 3 chars); codes
   `PASSWORD_TOO_SHORT|TOO_LONG|COMMON|CONTAINS_EMAIL` in `errors[]`. The deny-list source is a
   proposal for U-28 (SecLists, MIT) - see DEPENDENCIES. Startup fails if the list is missing/empty.
8. **Required config added:** `app.legal.terms-version` / `privacy-version` (`TERMS_VERSION`,
   `PRIVACY_VERSION`); `app.auth.*` defaults in application.yml; `TRUSTED_PROXIES` optional.
9. **UUIDv7** in-house (`common/id/UuidV7`, RFC 9562 layout) for public ids (ADR-016 follow-up).


## ADR-035: Step 3.3 login, JWT, refresh rotation, logout

Status: Accepted (agent, within owner Step 3.3). Date: 2026-11-29.

Context: owner Step 3.3 (login with uniform errors, lockout, short-TTL JWT with `kid`, rotating
opaque refresh tokens with reuse detection, logout, logout-all, `GET /me`). AUTH_DESIGN 5, 12, 14.

Decisions:
1. **Results, not exceptions, from the services** (`AuthResults` sealed types). The controller maps
   them to problem+json. Reason: the security event, the family revocation on reuse and the lockout
   bookkeeping must **commit** even when the answer is 401/403/429; throwing would roll them back.
2. **Login uniformity:** unknown email and wrong password both run exactly one Argon2 check (a
   dummy hash made at startup for unknown emails) and return the same `401 invalid-credentials`.
   `403 email-not-verified` is returned only after the correct password (no enumeration without
   the password). `LOGIN_FAILED` events only for existing accounts (events need a user row).
3. **Limits:** per IP (`login-per-ip`, Bucket4j, 429 + Retry-After) and per account = progressive
   lockout keyed by the normalised email (also for unknown emails, so lockout does not reveal
   existence): 5 free failures, then waits 1, 5, 15, 60 min (last repeats), window 24 h, reset on
   success. `ACCOUNT_LOCKED_TEMPORARILY` event + notice mail once per lock start. While locked even
   the right password gets 429. State is **in memory** (bounded Caffeine) - single instance today
   (ADR-018); move to a shared store when scaling out.
4. **Access token:** ES256, header `kid` + `typ: at+jwt`, claims iss, aud, sub (public id), iat,
   exp, jti (UUIDv7), ver, amr, auth_time; TTL 15 min, skew 30 s. Keys: JWK set from `JWT_KEYS` +
   `JWT_ACTIVE_KID`; verify-only keys allowed; rotation in docs/RUNBOOK.md 2 with
   `scripts/generate-jwt-key.sh`. A throw-away key is generated only when
   `ephemeral-key-allowed` is true (`local`, `test` profiles); production fails fast without keys.
   Decoder: Nimbus with an ES256-only key selector by kid, `typ` must be `at+jwt` (no alg none / HS256
   / key confusion), validators exp-present, timestamps, iss, aud, and `ver` == current
   `token_version` (Caffeine cache 30 s; 0 in tests). Unknown subject = invalid.
5. **Refresh token:** `rt_` + 32 random bytes base64url; only SHA-256 stored; rotation in one
   transaction with `SELECT ... FOR UPDATE`; new expiry = min(now + 7 d idle, family start + 30 d).
   **Reuse = a token that was already rotated** -> whole family revoked (`REUSE`),
   `REFRESH_TOKEN_REUSE` event, "signed out a device" mail. A token revoked by logout or expired is
   plain `401 refresh-token-invalid` (no alarm for stale clients). Max 20 active families per user
   (oldest revoked, `FAMILY_LIMIT`). Refresh also rate-limited per IP and per family.
6. **Logout** revokes the presented family only if it belongs to the caller (else silent 204);
   **logout-all** revokes every family and increments `token_version`, so all access tokens fail
   within the `ver` cache TTL.
7. **401 for a bad/expired access token** uses our `unauthorized` problem+json (entry point) with
   no `WWW-Authenticate` error details - clients refresh on any 401 from a protected route.
8. **Not in this step:** MFA branch of login (`mfa_required`, U-6), Google login, session list /
   revoke-one-session endpoints, password reset (later Phase 3 steps). `linkedProviders` in
   `GET /me` is always `[]` until Google sign-in exists.
9. Dependency: `spring-boot-starter-oauth2-resource-server` (Boot BOM; Nimbus JOSE+JWT 9.37.4).

## ADR-036: Step 3.4 forgot/reset/change password, change email

Status: Accepted (agent, within owner Step 3.4). Date: 2026-11-29.

Context: owner Step 3.4; AUTH_DESIGN 7, 14.2, 14.3, 15.4, 15.5. No migration needed (V4/V5 from
Step 3.1 already hold CHANGE_EMAIL tokens with `new_email`, and reset tokens).

Decisions:
1. **Forgot password** always answers `202 CHECK_EMAIL`; limits per IP (10/h) and per normalised
   email (3/h, shared with register/resend). A token is created only for an existing account
   (verified or not); both paths generate a token (same CPU work) and mail is async after commit.
   The remaining difference (two small inserts) is not hidden further - documented, no timing IT.
2. **Reset token:** 32 bytes, SHA-256 stored, **60 min** (owner range 30-60), single use, a newer
   request supersedes older links, `SELECT ... FOR UPDATE` so parallel replays cannot both pass.
   One `400 token-invalid` for unknown/expired/used/superseded/malformed. A policy failure returns
   `400 validation-failed` and leaves the link usable (rolled back). Success: new hash,
   `token_version++`, **all** refresh families revoked (`PASSWORD_RESET`), lockout cleared, an
   unverified email becomes verified, `PASSWORD_RESET` event, "password changed" notice.
3. **Access tokens gain a `sid` claim** (the refresh-token family id) so the server knows the
   caller's session. **Change password** (`PATCH /account/password`, current password required,
   10/h per user): every other family revoked (`PASSWORD_CHANGED`), the caller's family kept,
   `token_version++` (the caller refreshes once with its kept refresh token - AUTH_DESIGN 7 note),
   event + notice. Wrong current password = `401 invalid-credentials`.
4. **Change email** (`PATCH /account/email`, current password, 5/h per user): same `202
   CHECK_EMAIL` whether the new address is free or taken. Free: CHANGE_EMAIL token (24 h, newer
   supersedes older) mailed to the **new** address. Taken: no token; a notice to that address's
   owner. The **old** address is always told on request and again after the change. Same address
   (case-insensitive) = `400 validation-failed` code `EMAIL_UNCHANGED`. The new address is not
   stored in the security event.
5. **Confirm** (`POST /account/email/confirm`, public - opened from the new inbox, 20/h per IP):
   row lock, single use, purpose must be CHANGE_EMAIL; uniqueness re-checked and enforced by
   `uq_users_email_normalized` (race loser -> `409 email-unavailable`, only to a valid token
   holder). The new address counts as verified. Sessions are not revoked by an email change.
6. **Landing pages** `/app/reset-password` (new password twice, policy messages, token kept on
   policy errors) and `/app/confirm-email` (Confirm button) - same pattern and CSP as
   `/app/verify-email` (token in the fragment, sent only on an explicit action).
7. **Not in this step:** TOTP code on change password/email (U-6); session list. Known gap noted
   for the deletion/export step: a refresh issues `auth_time` = refresh time, so "recent auth"
   must not rely on `auth_time` until it carries the original login time.

## ADR-037: Step 3.5 sessions, security events, deletion, export

Status: Accepted (agent, within owner Step 3.5). Date: 2026-11-29.

Context: owner Step 3.5; AUTH_DESIGN 7, 10, 13; DATA_DESIGN 1.15, 5.1; D4/U-8 resolved (GRACE_PERIOD 7
days; afterwards only an anonymous deletion record); U-27/U-34 approved (`/auth/reauth`,
`/auth/cancel-deletion`).

Decisions:
1. **Sessions** = refresh-token families. `GET /account/sessions`: active families only, `id` =
   family id (UUIDv7, never the BIGINT), `createdAt` = family start, `lastUsedAt` = last
   login/refresh, `current` = the access token's `sid`. `DELETE /account/sessions/{id}`: the lookup
   is always scoped to the caller's user id, so another user's id, an unknown id and an already
   revoked id all give the same `404 not-found` (IDOR, T-AUTH-07). Event `SESSION_REVOKED`.
2. **Security events** `GET /account/security-events?cursor=&limit=`: newest first, keyset
   pagination (no OFFSET), limit 1..100 (default 20), IPs masked (`203.0.113.x`, IPv6 first three
   groups). The cursor is opaque base64url of (createdAt, row id); it reveals a row id, but the query
   is always scoped to the caller, so a forged cursor only moves within the caller's own events.
3. **Deletion** `POST /account/delete {currentPassword, confirm:"DELETE"}` (password re-auth, 5/h):
   GRACE_PERIOD (D4) -> `202 {DELETION_SCHEDULED, effectiveAt = now + 7 d}`, status
   `DELETION_PENDING`, every session revoked (`ACCOUNT_DELETION`), `token_version++`, event + mail.
   Login then answers `403 account-deletion-pending` (only after the right password).
   `POST /auth/cancel-deletion {email, password}` (public; same IP limit, lockout and uniform 401 as
   login; `409 deletion-not-pending` only after the right password) restores ACTIVE. IMMEDIATE mode
   (config) deletes at once and answers `202 {DELETED}`.
4. **Deletion job:** `@Scheduled` every 5 min (`app.auth.deletion.job-*`). Single-instance assumption
   (ADR-018) **and** a DB guard instead of ShedLock: each due request is claimed with
   `SELECT ... FOR UPDATE SKIP LOCKED` in its own transaction, so two runs/instances never process
   the same request, and a concurrent cancel (which locks the same row) either wins or is skipped.
   Purge = anonymise the request (user link + IP removed, status COMPLETED) then `DELETE FROM users`;
   ON DELETE CASCADE removes consents, tokens, sessions, security events (U-8 default: nothing kept
   except the anonymous request). Confirmation mail to the address captured before deletion. Off in
   the test profile; ITs call the job method directly.
5. **Export** `GET /account/export`: JSON attachment, `Cache-Control: no-store`, generated on request
   and never stored; account, consents (full IP - the user's own data), sessions (one per family),
   security events, email-verification/change records, password-reset requests, deletion requests,
   preferences `{}`. Secrets excluded by construction (explicit field lists; no password hash, no
   token hash). Requires a **recent password sign-in**: `auth_time` within 5 min, else
   `403 recent-auth-required`; `POST /auth/reauth {currentPassword}` returns a new access token
   for the same session with `auth_time = now` (deviation: an `AccessTokenResponse`, not a full
   `TokenResponse` - the refresh token is unchanged). 1 export/hour/user. Event `DATA_EXPORTED`.
6. **auth_time fix (Step 3.4 known gap):** a refresh now keeps `auth_time` = the family's first
   token time (the password sign-in), so refreshing never counts as a recent authentication.
7. Migration is **V8** (`deletion_requests`, DATA_DESIGN 1.15 exactly); DATA_DESIGN/IMPLEMENTATION_PLAN
   named it V10 because MFA/Google tables were planned before it (U-6 later).
8. **Not in this step:** purge jobs for expired tokens / old events / unverified accounts
   (DATA_DESIGN 5.1 retention), per-user 120/min limit on all endpoints (only the new read
   endpoints use it), preferences in the export (sync is a later step).

## ADR-038: Step 3.8 extension account UI and token handling

Status: Accepted (agent, within owner Step 3.8). Date: 2026-11-29.

Context: owner Step 3.8 (apiClient with single-flight refresh, token storage per AUTH_DESIGN 6,
account screens with React Hook Form + zod, component tests, one Playwright e2e against the real
backend). Steps 3.6/3.7 of the roadmap were skipped by the owner's numbering; D3/U-6 = no 2FA in
the first release, so there are no 2FA screens.

Decisions:
1. **The API client lives in the service worker only.** UI pages send typed `account.*` bus
   messages (`packages/shared/src/messages/account.ts`, `from: SIDE_PANEL`, `to: SERVICE_WORKER`,
   password-carrying messages `sensitive: true`). Reason: one place refreshes, so two pages can
   never present the same refresh token and trip the backend's reuse detection; and tokens never
   leave the worker (the UI gets user data only).
2. **Token storage exactly per AUTH_DESIGN 6 / ADR-019:** access token in worker memory and
   `chrome.storage.session` (`auth.accessToken`, reloaded after a worker restart); refresh token
   and the non-secret user summary in `chrome.storage.local` (`auth.refreshToken`, `auth.user`). An
   access token within 30 s of expiry counts as expired (refresh first).
3. **Single-flight refresh:** concurrent 401s (problem type `unauthorized`) share one
   `/auth/refresh` promise and each call retries once; a call whose token was already replaced
   retries without refreshing again. Refresh answered 401/400 -> clean logout (all tokens and the
   user summary removed) + `SESSION_EXPIRED`; 429/5xx/network keep the tokens. Logout clears locally
   even if the server call fails (AUTH_DESIGN 6 mitigation 6). After a password change the access
   token is dropped (token_version bumped), so the kept refresh token fetches a new one.
4. **Errors:** problem+json -> `AppError` via a slug table (`packages/shared/src/api/problem.ts`);
   user wording comes from our catalogue, never the server's `detail`; field errors travel as
   details `field.<n>` = `<field>|<code>` (a key or `name:` containing "password" would be blanked
   by the redactor) and are shown on the matching form field. New codes: API_UNAVAILABLE,
   API_UNEXPECTED, NOT_SIGNED_IN, SESSION_EXPIRED, INVALID_CREDENTIALS, EMAIL_NOT_VERIFIED,
   ACCOUNT_DELETION_PENDING, VALIDATION_FAILED, RATE_LIMITED, LINK_INVALID, EMAIL_UNAVAILABLE,
   RECENT_AUTH_REQUIRED, CONSENT_OUTDATED, DELETION_NOT_PENDING, NOT_FOUND.
5. **Validation mirrors the backend** (`packages/shared/src/api/schemas.ts`): email shape + 254,
   password 12..128 code points after NFKC, "contains the email local part", display name 64 without
   control characters, link token 43 base64url. The deny-list stays server-side (its result is shown
   on the field). Responses are zod-validated; a mismatch is API_UNEXPECTED.
6. **Configuration:** `OCL_API_BASE_URL` at build time feeds the worker (`__OCL_API_BASE_URL__`), the
   host permission and CSP `connect-src`. Defaults: development `http://localhost:8080`; production
   `https://api.optionchain.invalid` (placeholder - no production host exists yet). https only,
   except plain http to localhost. Consent versions: `OCL_TERMS_VERSION` / `OCL_PRIVACY_VERSION`
   (default the local backend's); a `409 consent-version-outdated` shows the server's current
   versions and asks the user to accept those.
7. **Screens** (side panel): Welcome, Register, Verify notice (+ resend with 60 s cooldown), Login,
   Forgot, Reset (deep link `#/reset?token=...` or a pasted email link - the backend landing page
   stays the primary path), Cancel deletion (after `403 account-deletion-pending`), Account
   (profile read-only, change password, change email, sessions with revoke + sign out everywhere,
   security events with "Load more", data download with password re-confirmation via
   `/auth/reauth`, delete with password + "DELETE"). Accessibility: visible labels, errors linked
   with `aria-describedby` and announced (`role=alert`), `aria-invalid`, busy forms disable submit
   (`aria-busy`). The Step 2.2 ping check moved under a "Diagnostics" disclosure.
8. **Bus contract typing fix:** `MessageDef` gained a 4th type parameter for `to`, so handler maps
   keep their payload types (backward compatible; defaults to `BusContext`).
9. **E2E:** `extension/e2e/account.spec.ts` (skipped unless `OCL_E2E_BACKEND=1`) runs in the new CI
   job "account e2e" with the backend branch, `docker compose` (MySQL 8.4.11 + Mailpit) and the
   backend started with profile `local`; locally `make up`, `make be-run`, `make e2e-account`. Only
   the extension's own contexts must have a clean console (the backend landing page's automatic
   `/favicon.ico` request is answered 401 by the API chain - harmless, noted for a later backend
   step).
10. **Not in this step:** editing the display name (needs the approved `PATCH /me`, not built yet),
    `GET /legal/versions` (approved, not built), Google sign-in / 2FA (U-6), popup account status.

## ADR-039: Step 4.1 Kite setup wizard

Status: Accepted (agent, within owner Step 4.1). Date: 2026-11-29.

Context: owner Step 4.1 (Phase 4, extension-side only); KITE_INTEGRATION_DESIGN 1-2, FRONTEND_DESIGN
3.7. The design placed the wizard UI in "Step 4.5"; the owner's numbering wins.

Decisions:
1. **Five steps** as the owner listed: (1) what Kite Connect is + plan (price from config, "verify on
   Zerodha's site" link, plan answer required); (2) create-app walkthrough with the redirect URL
   from `chrome.identity.getRedirectURL()` (read-only field + Copy, "paste exactly, incl. the
   trailing slash", IP-field note); (3) API key + secret (format check only, secret masked with
   show/hide, paste allowed, trimmed); (4) vault passphrase (advisory strength meter, minimum length
   from the vault config = 12, repeat, required "cannot be recovered" confirmation); (5) save +
   confirmation "Nothing left this browser". Design step 6 (Connect / Kite login) is the next step.
2. **Config, not strings (A5):** `extension/src/config/kiteConfig.ts` (versioned, zod-validated at
   load): Connect price (Rs 500, per app, GST unknown, checked 2026-11-28, source), price-check URL,
   developer-console URL. A test fails if any side-panel source contains a currency amount. A TS
   module rather than JSON (the TS setup has no `resolveJsonModule`); same role as the planned
   `kite.v1.json`.
3. **Key format** `[TA]` (exact formats undocumented): trimmed, printable ASCII without spaces, 6-128
   characters - shared zod schema used by the form AND the bus payload.
4. **Saving happens in the service worker**, which now owns the vault service (operations
   serialised): new bus messages `vault.status` and `kite.saveCredentials` (side panel only,
   `sensitive: true`, 60 s for PBKDF2 600k). The handler creates the vault with the passphrase,
   seals `{apiKey, apiSecret}` in slot `kite`, and wipes the vault if sealing fails. An existing
   vault is never overwritten (`VAULT_EXISTS`; unlock/reset belong to the vault screen). No network
   call - the unit test stubs `fetch` and asserts it is never called; plaintext, key and passphrase
   never appear in storage or logs.
5. **Strength meter** is a local heuristic (character pool x length with penalties for repeats,
   sequences and common words) instead of a dependency such as zxcvbn: advisory only, never blocks a
   passphrase that meets the minimum.
6. The wizard keeps keys and passphrase in component state only until the save succeeds, then
   clears them; the summary shows the key masked (`abcd…wxyz`) and never the secret.

Open (owner): exact Zerodha price article URL (link points to support.zerodha.com until supplied);
current developer-console field list / screenshots (O-9) to finalise the walkthrough text.

## ADR-040: Step 4.2 Kite login and token exchange

Status: Accepted (agent, within owner Step 4.2). Date: 2026-11-29.

Context: owner Step 4.2; KITE_INTEGRATION_DESIGN 3; facts re-verified (W9) against Zerodha's official
`pykiteconnect` (kite.trade unreachable from the session) - EXTERNAL_FACTS rows added.

Decisions:
1. **Split as designed:** the side panel runs `chrome.identity.launchWebAuthFlow` (needs the click,
   may wait minutes); the service worker does everything with secrets: `kite.login.prepare`
   (requires an unlocked vault; one-time 32-byte `state` in `storage.session kite.loginState`, sent
   through `redirect_params`), `kite.login.complete` (validates and exchanges), `kite.status`,
   `vault.unlock`. Password-carrying / token-carrying messages are `sensitive`, side panel only.
2. **Redirect validation** (all failures = `KITE_LOGIN_FAILED` with a reason code, Kite is not
   called): URL parses; origin + path equal `chrome.identity.getRedirectURL()`; `status=success`;
   `request_token` 6-128 alphanumerics; `state` equal (constant-time), single use (deleted before
   checks) and younger than 600 s. A rejected/empty `launchWebAuthFlow` = `KITE_LOGIN_CANCELLED`.
3. **Exchange:** checksum = hex SHA-256 (WebCrypto) of api_key + request_token + api_secret;
   `POST /session/token` as `application/x-www-form-urlencoded` with `X-Kite-Version: 3`; never
   retried; the secret itself never travels. Then **`GET /user/profile`** (owner's step) with
   `Authorization: token key:access`; its `user_id` must equal the exchange's. Only then is
   `storage.session kite.session {v, accessToken, apiKey, kiteUserId, loginAt}` written - every
   other response field (enctoken, public_token, refresh_token, email, names, broker) is dropped.
   The UI shows the user id masked (`AB••34`).
4. **Minimal client** (`core/kite/kiteClient.ts`): base URL, version and a 7 s timeout from the
   versioned Kite config; zod envelope `{status, data}` / `{status:"error", error_type}`;
   TokenException/InputException -> `KITE_TOKEN_REJECTED`, other errors -> `KITE_UNEXPECTED`,
   network/timeout -> `KITE_UNAVAILABLE`. Kite's message text is never shown or logged. The full
   client (rate limits, retries, endpoints) is Step 4.4.
5. **Tests use a real local HTTP mock of Kite** (`extension/test/kite/mockKiteServer.ts`, test-only)
   that verifies the version header, form encoding and checksum like Kite; a recording fetch asserts
   no request ever leaves for a non-mock URL.
6. New AppError codes: KITE_NOT_SET_UP, KITE_LOGIN_CANCELLED, KITE_LOGIN_FAILED, KITE_TOKEN_REJECTED,
   KITE_UNAVAILABLE, KITE_UNEXPECTED.
7. The owner's real-key test is a manual checklist: docs/MANUAL_KITE_TEST.md (what to report, no
   secrets). Disconnect, expiry handling and the full client are later steps.

## ADR-041: Step 4.3 Kite session lifecycle and daily expiry

Status: Accepted (agent, within owner Step 4.3). Date: 2026-11-29.

Context: owner Step 4.3 (state machine, expiry detection, disconnect/forget, status bar + badge);
KITE_INTEGRATION_DESIGN 3.4, 4, 5.4; API_CONTRACTS 5.2/5.3. Facts: EF-A "Access token expiry",
"Logout / invalidation", "Session-expiry signal" (official pages 2026-11-28); the invalidation call
re-checked 2026-11-29 in pykiteconnect `invalidate_access_token` (DELETE, query parameters).

Decisions:
1. **States = the owner's list:** NOT_CONFIGURED, LOCKED, DISCONNECTED, CONNECTING, CONNECTED,
   EXPIRED, ERROR (design 4.1 called the first NO_VAULT and also had OFFLINE). OFFLINE is not a
   state: network trouble keeps the state and is shown as an error (`KITE_UNAVAILABLE`); the
   "offline" banner belongs to the UI state matrix (FRONTEND_DESIGN 4.1 prio 1, later step).
   NOT_CONFIGURED = no vault OR no Kite keys in it.
2. **One transition table, 12 events** (`core/kite/connectionMachine.ts`, pure): 23 legal pairs,
   the other 61 are refused (`KITE_STATE_CONFLICT`, logged). Rules: locking the vault does not end a
   Kite session (CONNECTED/ERROR ignore VAULT_LOCKED; the status carries `vaultUnlocked`);
   CONNECTED -> CONNECTING is illegal (disconnect first); keys can be forgotten only from
   DISCONNECTED (the service disconnects first); EXPIRED can only be left by a new login, a
   disconnect, a vault lock or a reset - never silently.
3. **Reconcile instead of trusting memory:** the worker is short-lived, so every status read (and
   worker start, unlock, alarm) compares the stored state with facts (vault exists/unlocked, Kite
   slot present, session present, daily time passed, login attempt older than the login-state TTL)
   and applies at most a few legal events (`reconcileEvent`). A missed alarm is caught this way.
   Overnight both the token and the vault expire: LOCKED wins (FRONTEND_DESIGN 4.1 precedence), the
   reason (`DAILY_EXPIRY` / `TOKEN_REJECTED`) and the stale time stay in the status.
4. **Expiry detection:** (a) any Kite REST error `TokenException` with HTTP 403, except on the
   login exchange itself (there it stays `KITE_TOKEN_REJECTED`), becomes `KITE_SESSION_EXPIRED`
   (`classifyKiteError`); (b) proactively, `chrome.alarms` at the next `session.expiresAtLocal` in
   `session.timeZone` after `loginAt` (config `06:00` / `Asia/Kolkata`, A5; Intl arithmetic, DST
   safe). On EXPIRED (idempotent): stop live data, remove `kite.session` (token), clear the alarm,
   keep the user id for "Reconnect as ...", set `staleSince`. No retry, no login window without a
   click. "Check connection" (`GET /user/profile`, design 3.5) is the user-visible way to test.
5. **Disconnect = local first, then one `DELETE /session/token?api_key&access_token`** with
   `X-Kite-Version: 3` and the Authorization header like the official client. Result `remote`:
   INVALIDATED / FAILED (shown, not blocking) / NOT_NEEDED (no token, e.g. from EXPIRED). The UI
   says it does not log the user out of Kite web/app. The client logs only the route, never the
   query (the token is in it).
6. **Forget** (`kite.forget {confirm:'FORGET'}`) after a confirmation dialog in the UI; needs an
   unlocked vault (same rule as other vault changes, Step 2.7); disconnects first; wipes the whole
   vault when only the Kite keys are in it (so the set-up wizard works again), otherwise removes
   only the Kite slot (the AI key, Phase 10, stays). Vault gains `hasSecret(slot)` (presence only,
   no decryption) for this and for "configured" while locked.
7. **Status out of the worker:** `storage.session 'kite.status'` record (masked view through
   `kite.status`); pages subscribe to `chrome.storage.onChanged` for that key as the
   `kite.status.changed` event (API_CONTRACTS 5.3) and re-ask the worker, so the raw record (full
   user id) is never rendered. Badge via `chrome.action` (no extra permission): '' / LOCK / OFF /
   ... / ON / EXP / ERR with FRONTEND_DESIGN colours and a words-only tooltip. Side-panel status bar
   with one action per state (`aria-live="polite"`).
8. **Live data:** no WebSocket or poller exists yet (Phase 5). The service calls a
   `LiveDataControl.stop()` on EXPIRED/DISCONNECTED; production wires `NO_LIVE_DATA_YET` until
   Step 5.x provides the offscreen WebSocket control. Likewise "UI keeps last data marked stale" is
   delivered as `staleSince` in the status + the status-bar note; the chain views that will show
   the data do not exist yet.
9. New messages: `kite.login.cancel`, `kite.disconnect`, `kite.forget`, `kite.checkConnection`;
   `kite.status` / `kite.login.complete` now return `KiteStatus` (replaces `KiteConnection`). New
   AppError codes: `KITE_SESSION_EXPIRED`, `KITE_STATE_CONFLICT`.

## ADR-042: Step 4.4 Kite REST client

Status: Accepted (agent, within owner Step 4.4). Date: 2026-11-29.

Context: owner Step 4.4 (typed client for profile, instruments CSV, quote, ltp, ohlc, historical;
per-endpoint token buckets, timeout, abort, safe retries, zod validation, redacted logging, error
map). KITE_INTEGRATION_DESIGN 5.1-5.4. The pack says "re-verify per-endpoint limits first".

Decisions:
1. **Limits re-verification:** kite.trade could not be reached from the session (curl and the
   web-fetch tool both: DNS ENOTFOUND, B-3). Zerodha's official clients (pykiteconnect,
   gokiteconnect, kiteconnectjs, fetched 2026-11-29) do not encode rate limits, so the values stay
   the official-page values checked 2026-11-28 (quote 1/s, historical 3/s, other 10/s; batch
   500/1000/1000). They live in `KITE_CONFIG.rest` with `source` + `checkedOn` and comments. What
   the clients DID confirm (2026-11-29) is recorded in EXTERNAL_FACTS: routes, `i=` keys, the
   historical query (`from`/`to` as `yyyy-mm-dd hh:mm:ss`, `continuous`, `oi` 0/1), candle arrays
   `[ts, o, h, l, c, v(, oi)]` with `+0530` timestamps, the 12 CSV columns, quote `oi`, 7 s default
   timeout. Owner: paste the kite.trade exceptions page to close the re-check.
2. **One HTTP core** (`core/kite/rest/kiteHttp.ts`) for every Kite REST call, including the Step
   4.2/4.3 session calls (exchange, profile, invalidate - `kiteClient.ts` now delegates to it), so
   there is exactly one set of buckets per browser profile (KITE 5.2). ltp and ohlc share the quote
   bucket (scope NOT VERIFIED -> conservative). Token bucket: continuous refill, `burst` 1,
   FIFO queue capped at `maxQueue` 20 -> `KITE_CLIENT_BUSY`; a waiting request can be aborted.
3. **Timeouts and abort:** per-attempt timeout (7 s default = official clients; instruments 60 s,
   historical 10 s `[TA]`) + the caller's AbortSignal -> `KITE_TIMEOUT` / `KITE_ABORTED`.
4. **Retries only where safe:** GET only (POST exchange and DELETE invalidate never), on network
   failure, timeout and HTTP 429/502/503/504 (config). Not on 400/403/404/405/410/500.
   Exponential backoff with full jitter `random(0, min(cap, base x 2^n))`, base 500 ms, cap 8 s,
   3 attempts; `Retry-After` honoured up to 30 s (whether Kite sends it: NOT VERIFIED).
5. **Validation:** every JSON body must be a Kite envelope and the data must pass zod; schema
   drift / malformed JSON -> `KITE_RESPONSE_INVALID` with the differing field PATHS only (never
   values), not retried. Schemas are non-strict: new Kite fields are ignored, missing or retyped
   required fields fail. Quote OI accepts `oi` or `open_interest` (EF-A inconsistency).
6. **Error map** = KITE 5.4 table as one ordered function `mapKiteError` (12 rows, each tested).
   Codes added to AppError. Deviation from the design text: transport failures keep the existing
   `KITE_UNAVAILABLE` (Step 4.2/4.3 behaviour) instead of a new `NETWORK_OFFLINE`; 404/405/410 is
   checked before UserException/permission. Faults (bad request, permission, server, unknown,
   endpoint changed, invalid response, order-type exception) move the connection to ERROR via
   `isKiteServiceFault`; transient errors keep the state.
7. **Instruments CSV:** gzip handled both ways (Content-Encoding by fetch; a raw `.gz` body by
   magic bytes + `DecompressionStream` - O-2 not verified), RFC 4180 quoting, exact header check
   -> `KITE_DATA_FORMAT_CHANGED`, bad rows counted and skipped. The parser is pure so Phase 5 can
   run it in a Web Worker (MKT-01).
8. **Historical:** `maxDaysPerRequest` is NOT VERIFIED (O-4) and left empty; the client enforces a
   value only once one is configured (design said "disabled until set" - the owner's pack asks for
   the client now; Kite's own 400 maps to `KITE_BAD_REQUEST`). from/to are passed as
   exchange-local strings like the official clients.
9. **Logging:** only method-free route, status, attempt, delay, error code/type and Kite's message
   (200 chars, pattern-redacted). Never URLs with queries, headers or bodies (tokens live there).
10. **Wiring:** the service worker creates the market-data client (`kiteRest`) with the session
    from `storage.session` and an observer that feeds the Step 4.3 state machine
    (403 TokenException -> EXPIRED; faults -> ERROR; success clears ERROR). Its callers (instrument
    load, chain) arrive in Phase 5; no bus message exposes it yet.

## ADR-043: Step 4.5 vault hardening and UX

Status: Accepted (agent, within owner Step 4.5). Date: 2026-11-29.

Context: owner Step 4.5 (configurable idle auto-lock, lock on browser restart, unlock screen with a
local attempt limit, change passphrase re-encrypting all entries atomically, wipe-all, security
scan of chrome.storage.local + IndexedDB). Most crypto existed since Step 2.3 (ADR-028); this step
completes the behaviour, exposes it, and proves it.

Decisions:
1. **Idle auto-lock is a user setting** `storage.local vault.settings {idleMinutes}` limited to
   config `autoLock.idleChoicesMinutes` (5, 15, 30, 60, 120, 240 `[TA]`; default 60, config refine
   keeps the default inside the list). It applies at once to an open session and to every later
   unlock; the absolute limit (12 h) still caps it. Each vault use pushes the idle deadline (as
   before).
2. **Background auto-lock:** a `chrome.alarms` alarm every minute calls `vault.autoLock()`; on a lock
   the Kite state is reconciled (badge/status bar). Before, an idle vault locked only at its next
   use, so the key stayed in storage.session longer than the setting said.
3. **Browser restart = locked:** unchanged by design - the key lives only in storage.session, which
   Chrome clears on restart. Now proven in real Chrome (e2e relaunches the same profile).
4. **Attempt limit is enforced in the worker, shown in the UI:** unchanged policy (5 free, then
   30 s / 1 min / 5 min / 15 min, persisted in storage.local). It also guards change-passphrase
   (the current passphrase is verified through the same path). `vault.status` now returns
   `failures` and `waitUntil`; a shared `VaultUnlockForm` shows a live m:ss countdown and disables
   the button (used by the Kite card and the new Vault card).
5. **Change passphrase is atomic:** all entries are decrypted with the old key and re-encrypted
   under a new salt and fresh IVs in memory first, then written with ONE `chrome.storage.local.set`
   (meta + every slot). Any failure before or during that write leaves storage byte-identical and
   the old passphrase working (tests inject a storage failure and a corrupt entry).
6. **Wipe-all** (`vault.reset {confirm:'RESET'}`): works while locked (the forgot-passphrase path,
   KITE 2.5); disconnects Kite first (one invalidate attempt), then removes every vault key incl.
   settings and attempts; Kite state -> NOT_CONFIGURED. UI requires typing RESET (case-sensitive).
   Market data / journal clearing stays with `data.clearLocal` (later step).
7. **Security scan:** a test-only scanner looks for each secret as plain text, in 8 encodings and as
   ANY 8-character window. Run (a) at unit level over every storage.local key and every store of
   every IndexedDB database after a whole session of use (real schema via fake-indexeddb), and
   (b) in real Chrome over `chrome.storage.local.get(null)` and `indexedDB.databases()`. Test
   secrets are chosen without shared fragments or dictionary words, otherwise the window check
   reports the overlap (found and fixed in the fixtures, not in product code). Note: the running
   extension creates no IndexedDB database yet (Phase 5), so (b) currently covers storage.local.

## ADR-044: Step 5.1 instruments loader

Status: Accepted (agent, within owner Step 5.1; Phase 5 approved by the owner sending it). Date: 2026-11-29.

Context: owner Step 5.1 (daily download of the instruments dump per verified segments, streaming
parse in a Web Worker, per-date IndexedDB storage, refresh on date change via chrome.alarms,
retention, progress UI events, resumable, "connect Kite first", row validation with counted and
logged skip reasons, main-thread-block test). DATA_DESIGN 3, KITE_INTEGRATION_DESIGN K5/9,
ADR-005, review items K-5 and K-9.

Decisions:
1. **Split:** the service worker orchestrates (due check, Kite session, rate-limit token from the
   shared 'other' bucket, per-exchange retries, resume, active-date switch, retention, status). The
   offscreen document starts one Web Worker per exchange; the worker fetches, streams, parses,
   validates and writes IndexedDB itself, then is terminated. The token travels SW -> offscreen ->
   worker in a `sensitive` bus message (same trust boundary as storage.session, review K-10).
   Reason for the worker: the real-Chrome e2e PROVES the offscreen document shares the side
   panel's main thread (a 700 ms busy loop there stalls the panel by 702 ms), so parsing on the
   offscreen page would freeze the UI; with the worker the panel's largest gap was ~20 ms during a
   60,000-row load.
2. **Exchanges = config** `instruments.exchanges` NSE, BSE, NFO, BFO (EF-A `/instruments/:exchange`,
   product scope). All rows are stored; narrowing to in-scope underlyings is Step 5.2.
3. **Due rule** (exchange time zone, config `session.timeZone`): no active list, an active list
   from an older trading date, or one loaded before today's `fetchAfterLocal` (08:30, EF-A). Daily
   alarm at the next 08:30; checks also at worker start and when Kite connects.
4. **Atomic switch + resume:** per-exchange results go to `meta instruments.load.<date>`; only when
   all exchanges are done does `instruments.activeDate` switch (old list readable until then). A
   failed run schedules a retry alarm (15 min [TA]) and the retry fetches only the exchanges not
   yet done; an exchange always restarts cleanly (its rows for the date are deleted first). A
   worker restart mid-run is detected (RUNNING with no job in this instance) and turned into a
   resumable FAILED.
5. **Retries:** network, timeout, 429, 502/503/504 retried in the run with full-jitter backoff
   (config `rest.retry`); 403 Token -> NEEDS_KITE + reported to the state machine only if the
   session is still the one that made the request (review K-5); other Kite faults -> FAILED and
   reported (connection ERROR).
6. **Streaming + caps (review K-9):** `CsvStreamParser` (chunk boundaries anywhere, unterminated
   quote = error), raw gzip by magic bytes or transparent Content-Encoding, `maxDownloadBytes` 100
   MB and `maxCsvBytes` 300 MB per exchange [TA], batches of 2,000 rows per transaction.
7. **Validation:** strict numbers (review K-6), the stored shape (`InstrumentRecord`), exchange must
   match the file, unique tradingsymbol and instrument_token per date (the IndexedDB keys);
   skipped rows counted per reason (field or rule name) and logged as counts - never row content.
   `last_price` is not stored (DATA_DESIGN 3.2).
8. **Progress:** offscreen -> SW `market.instruments.progress` (throttled 250 ms) -> storage.session
   `instruments.status` -> pages re-read on the change event (same pattern as kite.status).
9. **Testing the real thing without real Kite:** a TEST build may point the Kite origin at a local
   mock (`OCL_KITE_API_BASE_URL`, http://127.0.0.1 only, adds the mock origin to host permissions
   and CSP of that build only; production stays https://api.kite.trade, scan forbids localhost).
   New CI job `e2e` runs the production-build suite and this mock-build spec.

## ADR-045: External database for local backend development

- **Date:** 2026-11-30
- **Status:** Accepted (owner request)

### Context

The owner does not want Docker for local application runs and will provide/connect a database
separately. Docker-based setup prevented the backend from starting on machines without Docker.

### Decisions

1. Remove the backend Docker Compose stack and its local marker/seed callback. The application does
   not create a development account; users register through the account flow.
2. Keep MySQL as the application database; do not add H2 or a silent in-memory fallback. The `local`
   profile requires `DB_URL`, `DB_USERNAME`, and `DB_PASSWORD` for an externally provided MySQL
   database. Flyway applies schema migrations at application startup.
3. Keep Testcontainers for integration tests, which still require Docker when those tests run.
   The account e2e CI job uses GitHub Actions service containers instead of Docker Compose.
4. Keep optional explicit Flyway CLI migration, reading its connection from the same DB environment
   variables. No local database credentials or hosts are embedded in configuration.
