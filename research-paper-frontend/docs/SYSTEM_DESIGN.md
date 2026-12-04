# System Design

Step 1.1 - 2026-11-28. Architecture of the extension, the backend and the
external services, with trust boundaries and rule A1 made explicit. Technology
choices are recorded as ADR-009 to ADR-018 in docs/DECISIONS.md.

## 1. Component diagram

Legend:
- Solid arrow = data flow that exists in the first release.
- Dashed arrow / dashed box = deferred (ADR-008: no content script in the first release).
- **A1 boundary** = nothing that carries Kite keys/secret/tokens, Gemini keys or
  market data may cross from the extension to "Our backend".

```mermaid
flowchart LR
  %% ===== Zone 1: user's device =====
  subgraph DEVICE["USER'S DEVICE (browser profile)"]
    direction LR

    subgraph EXT["TRUST ZONE A - Extension origin (chrome-extension://id)"]
      direction TB
      SP["Side panel<br/>React UI"]
      POP["Popup<br/>launcher only"]
      OPT["Options page<br/>settings, account"]
      SW["Background service worker<br/>router, state machine, alarms<br/>(short-lived)"]
      OFF["Offscreen document<br/>Kite WebSocket + worker host<br/>(long-lived)"]
      WK1["Web Worker<br/>instrument CSV parsing"]
      WK2["Web Worker<br/>analytics engine<br/>(packages/analytics)"]
      IDB[("IndexedDB<br/>instruments, OI snapshots,<br/>paper journal")]
      CSL[("chrome.storage.local<br/>encrypted vault blob,<br/>preferences")]
      CSS[("chrome.storage.session<br/>unlocked session material,<br/>access_token")]
      VAULT{{"Encrypted vault<br/>Kite key + secret,<br/>Gemini key<br/>(AES-GCM, PBKDF2)"}}
    end

    subgraph PAGE["TRUST ZONE B - Web pages (untrusted)"]
      direction TB
      KWEB["kite.zerodha.com page"]
      CS["Content script<br/>(minimal helper)<br/>DEFERRED - ADR-008"]
    end
  end

  %% ===== Zone 2: our backend =====
  subgraph OURS["TRUST ZONE C - Our backend (accounts + user-owned data ONLY)"]
    direction TB
    API["Spring Boot API<br/>auth, profile, sessions,<br/>prefs sync, export, delete"]
    DB[("MySQL 8.4")]
    MAIL["Email provider<br/>(SMTP)"]
  end

  %% ===== Zone 3: third parties =====
  subgraph THIRD["TRUST ZONE D - Third-party services"]
    direction TB
    KREST["Kite REST<br/>api.kite.trade"]
    KWS["Kite WebSocket<br/>ws.kite.trade"]
    KLOGIN["Kite login<br/>kite.zerodha.com/connect"]
    GEM["Gemini API<br/>generativelanguage.googleapis.com"]
  end

  %% ----- inside the extension -----
  POP -->|open| SP
  SP <-->|typed message bus| SW
  OPT <-->|typed message bus| SW
  SW <-->|typed message bus| OFF
  OFF --> WK1
  OFF --> WK2
  WK1 --> IDB
  WK2 --> IDB
  SW --> CSS
  SW --> CSL
  CSL --- VAULT

  %% ----- extension to third parties (user's own credentials) -----
  SW -->|"login via chrome.identity"| KLOGIN
  SW -->|"token exchange, quotes,<br/>instruments (HTTPS)"| KREST
  OFF -->|"live ticks (WSS)"| KWS
  SW -->|"AI prompts with user's key<br/>(only if AI enabled, D6)"| GEM
  SP -.->|"Buy/Sell: basket form POST,<br/>user confirms in Kite (A3)"| KLOGIN

  %% ----- extension to our backend: A1 boundary -----
  SW ==>|"A1 BOUNDARY: account JWT, profile,<br/>prefs DTO only.<br/>NO Kite/Gemini keys or tokens,<br/>NO market data"| API
  API --> DB
  API --> MAIL

  %% ----- deferred content script -----
  KWEB -.- CS
  CS -.->|"allow-listed messages only<br/>(deferred)"| SW

  classDef deferred stroke-dasharray: 5 5,color:#777;
  class CS deferred;
  classDef store fill:#eef,stroke:#88a;
  class IDB,CSL,CSS store;
```

### 1.1 Trust boundaries

| # | Boundary | What crosses it | Controls (see SECURITY_ANALYSIS.md) |
|---|---|---|---|
| TB-1 | Web page (zone B) -> extension (zone A) | Nothing in the first release (no content script, ADR-008). Later: allow-listed messages only. | T-EXT-01, T-CS-01..05 |
| TB-2 | Extension (zone A) -> Kite (zone D) | User's own api_key, checksum, access_token; market data back. | ADR-001, T-EXT-05, T-X-01, T-X-04 |
| TB-3 | Extension (zone A) -> Gemini (zone D) | User's own key; aggregated metrics, question. Only when AI is enabled. | ADR-002, T-AI-01..07, D6 |
| TB-4 | **Extension (zone A) -> our backend (zone C) - the A1 boundary** | Email, password (login/register only), backend JWT + refresh token, profile fields, allow-listed preferences. | A1, T-STO-05, T-AUTH-* |
| TB-5 | Backend (zone C) -> MySQL / email provider | Account data; transactional emails. | T-DB-*, T-MAIL-* |
| TB-6 | Device disk | Encrypted vault blob, IndexedDB market data, prefs (all on the user's own disk). | T-STO-01, T-VLT-* |

### 1.2 Rule A1 - how the design enforces it

A1: Kite api_key, api_secret, access_token, Gemini API key and ALL market data
exist ONLY in the user's browser.

| Enforcement point | How |
|---|---|
| No path in the diagram | The only arrow into zone C starts at the service worker's backend client, which sends fixed DTOs. |
| DTO allow-lists | Backend request DTOs have no fields for keys, tokens or market data; unknown fields are rejected (bean validation + `FAIL_ON_UNKNOWN_PROPERTIES`) `[TA]`. |
| Contract test | A backend test asserts no request DTO has a field matching key/secret/token/price/oi/ltp patterns. |
| Client allow-list | The extension's backend client serialises from zod schemas that list allowed fields only (ADV-05). |
| Journal | Stays in IndexedDB (ADR-006). |
| Logging | Neither side logs keys/tokens; backend never receives them anyway. |

## 2. What lives where

| Data | Location | Lifetime | Encrypted |
|---|---|---|---|
| Kite api_key, api_secret, Gemini key | chrome.storage.local (vault blob) | Until "forget" (KITE-07) | Yes (AES-GCM) |
| Kite access_token | chrome.storage.session + offscreen memory | Until 6 AM next day / logout / browser restart | In memory only, not on disk |
| Vault derived key | Non-extractable CryptoKey in memory; session material in storage.session | Until auto-lock or restart | n/a |
| Instruments, OI snapshots, paper journal | IndexedDB (extension origin) | Retention from config | No (market data on the user's disk; not secret) |
| Preferences | chrome.storage.local (+ backend copy if signed in) | Until changed | No (non-sensitive, allow-listed) |
| Backend access token / refresh token | Access: memory + storage.session. Refresh: storage.local (ADR-019) | Access 15 min; refresh rotated every use, 7 d idle / 30 d absolute | No (refresh token on disk - residual risk in AUTH_DESIGN.md section 6) |
| Account data, consent, sessions, security events | MySQL | Per retention policy (U-8) | At rest per hosting (U-11) |

## 3. Message flows

### 3.1 Tick path (offscreen -> worker -> UI)

```mermaid
sequenceDiagram
  autonumber
  participant KWS as Kite WebSocket (ws.kite.trade)
  participant ODOC as Offscreen document
  participant AW as Analytics Web Worker
  participant SW as Service worker (router)
  participant SP as Side panel (React)
  participant IDB as IndexedDB

  Note over ODOC: Created by SW with reason WORKERS (ADR-005).<br/>Holds access_token in memory only.
  ODOC->>KWS: connect wss://ws.kite.trade?api_key&access_token
  ODOC->>KWS: {"a":"subscribe","v":[tokens]} + {"a":"mode","v":["full",[tokens]]}
  loop every binary frame
    KWS-->>ODOC: binary frame (N packets, full mode 184 B each)
    ODOC->>ODOC: decode packets (int16 count, int16 length, fields - prices /100)
    ODOC->>ODOC: map instrument_token -> exchange:tradingsymbol (today's map)
  end
  loop coalesce window (config, e.g. per animation frame)
    ODOC->>AW: batch of latest ticks (postMessage, transferable)
    AW->>AW: update chain model, recompute PCR / OI change / build-up (throttled)
    AW-->>ODOC: ChainDelta (changed cells only) + AnalyticsResult
    ODOC->>SP: ChainDelta via runtime port (zod-validated)
    SP->>SP: store.setState per changed cell -> only those cells re-render (F5)
  end
  AW->>IDB: OI snapshot on timer (ANA-07)
  KWS-->>ODOC: text {"type":"error"} / close
  ODOC->>SW: ConnectionEvent (state machine KITE-08)
  SW->>SP: ConnectionState (e.g. EXPIRED on TokenException)
```

Notes:
- Ticks go offscreen -> side panel through a long-lived `chrome.runtime` port
  `[TA]`; the service worker only handles control events, so a sleeping
  service worker never drops ticks.
- If the side panel is closed, ticks still update analytics and snapshots in
  the offscreen document (alerts need this).

### 3.2 Auth path (UI -> backend)

```mermaid
sequenceDiagram
  autonumber
  participant SP as Side panel / Options (React)
  participant SW as Service worker (backend client)
  participant API as Spring Boot API
  participant DB as MySQL
  participant MAIL as Email provider

  SP->>SW: LoginRequest {email, password} (message bus)
  SW->>API: POST /api/v1/auth/login (HTTPS, CORS: extension origin only)
  API->>API: rate limit (Bucket4j), validate DTO
  API->>DB: SELECT user by email (explicit SQL, B2)
  API->>API: Argon2 verify (dummy hash if no user - enumeration-safe)
  API->>DB: INSERT refresh-token family (SHA-256 hash only)
  API->>DB: INSERT security event LOGIN_SUCCESS
  API-->>SW: {accessToken (ES256 JWT, short TTL), refreshToken (opaque)}
  SW->>SW: store tokens (U-19) - never in logs
  SW-->>SP: SignedIn {displayName}
  Note over SW,API: Later calls: Authorization: Bearer <JWT><br/>Refresh: POST /auth/refresh -> rotation + reuse detection
  Note over SP,MAIL: Register / reset: API sends single-use link via MAIL -<br/>token stored hashed - consumed only by explicit POST
  Note over SW,API: A1: no Kite or Gemini data in any of these calls
```

### 3.3 Kite login path (UI -> chrome.identity -> Kite -> vault)

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant SP as Side panel (React)
  participant SW as Service worker
  participant V as Vault (storage.local + WebCrypto)
  participant ID as chrome.identity
  participant KL as Kite login (kite.zerodha.com)
  participant KR as Kite REST (api.kite.trade)
  participant SS as storage.session

  U->>SP: Click "Connect Kite", enter passphrase
  SP->>SW: Unlock {passphrase}
  SW->>V: PBKDF2 derive key, AES-GCM decrypt blob
  V-->>SW: api_key, api_secret (in memory only)
  SW->>SW: state = random value, kept in memory
  SW->>ID: launchWebAuthFlow(url = kite.zerodha.com/connect/login?v=3&api_key=..&redirect_params=state%3D..., interactive=true)
  ID->>KL: open login window
  U->>KL: Kite user id, password, 2FA (on Kite's own page)
  KL-->>ID: redirect to https://<extension-id>.chromiumapp.org/?request_token=..&state=..
  ID-->>SW: final redirect URL
  SW->>SW: check state matches - extract request_token
  SW->>SW: checksum = SHA-256(api_key + request_token + api_secret) (WebCrypto)
  SW->>KR: POST /session/token {api_key, request_token, checksum}
  KR-->>SW: {access_token, public_token, enctoken, user_shortname, ...}
  SW->>SW: zod schema keeps only access_token + user_shortname - drops enctoken, public_token, email
  SW->>SS: save access_token (memory-only storage)
  SW->>SW: drop api_secret reference - state machine -> CONNECTED
  SW-->>SP: ConnectionState CONNECTED
  SW->>SW: ensure offscreen document -> starts WebSocket (3.1)
```

Facts used: login URL, `redirect_params`, checksum, token response fields and
expiry are from EXTERNAL_FACTS section A (official page). Console acceptance of
the chromiumapp.org redirect: owner test 2026-11-28; end-to-end test at the
Kite login step.

## 4. The extension contexts in plain language (for a Spring developer)

A Chrome extension is not one program. It is several small programs that run
in separate places and talk by sending messages. Think of it as a small set of
Spring beans that live in different JVMs and only talk through a message broker.

| Context | What it is | Spring analogy | Lives how long | What we put there |
|---|---|---|---|---|
| **Background service worker** | The extension's central event handler. No page, no DOM. | A **stateless `@Service` bean that the container may destroy at any moment** (after ~30 s idle) and re-create on the next event. Like a request-scoped handler, never a cache. | Seconds to minutes; killed when idle | Message router, Kite login, REST calls, state machine, alarms. Any state it needs is reloaded from storage on wake. |
| **Offscreen document** | A hidden page the extension creates with a declared reason. | A **long-lived singleton bean** (`@Scope("singleton")`) started on demand: a hidden worker process that holds connections. | Until closed by us (or by Chrome rules for its reason) | Kite WebSocket, hosting the Web Workers (ADR-005). |
| **Web Worker** | A background thread for heavy computation. | A **`@Async` task running on a `ThreadPoolTaskExecutor`**: off the main thread, talks by passing messages (no shared memory by default). | As long as its host page lives | Instrument CSV parsing, analytics engine. |
| **Side panel** | The main UI, docked to the right of the browser. | The **front-end client** of your service (like a Thymeleaf/SPA client), but it can die whenever the user closes it. | While open | React app: chain table, analytics, charts. |
| **Popup** | Small window when clicking the toolbar icon. | A **tiny controller that just redirects** (`return "redirect:/panel"`). | While open (closes on blur) | Launcher only: opens the side panel. |
| **Options page** | Full settings page. | An **admin/settings controller** with its own view. | While open | Settings, account screens. |
| **Content script** | Our code injected into a web page (kite.zerodha.com). | Like a **servlet `Filter` running inside somebody else's application**: it sees their request/page but must not trust it. | While that page is open | Nothing in the first release (ADR-008). |
| **Message bus** | `chrome.runtime` messages/ports between contexts, wrapped with zod types. | **Typed `ApplicationEvent`s via `ApplicationEventPublisher`** (and request/response like a synchronous service call with a timeout). zod = **Bean Validation** on every event. | - | Every cross-context call (F3). |
| **chrome.storage.local** | Small key-value store on disk for this extension. | A tiny **embedded key-value DB / properties file** per user. | Until deleted | Encrypted vault blob, preferences. |
| **chrome.storage.session** | Key-value store in memory only. | An **in-memory cache (`ConcurrentHashMap` bean)** wiped on restart. | Until browser restart / extension reload | Unlocked session material, access_token. |
| **IndexedDB** | A real database inside the browser for this extension. | An **embedded database (like H2 in file mode) with versioned schema migrations (Flyway-style)**. | Until deleted / pruned | Instruments, OI snapshots, paper journal. |
| **Encrypted vault** | Our encrypted blob holding keys. | A **Spring Cloud Vault / Jasypt-encrypted property**, unlocked by the user's passphrase instead of a server key. | Locked until passphrase entered | Kite key + secret, Gemini key. |

**Why so many pieces?** Chrome MV3 kills the service worker when idle to save
memory. A WebSocket that must stay open all trading day therefore cannot rely
on it, so it lives in the offscreen document. Heavy maths would freeze the UI,
so it runs in Web Workers. The UI can be closed at any time, so it only
displays; it never owns data.

## 5. Backend shape (summary)

- Layers: controller -> service -> repository; DTO records at the boundary (B1).
- Security: Spring Security 6 filter chain; resource server validates ES256
  JWTs (ADR-007, ADR-015); Bucket4j in-process limits (ADR-018).
- Persistence: MySQL 8.4 LTS, Flyway, explicit SQL for auth queries (B2), ID
  strategy ADR-016.
- Email: spring-boot-starter-mail over SMTP; Mailpit locally (ADR-017).
- Observability: JSON logs with redaction, request ids, Actuator health only (B5).

## 6. Open points raised by this design

| ID | Question |
|---|---|
| U-24 | CLAUDE.md fixes React 18. Latest React is 19.3.1 (npm, 2026-11-26); last React 18 release is 18.3.1 (2024-04-26). Keep React 18 or approve React 19? (ADR-009) |
| U-25 | CLAUDE.md fixes Spring Boot 3.x. Latest 3.x is 3.5.16 (2026-06-25, Maven Central); Spring Boot 4.2.0 released 2026-11-19. Whether 3.5 still gets free (OSS) updates is NOT VERIFIED. Keep 3.x or approve 4.x? (ADR-010) |
| U-26 | Owner's Step 1.1 (this step) differs from the agent-proposed roadmap's 1.1. Please share the pack's Phase 1-14 step list so DEVELOPMENT_ROADMAP.md can follow it (pack wins). |
