# Security Analysis (STRIDE threat model)

Step 0.4 - 2026-11-28. Design-time analysis; no code exists yet. Every threat
has a mitigation and/or an open decision. Mitigations become acceptance
criteria for the related requirement (docs/REQUIREMENT_ANALYSIS.md).

## 1. Method

**STRIDE** categories: **S**poofing, **T**ampering, **R**epudiation,
**I**nformation disclosure, **D**enial of service, **E**levation of privilege.

**Severity** (impact x likelihood, agent judgement):

| Level | Meaning |
|---|---|
| Critical | Leaks Kite/Gemini secrets or tokens, places/alters orders, or exposes many users' accounts. |
| High | Compromises one user's account or local secrets, or breaks a hard rule (A1-A5). |
| Medium | Limited data exposure, abuse, or a single-user denial of service. |
| Low | Minor, hard to exploit, or defence in depth. |

**Facts used** come from docs/EXTERNAL_FACTS.md. Claims not in that file are
marked `[TA]` (technical assumption) or `NOT VERIFIED`.

## 2. Assets

| Asset | Where it lives | Why it matters |
|---|---|---|
| Kite api_key + api_secret | Encrypted vault, chrome.storage.local (ADR-001) | Secret lets anyone create sessions for that user's Kite app |
| Kite access_token | chrome.storage.session; offscreen document memory; WebSocket URL | Full API access for the day (orders included, even though we never use them) |
| Gemini API key | Encrypted vault (ADR-002) | Quota/billing abuse, access to the user's Gemini data |
| Vault passphrase | Never stored; user memory | Unlocks the vault |
| Market data, OI snapshots | IndexedDB (extension origin) | A1: must not leave the browser |
| Backend password hashes, refresh-token hashes, TOTP secrets | MySQL | Account takeover |
| JWT signing key | Backend config / secret store | Forging any user's access token |
| Personal data (email, consent, sessions) | MySQL | DPDP duties |
| Email verification / reset tokens | Email + MySQL (hashed) | Account takeover |
| CI and release credentials (Web Store, deploy) | CI secret store | Publishing a malicious build to all users |

## 3. Trust boundaries

1. Web pages / kite.zerodha.com page  <->  content script (ADV-08, optional)
2. Content script  <->  extension contexts (service worker, offscreen document, side panel)
3. Extension  <->  Kite API / WebSocket (api.kite.trade, ws.kite.trade)
4. Extension  <->  Gemini API (generativelanguage.googleapis.com)
5. Extension  <->  our backend (accounts, prefs sync - ADR-003; no journal per ADR-006)
6. Backend  <->  MySQL, email provider, backups
7. Developer machine / CI  <->  npm, Maven Central, GitHub Actions, Chrome Web Store

## 4. Threats and mitigations

### 4.1 Extension contexts and message bus

| ID | STRIDE | Threat | Sev | Mitigation | Refs / open |
|---|---|---|---|---|---|
| T-EXT-01 | S | A web page or other extension sends messages pretending to be our UI (e.g. "open basket", "export vault"). | High | No `externally_connectable` in the manifest `[TA]`; every handler validates `sender.id` equals our id and the sender context/URL is one of ours; content-script messages accepted only for an allow-listed subset. | F3, KITE-08 |
| T-EXT-02 | T | Malformed or oversized message crashes a context or corrupts state. | Medium | zod schema per message type, size limits, unknown types rejected and logged (redacted). | F1, F3 |
| T-EXT-03 | E | A compromised context (e.g. content script) asks the background for secrets. | Critical | Secrets never sent over the bus to content scripts; only the offscreen document / service worker hold the decrypted key; request types that return secrets do not exist. | F2, F4 |
| T-EXT-04 | I | Secrets or tokens logged via console or error messages. | High | Redacting logger (F7); lint rule banning raw `console.*`; test that logging a vault/session object prints masked values. | F7, OPS-01 |
| T-EXT-05 | I | access_token leaked through the WebSocket URL (it is a query parameter) in logs or error reports. | High | Logger redacts URLs with `access_token=`; WebSocket errors logged without URL. | EXTERNAL_FACTS (A) |
| T-EXT-06 | E | XSS in side panel/options (e.g. rendering instrument names, AI output) runs code with extension privileges. | Critical | React escaping only; `dangerouslySetInnerHTML` banned by lint; strict CSP with no `unsafe-inline`/`unsafe-eval`; no remote code (MV3). | F6, T-AI-03 |
| T-EXT-07 | T | Spoofed message triggers the Kite basket form (order window). | High | Basket opens only from a user click in our UI (user-gesture check); the user still confirms in Kite's own window (A3); no code path calls order endpoints (static test). | A3, UI-11 |
| T-EXT-08 | D | Message flood or a slow consumer blocks the bus. | Low | Request/response timeouts (F3); per-sender rate limit `[TA]`. | F3 |
| T-EXT-09 | R | Cannot tell later which action a user took (e.g. forget credentials). | Low | Local, non-sensitive action log (no secrets) `[TA]`. | KITE-07 |

### 4.2 Content script on kite.zerodha.com (ADV-08 - deferred by ADR-008; kept for when it returns)

| ID | STRIDE | Threat | Sev | Mitigation | Refs / open |
|---|---|---|---|---|---|
| T-CS-01 | E | Content script reads Kite web session data (cookies, enctoken) - violates A2. | Critical | Content script never reads cookies, storage or network of the Kite page; code review + static test for `document.cookie`, `localStorage` access in content scripts. | A2, ADV-08 |
| T-CS-02 | T | Kite page (or a script on it) manipulates our injected UI or message channel. | High | Injected UI in a closed Shadow DOM `[TA]`; content script treats the page as untrusted; only allow-listed messages (T-EXT-01). | F3 |
| T-CS-03 | I | Content script has access to chrome.storage.local, where the encrypted vault lives. | High | Vault is encrypted; content script code never touches storage; whether content scripts can read storage.local by default is NOT VERIFIED - spike before ADV-08; prefer not shipping a content script at all until U-7 is decided. | F4, U-7 |
| T-CS-04 | I | Host permission on kite.zerodha.com raises Web Store review risk and user mistrust. | Medium | Optional host permission requested only when the user enables ADV-08; justified in PERMISSIONS_JUSTIFICATION.md. | F6, LEG-05 |
| T-CS-05 | D | Kite page change breaks helpers or the page. | Low | Helpers fail closed (disable themselves); no interference with Kite page logic. | ADV-08 |

### 4.3 Local vault (KITE-02, ADR-001, ADR-002)

| ID | STRIDE | Threat | Sev | Mitigation | Refs / open |
|---|---|---|---|---|---|
| T-VLT-01 | I | Offline passphrase brute force on a copied vault blob (malware or someone with disk access). | High | PBKDF2-SHA-256 with a high iteration count from config, stored in the blob so it can only be raised; per-vault random salt; passphrase strength meter and minimum policy from config; no hint stored. PBKDF2 is the WebCrypto-available KDF (Argon2 not in WebCrypto - NOT VERIFIED). | F4 |
| T-VLT-02 | T | Ciphertext tampering or swapping blobs between fields. | Medium | AES-GCM authentication tag; vault format version, salt, iteration count and field name bound as additional authenticated data `[TA]`; any failure = "vault damaged", offer reset. | F4, KITE-02 |
| T-VLT-03 | T | Downgrade: attacker rewrites the stored iteration count lower. | Medium | Iterations are AAD (T-VLT-02); on unlock and save the app enforces the config minimum and re-encrypts upward, never downward. | F4 |
| T-VLT-04 | I | Online guessing through our own unlock screen. | Low | Increasing delay after failed attempts `[TA]`; the real defence is T-VLT-01 since an attacker with the blob can guess offline. | KITE-02 |
| T-VLT-05 | I | Decrypted secrets stay in memory (JS strings cannot be wiped) or are swapped to disk. | Medium | Derive a non-extractable CryptoKey; decrypt api_secret only for the checksum and drop the reference; access_token kept only in storage.session + the offscreen document; auto-lock timeout from config. Residual risk accepted: malware with memory access defeats any browser app. | F4, ADR-001 |
| T-VLT-06 | I | Unlocked material survives longer than intended. | Low | storage.session is cleared on browser restart and extension reload/update (EXTERNAL_FACTS D); auto-lock timer clears it sooner. | F4 |
| T-VLT-07 | D | User forgets passphrase. | Low | No recovery by design; "forget credentials" + re-enter key/secret (KITE-07). Explained in wizard. | KITE-01, KITE-07 |
| T-VLT-08 | S | Phishing page imitating our unlock screen to collect the passphrase. | Medium | Passphrase is only entered in extension pages (chrome-extension:// origin), never in content scripts; wizard teaches this. | KITE-01 |

### 4.4 chrome.storage vs IndexedDB exposure

| ID | STRIDE | Threat | Sev | Mitigation | Refs / open |
|---|---|---|---|---|---|
| T-STO-01 | I | chrome.storage.local and IndexedDB are files in the browser profile, readable by anyone with disk access. | Medium | Only encrypted blobs and non-sensitive prefs in storage.local; IndexedDB holds market data and snapshots only (not secrets). Accept residual: market data on the user's own disk. | F4, A1 |
| T-STO-02 | I | storage.session readable by content scripts. | High | Keep default access level TRUSTED_CONTEXTS (content scripts excluded - EXTERNAL_FACTS D); never call setAccessLevel to widen it; test asserts the level. | F4 |
| T-STO-03 | T | Corrupt or schema-changed data in storage/IndexedDB crashes the app or feeds wrong analytics. | Medium | zod validation on every read; versioned IndexedDB migrations; corrupt data discarded and reloaded from source. | F1, F4, MKT-01 |
| T-STO-04 | D | Storage quota exhaustion (snapshots, instruments). | Low | Retention and pruning from config; quota errors handled (ANA-07). | ANA-07 |
| T-STO-05 | I | Synced prefs (ADV-05) accidentally include secrets or market data. | High | Allow-listed DTO on both sides; backend rejects unknown fields; contract test. | ADV-05, A1 |

### 4.5 Backend authentication (ACC)

| ID | STRIDE | Threat | Sev | Mitigation | Refs / open |
|---|---|---|---|---|---|
| T-AUTH-01 | I | Account enumeration via register, login, forgot-password or change-email responses or timing. | Medium | Identical response bodies/status for existing and non-existing emails; register performs equal Argon2 work on each path using a random discarded value `[TA]`. | ACC-01, ACC-03, ACC-06, ACC-09 |
| T-AUTH-02 | S | Credential stuffing / brute force on login. | High | Bucket4j limits per IP and per account (config); progressive throttling instead of hard lockout (avoids lockout DoS, T-AUTH-08); optional TOTP (ACC-11); Argon2 hashing. | B4, ACC-03 |
| T-AUTH-03 | I | Access/refresh token theft from the extension (XSS, malware). | High | Short access-token TTL (config); refresh tokens rotated with reuse detection; access token in memory + storage.session, refresh token in storage.local (ADR-019, residual on-disk risk documented in AUTH_DESIGN.md section 6); XSS controls (T-EXT-06). | B4, ACC-05 |
| T-AUTH-04 | S | Refresh-token replay after theft. | High | Rotation per family; reuse of a used token revokes the family and logs a security event (ACC-05); concurrency-safe update. | ACC-05, ACC-14 |
| T-AUTH-05 | E | JWT signing key leak lets an attacker mint tokens for any user. | Critical | Key only from environment/secret store, never in repo or logs; ES256 asymmetric signing, private key only in the backend (ADR-007); `kid` header and key rotation procedure; secret scanning in CI. | B4, OPS-04 |
| T-AUTH-06 | T | JWT algorithm confusion / `alg=none` / missing audience or expiry checks. | High | Library-enforced algorithm allow-list; validate `iss`, `aud`, `exp`, `nbf`; tests with forged tokens. | B4 |
| T-AUTH-07 | E | Broken object-level authorization (user A reads/revokes user B's sessions, prefs). | High | Every query scoped by the authenticated user id; 404 for others' objects; tests per endpoint. | ACC-13, ADV-05 |
| T-AUTH-08 | D | Attacker locks real users out by failing logins. | Medium | Throttle by IP + account with backoff, not permanent lockout; user notified of suspicious activity `[TA]`. | ACC-03 |
| T-AUTH-09 | R | User disputes an account action. | Low | Security-event log (ACC-14), append-only, no secrets. | ACC-14 |
| T-AUTH-10 | S | CORS misconfiguration lets any website call the API with a stolen token. | Medium | CORS restricted to the extension origin(s) from config (B4); no wildcard with credentials. | B4 |
| T-AUTH-11 | T | 2FA bypass via recovery codes or replayed TOTP codes. | Medium | Recovery codes hashed and single use; TOTP code replay in the same window rejected. | ACC-11 |
| T-AUTH-12 | E | Google sign-in token accepted without proper checks (ACC-10). | High | Verify signature, `aud` = our client id, `iss`, expiry; never trust email alone to link accounts. | ACC-10 |

### 4.6 MySQL

| ID | STRIDE | Threat | Sev | Mitigation | Refs / open |
|---|---|---|---|---|---|
| T-DB-01 | T/I | SQL injection. | Critical | Only parameterised queries (JPA, JPQL with parameters, JdbcTemplate with `?`); no string concatenation (lint/review); explicit SQL for auth paths is reviewed (B2). | B2 |
| T-DB-02 | E | Application DB user has too many rights. | Medium | Separate migration user (Flyway) and runtime user with DML only `[TA]`. | B3 |
| T-DB-03 | I | Backup files exposed (bucket misconfiguration, laptop copy). | High | Encrypted backups; restricted access; retention per policy (U-8); restore drill (OPS-03). | OPS-03, U-11 |
| T-DB-04 | I | Database credentials leaked. | High | From environment/secret store only; rotated; never logged. | B5 |
| T-DB-05 | I | DB reachable from the internet. | High | Private network only; TLS for connections `[TA]`. | U-11 |
| T-DB-06 | T | Collation mistakes allow two accounts for one email (case/accents). | Medium | Chosen collation documented per column; unique index tested on MySQL (Testcontainers). | B3 |
| T-DB-07 | D | N+1 queries or unbounded lists exhaust the DB. | Low | Pagination on lists; N+1 tests (B2). | B2 |

### 4.7 Email flows (verification, reset, change email)

| ID | STRIDE | Threat | Sev | Mitigation | Refs / open |
|---|---|---|---|---|---|
| T-MAIL-01 | I | Reset/verification token leaks via Referer header, browser history, or server/proxy logs. | High | Landing page sends `Referrer-Policy: no-referrer`; token moved out of the URL as early as possible (POST to consume) `[TA]`; tokens redacted in logs; short TTL; single use; stored hashed. | ACC-02, ACC-06 |
| T-MAIL-02 | T | Email security scanners "click" links and consume single-use tokens. | Medium | Opening the link shows a page; the token is consumed only by an explicit user POST. | ACC-02, ACC-07 |
| T-MAIL-03 | S | Open redirect through a `next`/`redirect` parameter in email links. | Medium | No user-controlled redirect parameters; fixed destinations from config. | ACC-02, ACC-06 |
| T-MAIL-04 | S | Attacker sends phishing mail pretending to be us. | Medium | SPF, DKIM, DMARC on the sending domain; emails never ask for passwords or keys. Depends on provider (U-9). | U-9 |
| T-MAIL-05 | S | Host-header injection makes the app build reset links to an attacker domain. | High | Link base URL from config, never from the request Host header. | ACC-06 |
| T-MAIL-06 | D | Email bombing a victim through forgot-password / resend. | Low | Rate limits per email and per IP. | ACC-02, ACC-06 |

### 4.8 Gemini calls (AI)

| ID | STRIDE | Threat | Sev | Mitigation | Refs / open |
|---|---|---|---|---|---|
| T-AI-01 | I | Gemini key leak (logs, export, sync, screenshots). | High | Vault storage (ADR-002); redaction; key never in prefs sync or exports; masked in UI; user advised to restrict the key. | ADR-002, AI-01 |
| T-AI-02 | T | Prompt injection via text inside context (instrument names, news headlines ADV-07, user question) makes the model ignore guardrails. | Medium | Context passed as structured data separate from instructions; only numeric/whitelisted fields from Kite; output post-filter (AI-06) regardless of model; model has no tools or actions to abuse. | AI-06 |
| T-AI-03 | E | Unsafe rendering of model output (HTML/script/links) leads to XSS or phishing links. | High | Render as plain text or a strict Markdown subset with HTML disabled; links shown as text, not clickable `[TA]`. | F6, AI-02 |
| T-AI-04 | T | Model output gives buy/sell advice or price predictions (violates A4). | High | System instruction + banned-phrase post-filter + disclaimer; adversarial test suite; kill switch (AI-08). | A4, AI-06, U-10 |
| T-AI-05 | I | Data sent to Google may be used for training on the free tier. | Medium | Mandatory warning before enabling (AI-01); send only aggregated metrics, not raw chains; compliance question D6. | AI-01, D6 |
| T-AI-06 | D | Quota exhaustion / unexpected bill. | Medium | Usage caps (AI-07), visible counters, kill switch (AI-08). | AI-07, AI-08 |
| T-AI-07 | S | Response tampering in transit. | Low | HTTPS only; no fallback to HTTP; response schema validation. | F1 |

### 4.9 Supply chain (npm + Maven)

| ID | STRIDE | Threat | Sev | Mitigation | Refs / open |
|---|---|---|---|---|---|
| T-SC-01 | T/E | Malicious or hijacked npm package (incl. install scripts) ships code into the extension or runs on dev/CI machines. | Critical | Exact versions + committed lockfile (W8); `npm ci` in CI; minimal dependencies; review every new dependency (W8); consider `--ignore-scripts` with an allow-list `[TA]`; `npm audit` gate; bundle content review before release. | W8, OPS-04 |
| T-SC-02 | T | Typosquatting when adding a dependency. | Medium | W8 record (name, version, licence, purpose) reviewed by owner before install. | W8 |
| T-SC-03 | T/E | Malicious Maven artifact or compromised Maven wrapper. | High | Versions pinned via Spring Boot BOM; Maven wrapper with distribution checksum `[TA]`; dependency vulnerability scan in CI (tool by ADR). | B1, W8 |
| T-SC-04 | T | Compromised GitHub Action used in CI. | High | Third-party actions pinned to full commit SHA; minimal permissions per workflow (`permissions:` block). | OPS-04 |
| T-SC-05 | T | Store package differs from reviewed source. | Medium | Build the release package only in CI from a tagged commit; record the hash of the uploaded zip `[TA]`. | OPS-05 |
| T-SC-06 | I | Licence incompatibility. | Low | Licence recorded per dependency (W8); check before release. | W8 |

### 4.10 CI secrets

| ID | STRIDE | Threat | Sev | Mitigation | Refs / open |
|---|---|---|---|---|---|
| T-CI-01 | I | Secrets exposed to pull requests from forks or untrusted branches. | Critical | Test jobs need no secrets (Testcontainers, mocked Kite/Gemini); release/deploy secrets only in protected environments with required owner approval; never `pull_request_target` with checkout of PR code `[TA]`. | OPS-04, OPS-05 |
| T-CI-02 | I | Secrets printed in logs. | High | Platform log masking + no `set -x` in steps using secrets; secret scanning enabled. | OPS-04 |
| T-CI-03 | E | Stolen Web Store / deploy credentials publish a malicious build. | Critical | Credentials in a protected environment; owner approval for every release (CLAUDE.md); prefer short-lived credentials (OIDC) where the target supports it - NOT VERIFIED for Chrome Web Store. | OPS-05 |
| T-CI-04 | I | Real Kite/Gemini keys used in tests. | Critical | Forbidden by CLAUDE.md; tests use mocks/fixtures only; secret scanning blocks keys in the repo. | CLAUDE.md |

### 4.11 Other cross-cutting threats

| ID | STRIDE | Threat | Sev | Mitigation | Refs / open |
|---|---|---|---|---|---|
| T-X-01 | D | Our app exceeds Kite rate limits and the user's API access is throttled. | Medium | Client-side rate limiter using config limits (1 req/s quote, 3 req/s historical, 10 req/s other); 429 backoff. | MKT-03, EXTERNAL_FACTS (A) |
| T-X-02 | T | Stale or wrong data shown as live leads users to bad decisions. | Medium | Stale detection (MKT-08), timestamps on every number, educational framing (A4). | MKT-08 |
| T-X-03 | I | Personal data from Kite profile (email, name) stored or synced. | Medium | Keep only display short name locally; never send to backend; enctoken/public_token discarded (EXTERNAL_FACTS A). | A1, A2, KITE-04 |
| T-X-04 | S | Kite login redirect spoofed (attacker injects a request_token for their own account). | Medium | Random value in `redirect_params`, checked on return; redirect URL must exactly match `identity.getRedirectURL()`. | KITE-03 |
| T-X-05 | I | Journal data leaves the browser. | Low | Journal is local only (ADR-006); no backend endpoint exists; prefs-sync DTO excludes it (T-STO-05). | ADR-006 |

## 5. Summary

| Area | Critical | High | Medium | Low | Total |
|---|---|---|---|---|---|
| Extension + message bus | 2 | 4 | 1 | 2 | 9 |
| Content script | 1 | 2 | 1 | 1 | 5 |
| Local vault | 0 | 1 | 4 | 3 | 8 |
| Storage | 0 | 2 | 2 | 1 | 5 |
| Backend auth | 1 | 6 | 4 | 1 | 12 |
| MySQL | 1 | 3 | 2 | 1 | 7 |
| Email flows | 0 | 2 | 3 | 1 | 6 |
| Gemini | 0 | 3 | 3 | 1 | 7 |
| Supply chain | 1 | 2 | 2 | 1 | 6 |
| CI secrets | 3 | 1 | 0 | 0 | 4 |
| Cross-cutting | 0 | 0 | 4 | 1 | 5 |
| **All** | **9** | **26** | **26** | **13** | **74** |

Every row has a mitigation; rows that also depend on an owner answer reference
U-7, U-8, U-9, U-10, U-11, U-12, D6 or the open decisions below.

## 6. Open decisions raised here

| ID | Question |
|---|---|
| U-18 | RESOLVED -> ADR-007: ES256 asymmetric signing. |
| U-19 | RESOLVED -> ADR-019: refresh token in chrome.storage.local (owner's Step 1.2). |
| U-20 | RESOLVED -> ADR-008: no content script in the first release; T-CS-01..05 apply only if ADV-08 returns. |
