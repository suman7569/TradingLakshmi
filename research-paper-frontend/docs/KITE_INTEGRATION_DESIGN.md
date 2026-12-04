# Kite Connect Integration Design

Step 1.4 - 2026-11-29. How the extension talks to Kite Connect: onboarding,
vault, login, token exchange, daily expiry, REST client, WebSocket, order
window and market-hours behaviour. Everything runs **inside the extension**
(A1). Only official Kite Connect endpoints (A2). No order is ever placed,
modified or cancelled by the product (A3).

Inputs: EXTERNAL_FACTS.md section A (Kite), B (exchanges), D (Chrome);
DATA_DESIGN.md (storage keys); SYSTEM_DESIGN.md; ADR-001 (api_secret in the
browser), ADR-005 (WebSocket in offscreen document), ADR-008 (no Kite-page
content script).

Tags: `[TA]` technical assumption, `[UBD]` unresolved business decision,
`[PI]` proposed improvement, `NOT VERIFIED` external fact not yet confirmed,
**EF-A** = row in EXTERNAL_FACTS section A.

## 0. Facts used and re-verification

**Rule:** re-verify rows older than 30 days at the step that needs them
(EXTERNAL_FACTS header). All Kite rows used here were checked 2026-11-27 or
2026-11-28 (1-2 days old), so **none is stale**. A direct re-read of
kite.trade was attempted on 2026-11-29 and is still blocked by the session's
network policy (B-3: `getaddrinfo ENOTFOUND kite.trade`).

New facts gathered in this step (added to EXTERNAL_FACTS, see report):

| Fact | Value | Source | Status |
|---|---|---|---|
| OWASP PBKDF2 guidance | PBKDF2-HMAC-SHA256: **600,000 iterations** (recommended); PBKDF2-HMAC-SHA512: 220,000; when FIPS-140 is required use PBKDF2 with work factor >= 600,000 and HMAC-SHA-256 | OWASP Password Storage Cheat Sheet, source file read from github.com/OWASP/CheatSheetSeries (master) 2026-11-29 | Verified - official source |
| WebSocket byte order | **Big-endian** (network order): `struct.unpack(">" + fmt)` for every field | Zerodha's official Python client `pykiteconnect` `kiteconnect/ticker.py` (commit 2f67c46, read 2026-11-29) | Partially verified - official client library (not the API doc) |
| WebSocket packet sizes | ltp 8 bytes (any instrument, incl. indices); **index quote 28 bytes, index full 32 bytes** (bytes 28-32 = exchange timestamp); non-index quote 44, full 184 | same | Partially verified - official client library |
| Full-mode fields | last_trade_time 44-48, oi 48-52, oi_day_high 52-56, oi_day_low 56-60, exchange_timestamp 60-64, depth from 64 in 12-byte entries (qty uint32, price uint32, orders uint16) - 5 buy then 5 sell | same | Partially verified - official client library |
| Segment + price divisor | `segment = instrument_token & 0xff`; map nse 1, nfo 2, cds 3, bse 4, bfo 5, bcd 6, mcx 7, mcxsx 8, indices 9, nco 12; divisor cds 10,000,000, bcd/nco 10,000, else 100; indices segment is not tradable | same | Partially verified - official client library |
| Library defaults | REST timeout 7 s; WebSocket connect timeout 30 s; reconnect exponential from 2 s to max 60 s, max 50 tries (300 allowed); subscribe defaults to quote mode; messages shorter than 2 bytes are heartbeats | `pykiteconnect` `connect.py`, `ticker.py` | Partially verified - official client library (defaults, not API rules) |

These library facts **resolve the EF-A row "WebSocket byte order / index ltp
size"** to the extent a library can; the parser keeps a packet-length switch
and rejects unknown lengths, so a layout change shows up as an error, not as
wrong numbers.

---

## 1. Onboarding (KITE-01)

### 1.1 What the user needs

| Need | Fact | Source |
|---|---|---|
| A Zerodha trading account and a Kite Connect developer account | Apps are created in the Kite developer console (developers.kite.trade) | EF-A (owner console test) |
| A **Connect** app for live data | Personal plan is free but has **no live or historical data**. **Connect** plan adds real-time WebSocket + historical candles. Price: Rs 500/month per app (per API key); GST inclusion not confirmed | EF-A "Kite Connect plans" (partially verified, official via search) |
| The app's `api_key` and `api_secret` | Shown in the console for the app | EF-A |
| Redirect URL registered on the app | Must be exactly the URL the extension shows (1.3) | EF-A "Redirect" |
| IP field | Console will not save an app without an IP (owner entered IPv4). Rule is for order placement; we place no orders. Whether data calls from another IP work is untested (B-4) | EF-A "App IP whitelist field" |

### 1.2 Plan price - config, never in UI strings (A5)

```jsonc
// extension/config/kite.v1.json (excerpt) - versioned config, zod-validated at build and load
"plans": {
  "connect": {
    "monthlyPriceInr": 500,
    "perApp": true,
    "gstIncluded": null,                       // unknown - EF-A
    "source": "support.zerodha.com 'What are the charges for Kite APIs' (search snippet)",
    "checkedOn": "2026-11-28",
    "priceCheckUrl": "https://support.zerodha.com/"   // exact article URL NOT VERIFIED - owner to supply
  },
  "personal": { "liveData": false, "historicalData": false }
}
```

UI text is a template filled from config, never a literal number:

> "Live prices need a paid **Kite Connect** app (about Rs {monthlyPriceInr}
> per month per app as of {checkedOn} - **check current price**). The free
> Personal plan does not include live data."

"check current price" opens `priceCheckUrl` in a new tab. A unit test fails if
any UI string file contains a currency amount (`/Rs\s?\d|₹\s?\d/`).

### 1.3 Redirect URL to paste

- Computed at runtime: `chrome.identity.getRedirectURL()` ->
  `https://<extension-id>.chromiumapp.org/` (EF-D "launchWebAuthFlow").
- Shown with a **Copy** button and the instruction "paste exactly, including
  the trailing slash". No path suffix is added, because the owner's console
  test saved exactly that form (EF-A).
- The extension id differs between an unpacked dev build and the Web Store
  build, so the wizard must always show the computed value, never a value
  from docs `[TA]`.

### 1.4 Wizard steps (UI built in Step 4.5)

1. **What this is:** educational, read-only, never places orders (A3, A4).
2. **Plan check:** Connect vs Personal (1.2). User confirms they have or will
   create a Connect app.
3. **Create the app** in the developer console: name, redirect URL (1.3, copy
   button), IP field note (1.1). Exact console field list NOT VERIFIED - owner
   to provide current screenshots before Step 4.5 (O-9).
4. **Enter api_key and api_secret** (masked input, paste allowed, trimmed,
   zod format check: non-empty, no whitespace `[TA]`; exact formats not documented).
5. **Create vault passphrase** (section 2) with the "we cannot recover it" notice.
6. **Connect** -> login flow (section 3).
7. **Explain where the secret lives** (section 3.6, plain language).

### 1.5 Fallback if Kite rejects chromiumapp.org redirects - **D13 (owner approval needed)**

Status: the console **saves** the chromiumapp.org URL (owner test), but a real
login redirect into `launchWebAuthFlow` is untested (B-4, Step 4.2). If it
fails, two fallbacks are designed. **Neither is built unless D13 approves one.**

**F1 - Static reflector page the owner hosts (owner's proposal)**

```
Kite login  --302-->  https://<owner-static-host>/kite/callback?request_token=..&status=..&state=..&ext=<id>
                      (static HTML + inline-free JS, no server code)
             page JS: if ext in ALLOWED_EXTENSION_IDS
                        location.replace("https://" + ext + ".chromiumapp.org/?" + location.search.slice(1))
launchWebAuthFlow sees the chromiumapp.org URL -> resolves -> extension continues as in section 3
```

- Registered redirect URL in the Kite console = the owner's static page.
- `state` and the extension id `ext` travel in Kite's `redirect_params`
  (EF-A "Login URL": `redirect_params` is sent back to the redirect URL).
- **The page never sees the api_secret** - the secret is only used later,
  inside the extension, to compute the checksum (3.3). The page sees only
  `request_token`, `status`, `state`, `ext`.
- Page rules: static files only; strict CSP (`default-src 'none'; script-src 'self'`);
  `Referrer-Policy: no-referrer`; no analytics, no third-party scripts, no
  cookies; allow-list of extension ids (prod + dev) so it is not an open
  redirector; does nothing if `ext` is unknown.
- **A1 tension (must be decided with D13):** Kite delivers `request_token` in
  the **query string**, so the static host's web server receives it and may log
  it. A `request_token` is short-lived ("only a few minutes", EF-A) and is
  useless without the api_secret, but it is still a Kite token passing through
  owner-operated infrastructure, which A1 forbids for the backend. Mitigation:
  host with access logs off for that path, separate from the backend; still an
  A1 interpretation the owner must sign off.
- NOT VERIFIED: that `launchWebAuthFlow` still resolves when the chromiumapp.org
  URL is reached after an intermediate hop through another site.

**F2 - Loopback redirect captured locally (agent proposal `[PI]`, no server)**

```
Kite login --302--> http://127.0.0.1:<port>/kite-callback?request_token=..   (nothing listens there)
declarativeNetRequest rule (static, in the extension):
  regexFilter ^http://127\.0\.0\.1:<port>/kite-callback\?(.*)$
  redirect -> chrome-extension://<id>/kite-callback.html?\1
kite-callback.html (bundled page) validates state and hands request_token to the service worker
```

- Token never leaves the browser and never reaches any server we run - A1-clean.
- Costs: `declarativeNetRequest` permission + host permission for
  `http://127.0.0.1/*` + one web-accessible page (all must be justified, LEG-05, F6).
- NOT VERIFIED: whether the Kite console accepts a `127.0.0.1` redirect URL
  for login (the Publisher page allows `127.0.0.1` for its redirect override,
  EF-A, which is a hint, not proof); whether a DNR redirect to an extension page
  works for a top-level navigation from kite.zerodha.com.

**Recommendation:** test the primary path first (Step 4.2). If it fails, test
F2 before F1 because F2 keeps every Kite token on the user's device. D13 asks
the owner to approve whichever fallback is needed, with the A1 wording for F1.

---

## 2. Vault (KITE-02, KITE-07; ADR-001, ADR-002)

### 2.1 Crypto parameters

| Item | Value | Why |
|---|---|---|
| Cipher | AES-GCM, 256-bit key, WebCrypto `crypto.subtle` | F4; authenticated encryption detects tampering and wrong passphrase |
| IV | 12 random bytes (`crypto.getRandomValues`), **new for every encryption** | GCM must never reuse an IV with the same key |
| AAD | `"vault.kite:v1"` / `"vault.gemini:v1"` | Binds ciphertext to its slot and version (a Gemini blob cannot be swapped into the Kite slot) |
| KDF | PBKDF2-HMAC-SHA-256 | F4 (WebCrypto supports PBKDF2; it has no Argon2) |
| Salt | 16 random bytes per vault, stored in the blob | Owner spec; unique per vault |
| Iterations | Config `vault.pbkdf2.iterations`, **default 600,000, config floor 600,000** (zod rejects lower) | See 2.2 |
| Blob (storage.local) | `{v:1, kdf:{alg:"PBKDF2-SHA-256", iterations, salt}, iv, ct}` (base64url) | DATA_DESIGN 4.2 |
| Plaintext inside `vault.kite` | `{apiKey, apiSecret}` | KITE-02 |

### 2.2 Why 600,000 iterations

- **OWASP Password Storage Cheat Sheet (read 2026-11-29):**
  PBKDF2-HMAC-SHA256 600,000 iterations recommended.
- Same threat as password storage: someone copies the browser profile (EF:
  storage.local is on disk, not encrypted by Chrome - AUTH_DESIGN 6) and guesses
  passphrases offline. The GCM tag tells them when a guess is right, so the
  only defence is the cost per guess and the passphrase strength.
- Cost to the user: one derivation per unlock. Time on a typical laptop
  is estimated at well under 1 s `[TA]` - measured in Step 4.1 with a
  benchmark test; if a low-end device takes over the config budget
  (`vault.pbkdf2.maxUnlockMs`, default 3,000 `[TA]`), we show "unlocking..."
  rather than lowering the count.
- **Upgrade path:** iterations are stored in each blob. On successful unlock,
  if `blob.iterations < config.iterations`, the vault is re-encrypted with the
  new count and a new salt + IV.
- Passphrase policy: min length from config (default 12 `[TA]`), no
  composition rules, advisory strength meter (same style as AUTH_DESIGN 2).
  The passphrase is never stored anywhere.

### 2.3 Unlock, key handling, auto-lock

>**Built in Step 4.5 (ADR-043):** user-chosen idle auto-lock (`vault.settings`), background auto-lock
>alarm (1 min), vault card (lock now, unlock with the visible attempt limit, change passphrase, wipe-all).

```
unlock(passphrase):
  check local rate limit (2.4)                          -> refuse early if waiting
  base = importKey('raw', utf8(passphrase), 'PBKDF2', false, ['deriveKey'])
  key  = deriveKey({PBKDF2, salt, iterations, hash:'SHA-256'}, base,
                   {AES-GCM, length:256}, extractable:true, ['encrypt','decrypt'])
  decrypt(vault.kite) with key           -> fails = wrong passphrase (or tampered blob)
  raw  = exportKey('raw', key) -> storage.session 'vault.unlocked' {keyB64, unlockedAt, autoLockAt}
  live = importKey('raw', raw, AES-GCM, extractable:false)   -- the only key object code uses
  drop references to passphrase, raw, plaintext
```

- **Key in memory + storage.session only** (owner spec). storage.session is
  memory-only, cleared on browser restart and extension reload/update, and not
  readable by content scripts (EF-D; we have none - ADR-008). chrome.storage
  cannot hold a `CryptoKey`, so raw bytes are kept there so a restarted
  service worker can continue (DATA_DESIGN 4.1 trade-off vs T-VLT-05).
- **Decrypted secrets are not cached.** `apiSecret` is decrypted only for the
  checksum (3.3) and the reference dropped. `apiKey` is copied into
  `kite.session` because every request needs it (it is an identifier; the
  secret is what matters).
- **Auto-lock** (config, defaults `[TA]`):
  - idle lock after `vault.autoLock.idleMinutes` (default 60) without a vault
    use (login, Gemini call);
  - absolute lock after `vault.autoLock.maxHours` (default 12);
  - always on browser restart (storage.session is wiped);
  - manual "Lock now".
  - Timer: `autoLockAt` in storage.session, checked on every vault access and
    by a `setTimeout` in the long-lived offscreen document - *superseded by ADR-027: chrome.alarms
    is used (permission added in Step 2.2)* (no `alarms`
    permission needed).
- **What lock does:** removes `vault.unlocked`. The Kite `access_token` in
  `kite.session` is **not** removed by default, so live data keeps flowing
  until 6 AM or disconnect; config `vault.lockAlsoDisconnectsKite` (default
  false `[TA]`) for users who want lock = full stop. Rationale: the token is
  needed to show data; the secret is only needed to start a new session.

### 2.4 Wrong-passphrase local rate limit

- `storage.local 'vault.attempts'` `{v, failures, lastFailureAt, waitUntil}`
  (persisted so restarting the extension does not reset it). **New key -
  add to DATA_DESIGN 4.2.**
- Defaults (config `[TA]`): 5 free attempts, then waits of 30 s, 1 min, 5 min,
  15 min (cap) per further failure; reset on success.
- Honest note shown nowhere as a promise: this only slows someone using **our
  UI**. An attacker with a copy of the blob guesses offline; there the
  protection is PBKDF2 cost + passphrase strength.

### 2.5 Forgot passphrase = wipe and re-enter

UI text (exact meaning required, wording to be polished):

> **We cannot recover your passphrase.** Your Kite and Gemini keys are encrypted
> on this computer with it, and nobody - including us - can decrypt them
> without it. **Reset vault** deletes the saved keys from this browser and
> disconnects Kite. You will then enter your Kite api_key and api_secret again
> (find them in the Kite developer console) and choose a new passphrase.

Reset removes `vault.kite`, `vault.gemini`, `vault.unlocked`, `vault.attempts`,
`kite.session`, `kite.status` -> state `NO_VAULT`. Cached market data in
IndexedDB is kept (not secret) unless the user chooses "Forget everything"
(KITE-07, which also clears market stores - DATA_DESIGN 5.2).

---

## 3. Login and token exchange (KITE-03, KITE-04)

### 3.1 Who does what

| Context | Job | Why |
|---|---|---|
| Side panel (user clicks **Connect**) | Calls `chrome.identity.launchWebAuthFlow` (needs a user gesture; interactive window) | Page context keeps the waiting promise alive; the service worker can be terminated after 30 s idle or 5 min per call (EF-D), and a user may take minutes to log in |
| Service worker | Validates `state`, decrypts api_secret, computes checksum, calls `POST /session/token`, stores `kite.session`, broadcasts status | Single owner of secrets and Kite session (SYSTEM_DESIGN) |
| Offscreen document | Starts WebSocket after `CONNECTED` (section 6) | ADR-005 |

### 3.2 Sequence

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant SP as Side panel
  participant SW as Service worker
  participant ID as chrome.identity
  participant KL as kite.zerodha.com login
  participant API as api.kite.trade
  participant SS as storage.session

  U->>SP: click Connect
  SP->>SW: login.prepare (message bus)
  SW->>SW: require vault unlocked, create 32-byte random state
  SW->>SS: kite.loginState = state with createdAt
  SW-->>SP: login URL with v=3, api_key and redirect_params state
  SP->>ID: launchWebAuthFlow url, interactive true
  ID->>KL: open login window
  U->>KL: Zerodha credentials and 2FA
  KL-->>ID: redirect to chromiumapp.org with request_token, status, state
  ID-->>SP: final URL
  SP->>SW: login.complete with final URL
  SW->>SW: parse URL, require status success, state equal and fresh
  SW->>SW: decrypt api_secret, checksum = SHA-256 hex of api_key + request_token + api_secret
  SW->>API: POST /session/token form api_key, request_token, checksum, header X-Kite-Version 3
  API-->>SW: access_token and profile fields (also public_token, enctoken)
  SW->>SW: keep allow-listed fields only, drop enctoken, public_token, refresh_token, email
  SW->>SS: kite.session = accessToken, apiKey, kiteUserId, loginAt
  SW->>SS: kite.status CONNECTED
  SW-->>SP: status broadcast
```

### 3.3 Details

| Step | Rule | Source |
|---|---|---|
| Login URL | `https://kite.zerodha.com/connect/login?v=3&api_key=<key>&redirect_params=<urlencode("state=<state>")>` | EF-A "Login URL" |
| `state` | 32 random bytes base64url; stored in storage.session with `createdAt`; valid for config `kite.login.stateTtlSeconds` (default 600 `[TA]`); single use | CSRF/mix-up protection; `redirect_params` echo is EF-A |
| Parse result | `new URL(finalUrl)`; require `status === "success"`, non-empty `request_token`, `state` equal (constant-time compare). Anything else -> `KITE_LOGIN_CANCELLED` / `KITE_LOGIN_FAILED`. User closing the window -> `launchWebAuthFlow` rejects -> `KITE_LOGIN_CANCELLED` | EF-A "Redirect"; EF-D |
| request_token | Memory only; exchanged immediately ("only a few minutes") | EF-A |
| Checksum | `hex(SHA-256(api_key + request_token + api_secret))` with `crypto.subtle.digest('SHA-256', utf8(...))`, lower-case hex | EF-A "Checksum formula" (verified) |
| Exchange call | `POST https://api.kite.trade/session/token`, body `application/x-www-form-urlencoded` `api_key`, `request_token`, `checksum`; header `X-Kite-Version: 3`; **never retried** (request_token is single use) | EF-A "Token exchange" |
| Response handling | zod schema picks only `access_token`, `user_id`, `user_shortname` (for "Connected as ..."), `login_time`. **Everything else is never stored**: `enctoken` (A2), `public_token`, `refresh_token` (empty unless approved platform), `email`, `user_name`, broker fields. Test asserts storage contains no other field | EF-A "Token response sensitive fields" |
| Storage | `storage.session 'kite.session'` (memory only). Not written to the vault by default; config `kite.persistAccessTokenInVault` (default false `[TA]`) would let a browser restart reuse the token after unlock | Owner: "access_token in vault/session per design"; DATA_DESIGN 4.1 |
| Logging | request_token, checksum, access_token, api_secret never logged (F7 redaction keys) | F7 |
| Network permission | `host_permissions: ["https://api.kite.trade/*"]` for REST; `wss://ws.kite.trade/*` for the socket. Whether Kite sends CORS headers is unknown; whether host permission alone lets the service worker/offscreen fetch succeed is NOT VERIFIED (O-6) | EF-D (to add) |

### 3.4 Logout / disconnect (KITE-06)

`DELETE https://api.kite.trade/session/token?api_key=..&access_token=..` with
`X-Kite-Version: 3` (EF-A "Logout / invalidation"; does not log the user out
of Kite web/mobile - say so in UI). Local removal of `kite.session` and WS
close happen **first**, then the call is attempted once; its failure is
shown but does not block (KITE-06 rule). Note: the access_token appears in
the query string of this call - the redacting logger masks URLs too.

### 3.5 Profile check

`GET /user/profile` is called **only** to diagnose (6.6: after repeated
WebSocket handshake failures, to tell expired token from network trouble) and
by the "Test connection" button. Response: keep `user_id` (detect account
switch); drop the rest.

### 3.6 Honest trade-off: the api_secret lives in the browser

- **Zerodha says:** "Never expose your api_secret by embedding it in a mobile
  app or a client side application" (EF-A, verified). Our design does exactly
  that, by owner decision (ADR-001, U-13), because the alternative - a server
  that holds secrets and sees Kite traffic - breaks A1.
- **This is the price of the no-server-data architecture.** What reduces the risk:
  1. The secret is entered by the user for **their own** app (ADR-001); it is
     never bundled in the extension or shared between users.
  2. Encrypted at rest (AES-GCM, PBKDF2 600k); decrypted only for the checksum.
  3. The secret is **never transmitted**, not even to Kite - only the checksum is.
  4. The secret alone cannot open a session: a session also needs a fresh
     `request_token`, which only appears after the user logs in to Kite with
     their own credentials and 2FA (EF-A login flow).
  5. No content scripts (ADR-008), strict CSP, no remote code (EF-D), minimum
     permissions, redacting logger.
- **What remains:** malware on the computer or a malicious extension update
  could read the decrypted secret or, more dangerously, the day's
  `access_token`, which gives full API access including orders for that day
  (SECURITY_ANALYSIS). The wizard tells the user this in plain language and
  suggests regenerating the api_secret in the Kite console if the computer is
  compromised (whether the console offers regeneration: NOT VERIFIED, O-10).

---

## 4. Connection state machine and daily expiry (KITE-05, KITE-08)

### 4.1 States

```mermaid
stateDiagram-v2
  [*] --> NO_VAULT
  NO_VAULT --> LOCKED: vault created
  LOCKED --> DISCONNECTED: unlock
  DISCONNECTED --> CONNECTING: user clicks Connect
  CONNECTING --> CONNECTED: token exchange ok
  CONNECTING --> DISCONNECTED: cancelled or failed
  CONNECTED --> EXPIRED: TokenException 403 or expiry time reached
  CONNECTED --> OFFLINE: browser offline
  OFFLINE --> CONNECTED: back online and token still valid
  CONNECTED --> DISCONNECTED: user disconnects
  EXPIRED --> CONNECTING: user clicks Reconnect
  CONNECTED --> ERROR: unexpected Kite or parse error
  ERROR --> CONNECTED: retry succeeded
  ERROR --> DISCONNECTED: user disconnects
  LOCKED --> NO_VAULT: reset vault
  DISCONNECTED --> LOCKED: lock
```

>**Built in Step 4.3 (ADR-041)** with the owner's state names: NOT_CONFIGURED (= NO_VAULT or no
>Kite keys), LOCKED, DISCONNECTED, CONNECTING, CONNECTED, EXPIRED, ERROR. OFFLINE is not a state
>(network errors keep the state; the offline banner is a UI matrix state). Transition table:
>`extension/src/core/kite/connectionMachine.ts`.

`LOCKED` with a still-valid `kite.session` is shown as "Connected (vault
locked)" - data keeps flowing (2.3). The state lives in `storage.session
'kite.status'` and is broadcast on the message bus (KITE-08).

### 4.2 Expiry rules

| Trigger | Detection | Source |
|---|---|---|
| Daily flush | Any REST response with `error_type = TokenException` and HTTP 403 | EF-A "Session-expiry signal" (verified) |
| Clock | Proactive: `loginAt` -> next occurrence of config `kite.session.expiresAtLocal` (default `06:00`, zone `Asia/Kolkata`) | EF-A "Access token expiry" (verified: 6 AM next day). Time is config, not code (A5) |
| Elsewhere | User logged into another Kite instance, master logout, or invalidated via API -> next call returns TokenException 403 | EF-A |
| WebSocket | Handshake fails repeatedly -> diagnose with `GET /user/profile` (6.6) | - |

On entering `EXPIRED` (one handler, idempotent):
1. Close the WebSocket (code 1000) and **disable auto-reconnect**.
2. Stop REST pollers; in-flight requests resolve with `KITE_SESSION_EXPIRED`.
3. Remove the access token from `kite.session` (keep `kiteUserId` for the
   "Reconnect as ..." label).
4. Mark data `STALE` with "as of <last tick time>" (MKT-08); keep it visible.
5. Show banner: "Your Kite session has ended (they expire every morning and
   when you log out of Kite elsewhere). **Reconnect**". Reconnect needs a click
   (user gesture, and the vault must be unlocked for the secret).
6. **Never** silently retry with the dead token and never open the login
   window without a click.

---

## 5. REST client

### 5.1 Every Kite call the product makes

>**Step 5.1 (ADR-044):** K5 runs in the instruments loader: SW orchestration, download + streaming parse +
>IndexedDB in a Web Worker of the offscreen document (byte caps = review K-9).
>
>**Built in Step 4.4 (ADR-042):** `extension/src/core/kite/rest/` (HTTP core, token buckets, error map,
>CSV parser, typed client K4-K9). Config: `KITE_CONFIG.rest` in `extension/src/config/kiteConfig.ts`.

All: base `https://api.kite.trade`, header `X-Kite-Version: 3`; authenticated
calls add `Authorization: token <api_key>:<access_token>` (EF-A "Request
signing"). Limits are **token buckets from config** (5.2).

| # | Call | Endpoint | Used for (req) | Bucket (EF-A) | Batch limit | Timeout (config default) | Retry | Expected errors | Handling |
|---|---|---|---|---|---|---|---|---|---|
| K1 | Login page | `GET https://kite.zerodha.com/connect/login?v=3&api_key&redirect_params` (browser window, not fetch) | KITE-03 | - | - | User-driven | No | Window closed; `status` not success | `KITE_LOGIN_CANCELLED` / `KITE_LOGIN_FAILED`, back to DISCONNECTED |
| K2 | Token exchange | `POST /session/token` | KITE-04 | other 10/s | - | 10 s | **Never** | TokenException/403 (bad checksum, used/expired request_token); InputException/400; network | `KITE_LOGIN_FAILED` with hint "check api_secret / try again"; DISCONNECTED |
| K3 | Invalidate session | `DELETE /session/token?api_key&access_token` | KITE-06 | other 10/s | - | 7 s | No (one attempt) | TokenException (already dead) | Ignore: local state already cleared |
| K4 | Profile | `GET /user/profile` | 3.5 diagnose, "Test connection" | other 10/s | - | 7 s | Yes (GET) | TokenException/403 | -> EXPIRED |
| K5 | Instruments | `GET /instruments/{exchange}` for `NSE`, `BSE`, `NFO`, `BFO` (exchanges from config) | MKT-01, MKT-02 | other 10/s | - | 60 s `[TA]` (large CSV) | Yes (GET) | 403 Token; gzip handling (NOT VERIFIED); CSV header change | Parse in worker; keep previous day on failure (MKT-01); header mismatch -> `KITE_DATA_FORMAT_CHANGED` |
| K6 | Full quote | `GET /quote?i=EX:SYM&i=...` | MKT-04 initial chain snapshot incl. OI; closed-market snapshot | **quote 1/s** | 500 instruments | 7 s | Yes | 403 Token; 403 non-token (plan?); 429 | Chunk by 500; missing keys = no data (EF-A) -> cell "n/a" |
| K7 | LTP | `GET /quote/ltp?i=...` | MKT-03 spot before WS ticks; underlyings | **quote 1/s** (shared - scope NOT VERIFIED) | 1000 | 7 s | Yes | as K6 | as K6 |
| K8 | OHLC | `GET /quote/ohlc?i=...` | ADV-06 breadth, previous close for change % | **quote 1/s** (shared) | 1000 | 7 s | Yes | as K6 | as K6 |
| K9 | Historical | `GET /instruments/historical/{token}/{interval}?from&to&continuous=0&oi=1` | ANA-03 previous-day OI baseline (day candle with `oi=1`), charts | **historical 3/s** | 1 instrument; max range NOT VERIFIED | 10 s | Yes | 400 InputException (range too large?); 403 non-token (plan) | Cache result in IndexedDB; range per request from config `kite.historical.maxDaysPerRequest.{interval}` (no default until verified - O-4) |
| K10 | WebSocket | `wss://ws.kite.trade?api_key&access_token` | MKT-05 | 3 connections/api_key; 3000 instruments/connection | - | connect 30 s | Reconnect policy (6.5) | handshake failure; close | Section 6 |
| K11 | Offsite basket | `POST https://kite.zerodha.com/connect/basket` form `api_key`, `data` (browser form, not fetch) | UI-11 | - | 10 orders (EF-A) | User-driven | No | Kite shows its own errors | Section 7 |

Never called (A3/A2): any `/orders`, `/gtt`, `/portfolio/*`, `/user/margins`,
`/margins/*`, `/session/refresh_token`, any kite.zerodha.com internal or
`enctoken`-based endpoint. A static test greps the bundle for those paths.

### 5.2 Rate-limit config (from EF-A "REST rate limits", verified 2026-11-28)

```jsonc
"rateLimits": {
  "source": "kite.trade/docs/connect/v3/exceptions",
  "checkedOn": "2026-11-28",
  "buckets": {
    "quote":      { "ratePerSecond": 1,  "burst": 1, "endpoints": ["/quote", "/quote/ltp", "/quote/ohlc"] },
    "historical": { "ratePerSecond": 3,  "burst": 1, "endpoints": ["/instruments/historical/*"] },
    "other":      { "ratePerSecond": 10, "burst": 1, "endpoints": ["*"] }
  },
  "notes": "Scope (per api_key vs per user) and whether ltp/ohlc share the quote limit are NOT VERIFIED - treated as one shared 1/s bucket"
}
```

- `burst: 1` `[TA]`: no bursting until behaviour is measured.
- One `KiteRestClient` instance lives in the **service worker**; the offscreen
  document and UI call it through the message bus, so there is exactly one set
  of buckets per browser profile. The bucket state is held in memory; after a
  service-worker restart it starts empty (safe: waiting is the conservative side).
- Requests wait in a FIFO queue per bucket; queue length cap per bucket from
  config (default 20 `[TA]`); overflow -> `KITE_CLIENT_BUSY` (caller decides to
  drop or retry later). Polling callers coalesce (only the latest request per
  key waits).

### 5.3 Timeouts, cancellation, retries

- Every call gets an `AbortController`; the timeout aborts it; callers can also
  abort (chain closed, underlying changed, EXPIRED).
- Default timeout 7 s (same as Zerodha's official Python client default;
  config `kite.rest.timeoutMs`), longer for instruments (K5) and token
  exchange (K2).
- **Retry only for idempotent GETs** (K4-K9) on: network error, timeout, HTTP
  429, 502, 503, 504. Not on 400, 403, 404, 405, 410, or 500 `[TA]` (500 is
  "unexpected" and repeating may not help - shown as error).
- Backoff: **exponential with full jitter**: `delay = random(0, min(cap, base x 2^attempt))`,
  base 500 ms, cap 8 s, max 3 attempts (config). For 429: if a `Retry-After`
  header exists, wait at least that long (whether Kite sends it: NOT VERIFIED)
  and also pause the whole bucket.
- POST/DELETE: never automatically retried.
- If state becomes EXPIRED or OFFLINE while waiting, pending retries are cancelled.

### 5.4 Error mapping (EF-A "Error format", "HTTP codes")

Kite errors are JSON `{status:"error", message, error_type}` (EF-A). Every
response body is parsed with zod; Kite's `message` is logged (redacted) but not
shown raw - users see our message.

| Kite `error_type` / condition | HTTP | AppError code | User message (plain) | Action |
|---|---|---|---|---|
| TokenException (not on K2) | 403 | `KITE_SESSION_EXPIRED` | "Your Kite session has ended. Reconnect to continue." | -> EXPIRED (4.2) |
| TokenException on K2 | 403 | `KITE_LOGIN_FAILED` | "Kite did not accept the login. Check your api_secret and try connecting again." | -> DISCONNECTED |
| Non-Token error with 403 on quote/historical/WS | 403 | `KITE_PERMISSION_DENIED` | "Your Kite app may not include market data. Live data needs a Kite Connect app (see plan)." | Show plan help (1.2). Exact error Kite returns for a Personal app: NOT VERIFIED (O-7) |
| InputException | 400 | `KITE_BAD_REQUEST` | "Something in our request was not accepted. Please report this." | No retry; log (bug) |
| UserException | 400/403 | `KITE_ACCOUNT_PROBLEM` | "Kite reported a problem with your account." + Kite's message after sanitising | No retry |
| NetworkException | 502/503 | `KITE_UPSTREAM_UNAVAILABLE` | "Kite is not responding right now. Retrying..." | Retry (GET) |
| DataException | 502/504 | `KITE_DATA_ERROR` | "Kite could not return data right now." | Retry (GET) |
| GeneralException / unknown type | any | `KITE_UNKNOWN_ERROR` | "Unexpected error from Kite." | No retry unless status is retryable |
| OrderException, MarginException, HoldingException | any | `KITE_UNEXPECTED_ORDER_ERROR` | "Unexpected response." | Must never happen (A3: we call no order endpoints); log at ERROR |
| (any) | 429 | `KITE_RATE_LIMITED` | "Too many requests - slowing down." | Backoff, pause bucket |
| (any) | 404 / 405 / 410 | `KITE_ENDPOINT_CHANGED` | "Kite has changed something; this feature is paused until an update." | No retry |
| (any) | 500 | `KITE_SERVER_ERROR` | "Kite returned an error." | No retry `[TA]` |
| Timeout (abort) | - | `KITE_TIMEOUT` | "Kite took too long to answer." | Retry (GET) |
| `fetch` TypeError / `navigator.onLine === false` | - | `NETWORK_OFFLINE` | "You appear to be offline." | -> OFFLINE; resume on `online` |
| Body not JSON/CSV or zod failure | any | `KITE_RESPONSE_INVALID` | "Kite sent data we could not read." | No retry; log shape (no values) |
| Instruments CSV header differs | 200 | `KITE_DATA_FORMAT_CHANGED` | "Kite's instrument list format changed. Using yesterday's list." | Keep previous day (MKT-01) |
| Bucket queue full | - | `KITE_CLIENT_BUSY` | (internal, usually not shown) | Caller decides |

---

## 6. WebSocket (MKT-05; offscreen document, ADR-005)

### 6.1 Placement and lifecycle

- Lives in the **offscreen document** (reason WORKERS, ADR-005); one
  connection (Kite allows 3 per api_key, EF-A). The frame parser runs in the
  offscreen document. Its configured 3000-token ceiling bounds each decoded
  frame; profile before moving it to a dedicated tick worker.
- Opened when: state `CONNECTED` and at least one token/mode subscription is
  requested. Later chain and market-state steps are responsible for requesting
  and clearing subscriptions at their lifecycle boundaries.
- Closed when: EXPIRED, DISCONNECTED, or the desired subscription set becomes
  empty.
- URL: `wss://ws.kite.trade?api_key=<key>&access_token=<token>` (EF-A). The
  URL contains the token: never logged, never put in error messages (logger
  masks `access_token=`).

### 6.2 Requests (EF-A "WebSocket requests", "modes")

| Action | Message |
|---|---|
| Subscribe | `{"a":"subscribe","v":[tokens...]}` (Kite's default mode for new subscriptions is quote - official library) |
| Set mode | `{"a":"mode","v":["full",[tokens...]]}` |
| Unsubscribe | `{"a":"unsubscribe","v":[tokens...]}` |

Mode choice (`[TA]`, config): option contracts in the chain window -> `full`
(OI is only in full mode, EF-A); underlying index/stock -> `quote` (no OI
needed); breadth constituents (ADV-06) -> `ltp`. Window changes (MKT-06) send a **diff**: unsubscribe removed, subscribe +
mode for added, and mode-only updates for changed modes.

### 6.3 Instrument-limit hard guard

- `KITE_CONFIG.websocket.maxInstrumentsPerConnection` from config, validated
  `<= 3000` (EF-A). Effective cap = configured value (3000).
- The subscription manager keeps the **desired set** `Map<token, mode>`.
  Before sending, it checks `size(desired after change) <= cap`; if not, the
  change is **rejected** with `WS_SUBSCRIPTION_LIMIT` and the UI asks the user
  to narrow the window. It never sends a request that would exceed the cap,
  and never silently drops instruments.
- Typical load: 41 strikes x 2 sides + 1 underlying = 83 instruments per chain.

### 6.4 Binary parser (offscreen document)

Per EF-A + official library (section 0):

```
message length < 2           -> heartbeat (ignore, update lastMessageAt)
u16 packetCount (big-endian)
repeat packetCount: u16 length, then packet[length]
packet by length:
  8   -> ltp:            token u32, ltp u32
  28  -> index quote:    token 0-4, ltp 4-8, high 8-12, low 12-16, open 16-20, close 20-24
                          (24-28 not decoded by the official library; change % computed from ltp and close)
  32  -> index full:     index quote + exchange_timestamp u32 (28-32)
  44  -> quote:          token, ltp, last qty, avg price, volume, buy qty, sell qty, open, high, low, close
  184 -> full:           quote + last_trade_time 44-48, oi 48-52, oi_day_high 52-56,
                          oi_day_low 56-60, exchange_timestamp 60-64, depth 64-184 (10 x 12 bytes)
  other -> count as unknown packet, skip without logging payload bytes
price = raw / divisor(segment = token & 0xff)   // 100; cds 1e7; bcd/nco 1e4
```

- `DataView` reads are big-endian by default (`getUint32(offset)` without the
  little-endian flag) - matches the library.
- Values decoded as **unsigned** 32-bit (library uses `I`/`H`), kept as JS
  numbers.
- Output is a compact struct per tick; analytics/UI receive batched updates
  (every configured `kite.ws.tickBatchMs`, default 250 ms `[TA]`) so the UI
  does not re-render per packet (F5). Each subscribed token has a last-tick
  time; callers can detect stale tokens using configured `staleAfterMs`.
- Unit tests use hand-built packets with the documented real frame layout,
  multi-packet frames, heartbeats and unknown lengths. No real-session frame
  has been captured; that remains owner-approved follow-up verification.

### 6.5 Heartbeat, silence watchdog, reconnect

- Kite sends a 1-byte heartbeat "every couple seconds" when idle (EF-A).
  Browser WebSockets cannot send protocol ping frames, so we use a **silence
  watchdog**: if no message (data or heartbeat) for `kite.ws.silenceTimeoutMs`
  (default 10,000 `[TA]`; the official client treats > 2 x 2.5 s without pong
  as dead), close and reconnect.
- **Reconnect** (config; defaults match the official client): exponential
  backoff with full jitter, base 2 s, cap 60 s, max 50 attempts, then stop and
  show "Live updates stopped - Retry". Pause while `navigator.onLine` is false;
  resume on `online`. No reconnect in EXPIRED/DISCONNECTED or when market
  matrix says no live data.
- **Resubscribe:** on every `open`, replay the desired set: one subscribe
  for all tokens, then one `mode` message per mode group. Subscriptions are
  never assumed to survive a reconnect.
- Text frames: JSON with `type` `error` / `message` -> surfaced as status
  (sanitised); `type: order` -> **ignored and not logged** (we never place
  orders, A3; it is the user's data).

### 6.8 Step 5.3 lifecycle and recovery

- Chrome's WORKERS offscreen reason has no document lifetime limit. Suspending
  the service worker therefore does not close the WebSocket held by the
  offscreen page. Keep all socket ownership, desired subscriptions, reconnect
  timers, and token timestamps there; do not mirror credentials to the UI.
- Chrome may still terminate an offscreen document. The service worker keeps
  only the non-secret desired token/mode set in `storage.session` and runs the
  configured recovery alarm. Recovery checks the offscreen context, recreates
  it if needed, reads the current CONNECTED session and replays subscriptions.
  A session end sends null credentials and closes the socket before its token
  is removed. Browser restart clears `storage.session`; normal session expiry
  then requires the user's reconnect flow.

### 6.6 Handshake failures vs expired token

A failed WebSocket handshake gives the page only `error` + `close 1006`, not
the HTTP status. So after `kite.ws.handshakeFailuresBeforeCheck` (default 2)
consecutive failures, the client calls K4 `GET /user/profile` once:
TokenException 403 -> EXPIRED (stop); success -> keep backing off (network or
Kite issue); network error -> OFFLINE.

### 6.7 Freshness and stale thresholds (MKT-08)

- `lastMessageAt` (connection level) and `lastTickAt[token]` (per instrument).
- Connection stale: market OPEN and no data packet for
  `kite.stale.connectionSeconds` (default 15 `[TA]`) -> banner "Live data delayed".
- Instrument age: shown per row as "updated Ns ago" when older than
  `kite.stale.instrumentSeconds` (default 120 `[TA]`; illiquid strikes may
  legitimately not trade for minutes - shown, not treated as an error).
- Outside OPEN: data labelled "as of <time>", not stale (MKT-08).

---

## 7. Order window (UI-11; A3)

> **Removed from scope 2026-11-29 (ADR-022, owner: "do not run the trade").** Kept below for history only; K11 is not built.

### 7.1 Mechanism

| Option | Verdict |
|---|---|
| Publisher JS plugin (`https://kite.trade/publisher.js?v=3`) | **Rejected:** loads remote script - not allowed in MV3 (EF-A, EF-D remote code ban) |
| **Offsite basket**: browser form POST to `https://kite.zerodha.com/connect/basket` with hidden fields `api_key` and `data` (JSON array of orders) | **Chosen.** Kite shows its own order screen; the user reviews and confirms there. No Kite login needed to open it. EF-A partially verified (search snippet of the official page, re-seen in a search 2026-11-29); owner to paste the full page (O-5) |

### 7.2 Flow

1. User clicks **Buy** / **Sell** on a chain row (or "Open basket in Kite" in
   the payoff builder for multi-leg, max **10** legs - EF-A).
2. The extension opens its own bundled page `order-handoff.html` in a new tab
   with the prefilled orders shown read-only and a clear note: "You will review
   and place this order yourself in Kite. This tool never places orders."
3. User clicks **Open in Kite** (user gesture) -> the page submits a normal
   HTML form (`method=POST`, `action=https://kite.zerodha.com/connect/basket`,
   top-level navigation, no `fetch`) with `api_key` and `data`.
4. Kite's page shows the basket; the user edits/confirms or cancels **in Kite**.

### 7.3 `data` fields (EF-A "Publisher order fields")

| Field | Value we prefill |
|---|---|
| `exchange`, `tradingsymbol` | From the chain row (instruments store) |
| `transaction_type` | `BUY` / `SELL` from the button |
| `quantity` | `lots x lot_size` - lot size from the instruments dump (A5); user picks lots (default 1) |
| `order_type` | `LIMIT` by default `[TA]`; MARKET is not offered because user reports say offsite MARKET orders fail without `market_protection` (EF-A, secondary) |
| `price` | Last LTP we have, labelled "editable in Kite" |
| `product`, `variety`, `validity` | Config defaults (`NRML`, `regular`, `DAY` `[TA]`); the user can change them in Kite |
| `readonly` | `false` so the user can edit in Kite |
| `tag` | Not set |

Validation: zod schema per order; max 10 orders; quantity multiple of lot
size. A3 tests: the bundle contains no call to any `/orders` endpoint (5.1),
and `order-handoff.html` only submits on a user click.

### 7.4 Open points

- After the user acts, Kite redirects to the **registered redirect URL** with
  `status` and `request_token` (EF-A). Outside `launchWebAuthFlow` that URL
  (`https://<id>.chromiumapp.org/`) is opened in a normal tab - behaviour NOT
  VERIFIED (likely an error page showing a request_token in the address bar,
  harmless without the secret but confusing). To test in the UI-11 step;
  options: ignore, or capture with the F2-style DNR rule. (O-8)
- `data` encoding (form-urlencoded JSON string vs JSON content type): forum
  replies conflict; test in UI-11 (O-5).

---

## 8. Market closed / pre-open / holiday behaviour

Status comes from MKT-07 using **config** calendars and timings (A5). EF-B
facts: NSE F&O pre-open 09:00-09:15, regular 09:15-15:40 (verified 2026-11-29,
O-11 closed); NSE F&O 2026 holidays verified (16 weekday holidays incl. 15-Jan); instruments dump generated daily, fetch
around 08:30 recommended (EF-A); access tokens expire 06:00 (EF-A).

| Behaviour | CLOSED (night, before 08:30 config) | PRE_LOAD (after instruments time, before pre-open) | PRE_OPEN (09:00-09:15) | OPEN | POST_CLOSE (close -> +grace, default 30 min `[TA]`) | HOLIDAY / WEEKEND |
|---|---|---|---|---|---|---|
| Kite login allowed | Yes (token valid until next 06:00) | Yes | Yes | Yes | Yes | Yes |
| Instruments load (K5) | Use last loaded day; do not fetch before config time (dump may be yesterday's) | **Fetch today's** if not loaded | Fetch if missing | Fetch if missing | No | No - use last trading day's |
| REST snapshot (K6/K7) | One snapshot on open of a chain ("as of last close") | One snapshot | On chain open | On chain open + on WS gap recovery | One final snapshot | One snapshot ("as of last session") |
| WebSocket (K10) | Not opened | Not opened | Opened (pre-open prices) | Opened | Kept open until grace ends, then closed | Not opened |
| OI snapshots (ANA-07) | No | No | No | Every `snapshotIntervalSec` | One final snapshot at close | No |
| Stale detection (6.7) | Off - "as of" label | Off | On (connection) | On | Off after close | Off |
| Alerts (ADV-03) | Paused | Paused | Paused `[TA]` | Active | Paused | Paused |
| AI "what changed" (AI-04) | Uses stored snapshots | Same | Same | Live | Same | Same |
| UI banner | "Market closed - showing last session" | "Market opens at 09:15" | "Pre-open" | none | "Market closed" | "Holiday - <name from config>" |
| Token expiry at 06:00 | EXPIRED handler runs; reconnect prompt only when the user opens a chain | - | - | - | - | Same as CLOSED |

Special sessions (e.g. Muhurat trading, EF-B) are config entries with their own
open/close times and use the PRE_OPEN/OPEN/POST_CLOSE rows. If the calendar
config is out of date (no entry for the current year), status is `UNKNOWN` and
the UI says so; live data still works if ticks arrive (ticks are evidence the
market is open) `[TA]`.

---

## 9. Configuration summary (`extension/config/kite.v1.json`)

Every key has `source` and `checkedOn` where it comes from an external fact;
zod validates at build and at load (A5).

| Key | Default | Source |
|---|---|---|
| `api.baseUrl` | `https://api.kite.trade` | EF-A |
| `api.version` | `3` | EF-A |
| `login.url` | `https://kite.zerodha.com/connect/login` | EF-A |
| `login.stateTtlSeconds` | 600 | `[TA]` |
| `session.expiresAtLocal` / `session.timeZone` | `06:00` / `Asia/Kolkata` | EF-A |
| `rateLimits.*` | 5.2 | EF-A |
| `quote.maxInstruments` / `ltp.maxInstruments` / `ohlc.maxInstruments` | 500 / 1000 / 1000 | EF-A |
| `rest.timeoutMs` / `rest.instrumentsTimeoutMs` / `rest.tokenTimeoutMs` | 7000 / 60000 / 10000 | official client default / `[TA]` |
| `rest.retry` | base 500 ms, cap 8 s, 3 attempts, statuses [429,502,503,504] | `[TA]` |
| `instruments.exchanges` | `["NSE","BSE","NFO","BFO"]` | EF-A (`/instruments/:exchange`), scope |
| `instruments.fetchAfterLocal` | `08:30` | EF-A |
| `historical.maxDaysPerRequest.*` | **none - required before K9 is enabled** | NOT VERIFIED (O-4) |
| `ws.url` | `wss://ws.kite.trade` | EF-A |
| `ws.maxConnections` | 1 (validated <= 3) | EF-A |
| `ws.maxInstrumentsPerConnection` | 1000 (validated <= 3000) | EF-A / `[TA]` |
| `ws.reconnect` | base 2 s, cap 60 s, 50 tries | official client defaults |
| `ws.silenceTimeoutMs`, `ws.batchMs`, `ws.handshakeFailuresBeforeCheck`, `ws.idleCloseSeconds` | 10000, 250, 2, 300 | `[TA]` |
| `stale.connectionSeconds`, `stale.instrumentSeconds` | 15, 120 | `[TA]` |
| `basket.url`, `basket.maxOrders` | `https://kite.zerodha.com/connect/basket`, 10 | EF-A |
| `basket.defaults` | LIMIT, NRML, regular, DAY | `[TA]` |
| `plans.connect.*` | 1.2 | EF-A |
| `vault.pbkdf2.iterations` (floor) | 600000 (600000) | OWASP (section 0) |
| `vault.autoLock.idleMinutes` / `maxHours` | 60 / 12 | `[TA]` |
| `vault.attempts` | 5 free; waits 30 s, 1 m, 5 m, 15 m | `[TA]` |
| `vault.lockAlsoDisconnectsKite`, `kite.persistAccessTokenInVault` | false, false | `[TA]` |

## 10. Security and compliance checklist for Phase 4-5 implementation

1. No code path sends api_key, api_secret, access_token, request_token or any
   market data to our backend (A1) - test: backend client DTOs have no such fields.
2. Only official endpoints (5.1); no `enctoken`, no kite.zerodha.com scraping (A2).
3. No order endpoint in the bundle; basket only on user click (A3).
4. Redaction keys: `api_secret`, `apiSecret`, `access_token`, `accessToken`,
   `request_token`, `checksum`, `enctoken`, `public_token`, plus URL query masking.
5. Token response allow-list test (3.3).
6. Vault: round trip, wrong passphrase, tampered blob, IV uniqueness, iteration
   floor, upgrade path, storage dump shows no plaintext (KITE-02 acceptance).
7. Manifest permissions each justified (LEG-05): `identity`, `offscreen`,
   `storage`, host permissions for `api.kite.trade` and `ws.kite.trade`;
   `declarativeNetRequest` + loopback host only if D13 picks F2.

## 11. Open items

| ID | Item | Needed before |
|---|---|---|
| **D13** | **Redirect fallback if Kite rejects chromiumapp.org: approve F1 (owner static reflector page; A1 interpretation for the request_token passing the host) or F2 (loopback + declarativeNetRequest, no server). Only built if the primary path fails.** | Step 4.2 |
| B-4 | End-to-end login into `launchWebAuthFlow`; data + WebSocket calls from a non-whitelisted IP | Step 4.2 |
| O-1 | Rate-limit scope (per api_key vs user; ltp/ohlc share quote bucket?) | Step 4.4 |
| O-2 | Instruments response: gzip via Content-Encoding or raw `.gz` body | MKT-01 |
| O-3 | Quote OI field name `oi` vs `open_interest` (accept both) | Step 4.4 |
| O-4 | Historical max range per request per interval (K9 disabled until set) | K9 |
| O-5 | Full "Publisher - Offsite orders" page (owner to paste): `data` encoding, redirect behaviour | UI-11 |
| O-6 | CORS / host-permission behaviour for fetch from service worker and offscreen document to api.kite.trade | Step 4.2 |
| O-7 | Error returned when a Personal (free) app calls quote/WebSocket | Step 4.4 |
| O-8 | What happens after the basket redirect to chromiumapp.org in a normal tab | UI-11 |
| O-9 | Current Kite developer console form fields (screenshots) for the wizard | Step 4.5 |
| O-10 | Can the user regenerate api_secret in the console? | Step 4.5 |
| O-11 | RESOLVED 2026-11-29 for 2026: close 15:40, 16 holidays (EXTERNAL_FACTS B). 2027 list still needed when NSE publishes it (~Dec 2026) | MKT-07 |
| O-12 | WebSocket layout from the official API doc vs library (byte order, index sizes) - confirm with a real captured frame | Step 5.3 |

## 12. Traceability

| Requirement | Sections |
|---|---|
| KITE-01 Setup wizard | 1 |
| KITE-02 Vault | 2.1-2.4 |
| KITE-03 Connect / login | 3.1-3.3 |
| KITE-04 Token exchange | 3.3 |
| KITE-05 Daily expiry | 4.2 |
| KITE-06 Disconnect | 3.4 |
| KITE-07 Forget credentials | 2.5 |
| KITE-08 Status model | 4.1 |
| MKT-01 / MKT-02 | 5.1 K5 |
| MKT-03 / MKT-04 | 5.1 K6, K7 |
| MKT-05 / MKT-06 | 6 |
| MKT-07 | 8 |
| MKT-08 | 6.7, 8 |
| ANA-03 (previous-day OI) | 5.1 K9 |
| ADV-06 | 5.1 K8, 6.2 |
| UI-11 | 7 |
