# Authentication and Account Design

Step 1.2 - 2026-11-28. Precise design of backend accounts (ACC-01..17) and the
extension's side of it. Builds on SYSTEM_DESIGN.md, SECURITY_ANALYSIS.md
(T-AUTH-*, T-MAIL-*, T-DB-*) and ADR-003, ADR-007, ADR-015, ADR-016, ADR-017,
ADR-018.

Rule reminders: A1 (no Kite/Gemini keys, tokens or market data ever reach these
endpoints), B1-B6 (layers, explicit SQL for auth, Argon2, problem+json,
Bucket4j, redaction, Testcontainers), A5 (every number below that is a policy
value lives in config; the value shown is the proposed default).

Tags: `[TA]` technical assumption, `[UBD]` unresolved business decision,
`NOT VERIFIED` external fact not yet confirmed.

## 0. Configuration (all defaults proposed, all overridable)

```yaml
app:
  auth:
    password:
      min-length: 12            # owner requirement (NIST 800-63B style)
      max-length: 128           # >= 64 required; 128 allows passphrases
      deny-list: classpath:security/common-passwords.txt   # source chosen under W8
    argon2:                     # Argon2id
      salt-length: 16
      hash-length: 32
      parallelism: 1
      memory-kib: 19456         # OWASP minimum m=19 MiB, t=2, p=1 - NOT VERIFIED, re-check
      iterations: 2
    access-token:
      ttl: PT15M                # owner range 10-15 min
      issuer: ${API_BASE_URL}
      audience: optionchain-extension
      signing-keys: ${JWT_KEYS} # JWK set (ES256), active kid + previous kids
      clock-skew: PT30S
    refresh-token:
      bytes: 32                 # 256 bits
      idle-timeout: P7D         # family dies if unused this long [TA]
      absolute-lifetime: P30D   # family max age regardless of use [TA]
    email-token:
      bytes: 32
      verify-ttl: PT24H
      reset-ttl: PT1H           # [TA]
      email-change-ttl: PT24H   # [TA]
    lockout:                    # progressive, per account key (email)
      free-attempts: 5
      steps: [PT1M, PT5M, PT15M, PT1H]   # wait after each further failure block
      window: PT24H
    mfa:
      challenge-ttl: PT5M
      challenge-max-attempts: 5
      totp: { digits: 6, period-seconds: 30, algorithm: SHA1, allowed-skew-steps: 1 }  # RFC 6238 defaults
      recovery-codes: 10
      secret-encryption-keys: ${TOTP_KEYS}   # AES-256-GCM keys with key ids
    deletion:
      mode: ${ACCOUNT_DELETION_MODE:GRACE_PERIOD}   # IMMEDIATE | GRACE_PERIOD - D4 resolved 2026-11-29: GRACE_PERIOD 7 days
      grace-period: P7D                          # used only in GRACE_PERIOD mode
    cors:
      allowed-origins: ${EXTENSION_ORIGINS}       # chrome-extension://<prod-id>,chrome-extension://<dev-id>
      # implemented (Step 2.4) as app.cors.allowed-origins + app.cors.max-age (AppProperties)
    consent:
      terms-version: ${TERMS_VERSION}
      privacy-version: ${PRIVACY_VERSION}
      store-ip: true                              # owner requirement; retention per privacy policy
  rate-limits:                                    # Bucket4j in-process (ADR-018) - see section 12
```

## 1. Data model (MySQL 8.4, Flyway)

> **Superseded by docs/DATA_DESIGN.md section 1 (Step 1.3, 2026-11-29)** for table
> names, column types and indexes; differences listed in DATA_DESIGN 1.17.
> Flows and endpoints in this document are unchanged.

BIGINT internal keys, UUIDv7 `public_id BINARY(16)` only where an id leaves the
backend (ADR-016). All times `DATETIME(6)` UTC. utf8mb4.

| Table | Key columns | Notes |
|---|---|---|
| `users` | `id` BIGINT PK; `public_id` BINARY(16) UQ; `email` VARCHAR(254); `email_normalized` VARCHAR(254) UQ; `email_verified_at`; `password_hash` VARCHAR(255) NULL (NULL for Google-only); `display_name` VARCHAR(64) NULL; `status` ENUM(PENDING_VERIFICATION, ACTIVE, DELETION_PENDING, DELETED); `token_version` INT; `mfa_enabled` BOOL; `created_at`, `updated_at` | `email_normalized` = trimmed + lower-cased, column collation `utf8mb4_0900_bin` so uniqueness is exactly on the normalised value (B3) `[TA]` |
| `consent_records` | `id`; `user_id` FK; `document` ENUM(TERMS, PRIVACY); `version` VARCHAR(32); `accepted_at`; `ip` VARBINARY(16) | Append-only (ACC-17) |
| `email_tokens` | `id`; `user_id` FK; `purpose` ENUM(VERIFY_EMAIL, RESET_PASSWORD, CHANGE_EMAIL); `token_hash` BINARY(32) UQ; `new_email` VARCHAR(254) NULL; `created_at`; `expires_at`; `used_at` NULL | SHA-256 of the raw token; raw token never stored |
| `refresh_tokens` | `id`; `public_id` (= family public id, see note); `user_id` FK; `family_id` BINARY(16); `token_hash` BINARY(32) UQ; `device_label` VARCHAR(80); `created_at`; `last_used_at`; `expires_at`; `rotated_at` NULL; `revoked_at` NULL; `revoke_reason` VARCHAR(32) NULL | One row per issued token; family = chain of rotations. Index (`family_id`), (`user_id`, `revoked_at`) |
| `security_events` | `id`; `user_id` FK; `type` VARCHAR(48); `occurred_at`; `ip` VARBINARY(16); `user_agent_summary` VARCHAR(80); `details` JSON (no secrets) | Append-only (ACC-14) |
| `mfa_totp` | `user_id` PK/FK; `secret_ciphertext` VARBINARY(128); `key_id` VARCHAR(32); `confirmed_at` NULL; `last_used_step` BIGINT | Secret AES-GCM encrypted (section 9) |
| `mfa_recovery_codes` | `id`; `user_id` FK; `code_hash` BINARY(32); `used_at` NULL | 10 per user |
| `mfa_challenges` | `id`; `user_id` FK; `token_hash` BINARY(32) UQ; `expires_at`; `attempts` INT; `used_at` NULL | Between password and TOTP steps |
| `oauth_identities` | `id`; `user_id` FK; `provider` ENUM(GOOGLE); `subject` VARCHAR(255); `email_at_link`; `linked_at` | UQ(`provider`, `subject`) |

Sessions shown to the user (section 6, `/account/sessions`) are **refresh-token
families**: the API exposes a family's public id (UUIDv7) and never the BIGINT ids.

## 2. Register (ACC-01, ACC-17)

**Request** `POST /api/v1/auth/register`

```json
{ "email": "user@example.com", "displayName": "Asha", "acceptedTermsVersion": "2026-11-01",
  "acceptedPrivacyVersion": "2026-11-01" }
```

**Fields and validation**

| Field | Rules |
|---|---|
| email | required; trimmed; max 254; syntactic check (`@Email` + single `@`, has domain); normalised to lower case for uniqueness |
| displayName | optional; 1..64; no control characters |
| acceptedTermsVersion / acceptedPrivacyVersion | required; must equal the current versions from config, else 409 `consent-version-outdated` with current versions in the problem body |

The registration request does **not** accept a password. The account has no password
until email ownership is proven. After confirming the verification link, the user
sets a password through the existing forgot/reset-password flow. This prevents a
third party from choosing the credential for an email address they do not control.

**Password policy (NIST SP 800-63B style, as specified by owner):** minimum 12,
maximum >= 64 (we allow 128), all printable characters and spaces allowed, no
composition rules, deny-list of common/breached passwords, no forced periodic
rotation (change only on user request or evidence of compromise), no password
hints, no security questions. Show a strength meter on the password-reset screen
(client-side, advisory only).

**Duplicate email without enumeration**

| Case | Server action | Response |
|---|---|---|
| New email | Create passwordless user `PENDING_VERIFICATION`, consent rows, verification token, send verification mail | `202 Accepted` `{ "status": "CHECK_EMAIL" }` |
| Email exists, unverified | Do not create; issue a fresh verification token (counts against resend limit); send verification mail | identical `202` |
| Email exists, verified | Do not create; send "someone tried to register with your email - if this was you, sign in or reset your password" notice | identical `202` |

Timing: all three paths do the same expensive work. Each path hashes a
random one-time value with Argon2 (result discarded) so response times match.
Mail sending is **asynchronous** (queued after commit) in all paths so SMTP latency does not
reveal anything `[TA]`. The response body, status and headers are identical.

**Consent capture:** in the same transaction as user creation, two rows in
`consent_records` (TERMS, PRIVACY) with version, `accepted_at` (UTC) and client
IP (from the configured trusted proxy header; raw socket address otherwise).
IP retention follows the privacy policy (DPDP, COMPLIANCE_ANALYSIS section 6).

**Errors (problem+json)**

| Status | type | When |
|---|---|---|
| 400 | `validation-failed` | email, display-name, or consent fields are invalid |
| 409 | `consent-version-outdated` | stale terms/privacy version |
| 429 | `rate-limited` | section 12; `Retry-After` header |
| 500 | `internal-error` | generic; correlation id only |

**Security notes:** no 409 for duplicate email (T-AUTH-01); no password is
accepted or stored at registration; consent and user insert are one transaction; mail
link base URL from config, never from the Host header (T-MAIL-05).

## 3. Email verification (ACC-02)

**Token:** 32 random bytes from `SecureRandom`, encoded base64url (43 chars).
Stored as SHA-256 (`email_tokens.token_hash`), purpose VERIFY_EMAIL, expiry
24 h, single use. Issuing a new token marks older unused VERIFY_EMAIL tokens of
that user as used (only the latest works) `[TA]`.

**Getting the token back "into the extension" - design**

Email clients generally do not open `chrome-extension://` links, and an
extension page cannot be the target of a normal web link without exposing it as
a web-accessible resource. So the email link goes to a small **landing page
served by the backend itself** (same origin as the API, no CORS needed):

```
https://<API_BASE_URL>/app/verify-email#token=<43-char-token>
```

1. The token is in the URL **fragment** (`#...`): browsers never send fragments
   to the server, so it is not in server/proxy logs or the Referer header (T-MAIL-01).
2. Opening the page does nothing by itself (mail scanners that "click" links do
   not consume the token, T-MAIL-02). The page shows a **Confirm** button.
3. On click, page script `POST /api/v1/auth/verify-email {token}`, then removes
   the fragment from the address bar (`history.replaceState`).
4. Page tells the user to return to the extension and use "Forgot password?"
   to set their sign-in password. Page headers:
   strict CSP (self only), `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`.
5. **The extension learns the result without receiving the token:** its
   "Waiting for verification" screen has a "I've verified - continue" button
   and also re-checks when the side panel regains focus, by attempting login
   (or `GET /me` if already holding tokens). No token ever needs to travel into
   the extension.

Rejected alternative: `externally_connectable` for our domain so the landing
page can message the extension directly. It would work, but adds an
inbound-message surface (T-EXT-01) for little gain. Can be revisited by ADR.

**Request** `POST /api/v1/auth/verify-email` `{ "token": "..." }`
**Response** `200` `{ "status": "VERIFIED" }` (also returned if this exact token
was already used successfully within its lifetime `[TA]`, for idempotent retries).

**Resend** `POST /api/v1/auth/resend-verification` `{ "email": "..." }` -> always
`202` (no enumeration); rate limits per email and per IP (section 12).

| Status | type | When |
|---|---|---|
| 400 | `token-invalid` | unknown, expired, or superseded token (one message for all: "link invalid or expired - request a new one") |
| 429 | `rate-limited` | resend too often |

## 4. Login (ACC-03)

**Request** `POST /api/v1/auth/login`

```json
{ "email": "user@example.com", "password": "...", "deviceLabel": "Chrome on Windows" }
```

`deviceLabel` is built by the extension from coarse browser/OS info (no
fingerprinting), max 80 chars, user-editable later `[TA]`.

**Algorithm (constant work)**
1. Rate-limit check: per IP and per normalised email (section 12). If the
   email key is in a lockout wait -> `429 rate-limited` with `Retry-After`
   (same response whether or not the account exists).
2. Load user by `email_normalized` with an explicit query (B2).
3. If no user (or Google-only user without password): run `argon2.matches(password, DUMMY_HASH)`
   where `DUMMY_HASH` is a real Argon2 hash created at startup with the current parameters.
4. Else `argon2.matches(password, user.password_hash)`; if the stored hash uses
   older parameters, re-hash after success (`upgradeEncoding`).
5. On failure: record failure against the email key (progressive lockout),
   write `LOGIN_FAILED` event if the user exists, return `401 invalid-credentials`.
6. On success with `status = PENDING_VERIFICATION`: `403 email-not-verified`
   (safe: only someone who knows the password learns this) + a "resend" hint.
7. On success with MFA enabled: create MFA challenge -> `200 {"mfaRequired":true,"mfaToken":"..."}` (section 9).
8. On success: reset failure counter, create refresh family + access token,
   `LOGIN_SUCCESS` event -> `200` token response (section 5).

**Progressive lockout:** after `free-attempts` failures for one email key in
the window, each further failure starts the next wait from `steps`
(1 min, 5 min, 15 min, 1 h). Keyed on the **normalised email whether or not the
account exists**, so lockout state reveals nothing. When a real account enters
a wait for the first time: `ACCOUNT_LOCKED_TEMPORARILY` security event and a
notice email ("several failed sign-in attempts"). No permanent lockout
(prevents lockout DoS, T-AUTH-08); a successful password reset clears the counter.

| Status | type | When |
|---|---|---|
| 400 | `validation-failed` | missing fields |
| 401 | `invalid-credentials` | wrong email or password (identical body, same timing) |
| 403 | `email-not-verified` | correct password, unverified email |
| 429 | `rate-limited` | IP or email limit / lockout wait; `Retry-After` |

## 5. Tokens (ACC-03, ACC-05; ADR-007, ADR-015)

### 5.1 Access token (JWT)

| Item | Value |
|---|---|
| Algorithm | **ES256** (ADR-007, owner-approved) |
| TTL | 15 min (config, range 10-15) |
| Header | `alg: ES256`, `kid: <key id>`, `typ: at+jwt` `[TA]` |
| Claims | `iss` (API base URL), `aud` (`optionchain-extension`), `sub` (user **public_id**, never the BIGINT id), `iat`, `exp`, `jti` (UUIDv7), `ver` (user `token_version`), `amr` (`["pwd"]`, `["pwd","otp"]` or `["google"]`) `[TA]` |
| Not included | email, name, roles beyond what is needed, anything Kite/Gemini |
| Validation | Spring resource server `JwtDecoder`: signature with key by `kid`, algorithm allow-list = ES256 only, `iss`, `aud`, `exp`/`nbf` with 30 s skew; plus a custom validator: `ver` equals the user's current `token_version` (cached up to 30 s) `[TA]` |

**Why `ver`:** password change, password reset, logout-all and account
deletion increment `users.token_version`, so existing access tokens stop
working within the cache window instead of living up to 15 min.

**Algorithm comparison (recorded for the ADR):**

| Option | Verdict |
|---|---|
| HS256 (shared secret) | Rejected: anyone with the verification secret can mint tokens; secret must be shared with every verifier. |
| RS256 (RSA 2048+) | Acceptable; larger keys and signatures; slower signing. |
| **ES256 (ECDSA P-256)** | **Chosen (ADR-007):** small keys/signatures, widely supported by Nimbus/Spring (ADR-015). |
| EdDSA (Ed25519) | Good algorithm; support in the Nimbus/Spring stack may need extra dependencies - NOT VERIFIED. Can be adopted later by adding a new `kid` with that algorithm. |

### 5.2 Key id and rotation procedure

Keys: a JWK set in the secret store (`JWT_KEYS`), each with `kid`
(e.g. `2026-11-a`), private + public part. One key is **active** (signs);
older keys are **verify-only**.

1. Generate a new P-256 key pair with a new `kid`; add it to the set as verify-only. Deploy.
2. After every instance has it (single instance today), mark it **active**; the old key becomes verify-only. Deploy.
3. Wait at least the access-token TTL (15 min) + skew.
4. Remove the old key from the set. Deploy.
Emergency (key leaked): add new active key and remove the leaked key in one
deploy, and increment every user's `token_version` (forces refresh -> new
tokens) - refresh tokens are opaque and unaffected by JWT key rotation.
Rotation is scheduled (e.g. every 90 days `[TA]`) and logged.

### 5.3 Refresh token

| Item | Value |
|---|---|
| Format | 32 random bytes (256 bits), base64url, prefixed `rt_` for secret scanners `[TA]` |
| Storage (server) | SHA-256 hash in `refresh_tokens.token_hash` with `family_id`, `device_label`, `created_at`, `last_used_at`, `expires_at` |
| Expiry | per token: min(family absolute end, now + idle timeout) |
| Rotation | **every** successful refresh issues a new token in the same family and marks the old one `rotated_at` |
| Reuse detection | presenting a token that has `rotated_at` set (or belongs to a revoked family) **revokes the whole family**, writes `REFRESH_TOKEN_REUSE` event, sends an email notice ("we signed out a device because of unusual activity"), returns `401 refresh-token-reused` |
| Concurrency | rotation is one transaction: `SELECT ... FOR UPDATE` on the token row, check not rotated/revoked, insert new, mark old (B2 explicit SQL). The extension refreshes **single-flight** (one refresh at a time, others wait for its result), so legitimate parallel refreshes do not trigger reuse detection. |
| Logout | revokes the presented family |
| Logout-all | revokes all families of the user + `token_version++` |

**Token response** (login, refresh, Google, MFA verify):

```json
{ "accessToken": "eyJ...", "accessTokenExpiresAt": "2026-11-28T10:15:00Z",
  "refreshToken": "rt_...", "refreshTokenExpiresAt": "2026-12-05T10:00:00Z",
  "tokenType": "Bearer", "user": { "id": "0193...", "displayName": "Asha", "emailVerified": true, "mfaEnabled": false } }
```

## 6. Extension-side token storage (resolves U-19 per owner's Step 1.2)

| Token | Where | Why |
|---|---|---|
| Access token | In memory of the service worker **and** `chrome.storage.session` | Service worker may be killed any time (SYSTEM_DESIGN section 4); storage.session survives that but is memory-only and cleared on browser restart / extension reload. Default access level TRUSTED_CONTEXTS keeps it away from content scripts (EXTERNAL_FACTS D). |
| Refresh token | `chrome.storage.local` | Must survive browser restarts so the user stays signed in. |

**Residual risk (honest):** `chrome.storage.local` is not encrypted by Chrome;
it is stored as files in the user's browser profile on disk. Websites and
other extensions cannot read it, and our first release has no content scripts
(ADR-008). But **malware on the computer, or anyone who can copy the browser
profile, can read the refresh token and use it** until it is rotated, revoked
or expires. Because the backend never holds Kite/Gemini data (A1), a stolen
refresh token exposes only the account data: email, profile, preferences,
sessions list, security events, and the ability to change settings or delete
the account (deletion and password/email change still require the password).

**Mitigations:**
1. Rotation on every refresh + reuse detection: if the thief and the real
   extension both use the token, the family is revoked and the user is emailed.
2. Idle timeout (7 d) and absolute lifetime (30 d) per family.
3. Sessions screen (device label, created, last used) with revoke and logout-all.
4. Sensitive actions require re-authentication (password, and TOTP if enabled):
   change password, change email, delete account, disable 2FA, export `[TA]`.
5. Security emails on new-device sign-in `[TA]`, lockout, reuse, password/email change.
6. Logout clears both tokens locally even if the server call fails.
7. Future option (needs ADR): when the Kite vault exists and is unlocked,
   store the refresh token encrypted with the vault key instead; and/or
   sender-constrained tokens (DPoP) - not in first release.

## 7. Endpoints

Base path `/api/v1`. JSON only. All errors are `application/problem+json`
(RFC 9457) with `type`, `title`, `status`, `detail`, `instance`, plus
`correlationId` and (for validation) `errors[]`. Problem `type` values are
URIs `https://<API_BASE_URL>/problems/<slug>` `[TA]`; the slug is listed below.
Auth column: **none** = public; **JWT** = `Authorization: Bearer <access token>`.

| Method + path | Auth | Request DTO | Success | Errors (status slug) |
|---|---|---|---|---|
| POST `/auth/register` | none | `RegisterRequest {email, displayName?, acceptedTermsVersion, acceptedPrivacyVersion}` | 202 `{status:"CHECK_EMAIL"}` | 400 validation-failed, 409 consent-version-outdated, 429 rate-limited |
| POST `/auth/verify-email` | none | `TokenRequest {token}` | 200 `{status:"VERIFIED"}` | 400 token-invalid, 429 |
| POST `/auth/resend-verification` | none | `EmailRequest {email}` | 202 `{status:"CHECK_EMAIL"}` | 400, 429 |
| POST `/auth/login` | none | `LoginRequest {email, password, deviceLabel?}` | 200 `TokenResponse` or 200 `MfaRequiredResponse {mfaRequired:true, mfaToken, expiresAt}` | 400, 401 invalid-credentials, 403 email-not-verified, 429 |
| POST `/auth/mfa/verify` (section 9) | none (mfaToken) | `MfaVerifyRequest {mfaToken, code}` or `{mfaToken, recoveryCode}` | 200 `TokenResponse` | 400, 401 mfa-invalid, 401 mfa-challenge-expired, 429 |
| POST `/auth/google` (section 8) | none | `GoogleSignInRequest {idToken, nonce, deviceLabel?, acceptedTermsVersion?, acceptedPrivacyVersion?}` | 200 `TokenResponse` / `MfaRequiredResponse` | 400, 401 google-token-invalid, 409 account-link-required, 409 consent-version-outdated, 429 |
| POST `/auth/refresh` | none (refresh token in body) | `RefreshRequest {refreshToken}` | 200 `TokenResponse` | 400, 401 refresh-token-invalid, 401 refresh-token-reused, 429 |
| POST `/auth/logout` | JWT | `RefreshRequest {refreshToken}` | 204 | 401 (JWT invalid) - unknown refresh token still 204 |
| POST `/auth/logout-all` | JWT | - | 204 | 401 |
| POST `/auth/forgot-password` | none | `EmailRequest {email}` | 202 `{status:"CHECK_EMAIL"}` | 400, 429 |
| POST `/auth/reset-password` | none | `ResetPasswordRequest {token, newPassword}` | 204 | 400 token-invalid, 400 validation-failed (password policy), 429 |
| GET `/me` | JWT | - | 200 `MeResponse {id, email, displayName, emailVerified, mfaEnabled, createdAt, linkedProviders[]}` | 401 |
| PATCH `/account/password` | JWT | `ChangePasswordRequest {currentPassword, newPassword, totpCode?}` | 204 (other families revoked, current family kept, `token_version++` - see note) | 400, 401 invalid-credentials, 401 mfa-invalid, 429 |
| PATCH `/account/email` | JWT | `ChangeEmailRequest {newEmail, currentPassword, totpCode?}` | 202 `{status:"CHECK_EMAIL"}` | 400, 401, 429 |
| POST `/account/email/confirm` | none | `TokenRequest {token}` | 200 `{status:"EMAIL_CHANGED"}` | 400 token-invalid, 409 email-unavailable |
| GET `/account/sessions` | JWT | - | 200 `[SessionDto {id, deviceLabel, createdAt, lastUsedAt, expiresAt, current}]` | 401 |
| DELETE `/account/sessions/{id}` | JWT | - | 204 | 401, 404 not-found (also for other users' ids) |
| GET `/account/security-events?cursor=&limit=` | JWT | - | 200 `{items:[SecurityEventDto {type, occurredAt, ipMasked, deviceLabel?}], nextCursor}` | 400, 401 |
| POST `/account/delete` | JWT | `DeleteAccountRequest {currentPassword, totpCode?, confirm:"DELETE"}` | 202 `{status:"DELETED"}` or `{status:"DELETION_SCHEDULED", effectiveAt}` | 400, 401, 429 |
| GET `/account/export` | JWT | query `?password` NOT allowed; uses recent-auth (note) | 200 `application/json` attachment (section 10) | 401, 403 recent-auth-required, 429 |
| POST `/account/mfa/totp/setup` | JWT | `{currentPassword}` | 200 `{otpauthUri, secretBase32, expiresAt}` | 401, 409 mfa-already-enabled |
| POST `/account/mfa/totp/confirm` | JWT | `{code}` | 200 `{recoveryCodes:[10 codes]}` | 400 mfa-invalid |
| POST `/account/mfa/totp/disable` | JWT | `{currentPassword, code}` | 204 | 401 |
| POST `/account/link/google` | JWT | `{idToken, nonce, currentPassword}` | 204 | 401, 409 already-linked |

Notes:
- **Change password response:** `204`; the current family is kept but its
  next refresh works normally; because `token_version` increments, the
  extension calls `/auth/refresh` immediately to get an access token with the
  new `ver` `[TA]`.
- **Recent authentication for export:** `GET` must not carry a password. The
  access token's `iat` must be within 5 min of a password/MFA authentication
  (`auth_time` claim) else `403 recent-auth-required`; the extension then asks
  for the password and calls `POST /auth/reauth {currentPassword, totpCode?}`
  (returns a fresh token pair with new `auth_time`) `[TA]`. This adds one
  endpoint not in the owner's list: `POST /api/v1/auth/reauth`.
- **Not-found vs forbidden:** another user's session id returns 404 (T-AUTH-07).
- Every endpoint: bean validation on the DTO, unknown JSON fields rejected (A1 contract).

## 8. Optional Google sign-in (ACC-10)

**Two Chrome options (Chrome facts from EXTERNAL_FACTS D; the getAuthToken
details are NOT VERIFIED and must be checked before implementation):**

| Option | What it returns | Fit |
|---|---|---|
| `chrome.identity.getAuthToken` | An OAuth **access token** for the Google account signed into Chrome; designed for calling Google APIs; tied to the Chrome profile's account and a Chrome-extension OAuth client. Our backend cannot verify an access token's signature like a JWT; it would have to call Google's tokeninfo/userinfo endpoints. | Rejected |
| **`chrome.identity.launchWebAuthFlow` + OpenID Connect** | Opens Google's sign-in page; with `response_type=id_token` (+ `nonce`) the redirect to `https://<extension-id>.chromiumapp.org/` carries a signed **ID token** (JWT) for any Google account. | **Chosen** |

**Backend verification of the ID token** (Spring `NimbusJwtDecoder` with Google's JWKS URL - NOT VERIFIED values to confirm from Google's OIDC discovery document before implementation):
- signature valid against Google's published JWKS (cached, refreshed on unknown `kid`);
- `iss` is Google's issuer value(s) from discovery;
- `aud` equals our Google OAuth client id (config);
- `exp` in the future, `iat` not in the future (skew 30 s);
- `nonce` equals the nonce the extension generated and sent alongside (single use, extension-side check + backend comparison);
- `email_verified` is `true`; otherwise reject (`401 google-token-invalid`).

**Linking rules (never auto-link):**

| Situation | Result |
|---|---|
| `(GOOGLE, sub)` already linked | Sign in that user (MFA challenge if enabled). |
| Not linked; no account with that email | Create account: status ACTIVE (Google verified the email), `password_hash` NULL, consent required (`acceptedTermsVersion`/`acceptedPrivacyVersion` must be present - else `409 consent-version-outdated` asks the extension to show consent first). |
| Not linked; an account with that email exists (verified or not) | **No automatic link.** `409 account-link-required`. The user signs in with their password, then links Google from Settings (`POST /account/link/google` with password). If that account is still unverified, it must be verified first (or reset via forgot-password). |
| Google-only account wants a password | Uses forgot-password flow to set one `[TA]`. |

Security events: `GOOGLE_SIGN_IN`, `GOOGLE_LINKED`, `GOOGLE_UNLINKED`.
Release timing: optional, U-6.

## 9. Optional TOTP 2FA (ACC-11)

**Setup**
1. `POST /account/mfa/totp/setup {currentPassword}`: server creates a 20-byte
   random secret, encrypts it (below), stores it **unconfirmed**, returns
   `otpauth://totp/<Issuer>:<email>?secret=<base32>&issuer=<Issuer>&algorithm=SHA1&digits=6&period=30`
   and the base32 secret (for manual entry).
2. The extension renders the QR code **locally** (bundled QR library chosen
   under W8; never a remote QR image service - that would leak the secret).
3. `POST /account/mfa/totp/confirm {code}`: valid code -> `confirmed_at`, `mfa_enabled = true`,
   generate **10 recovery codes** (each 10 characters from an unambiguous
   base32 alphabet, about 50 bits `[TA]`), store **SHA-256 hashes**, return the
   plain codes **once**. Event `MFA_ENABLED`; email notice.

**Encryption at rest:** AES-256-GCM, 12-byte random IV per encryption, key from
config/secret manager (`TOTP_KEYS`, with key ids for rotation), AAD = user
public id + "totp-v1" (binds the ciphertext to its owner). Ciphertext stores
`key_id`. Key rotation: re-encrypt rows lazily on next use or with a batch job.

**Login with TOTP**
1. Password step succeeds -> `mfa_challenges` row: random 32-byte token,
   SHA-256 hashed, 5 min TTL, 0 attempts -> `200 {mfaRequired:true, mfaToken, expiresAt}`.
   **No access/refresh token yet.**
2. `POST /auth/mfa/verify {mfaToken, code}`: challenge must exist, not used,
   not expired, attempts < 5. Code checked for steps now-1..now+1; reject a
   step `<= last_used_step` (no replay). Success -> mark challenge used, update
   `last_used_step`, issue tokens with `amr=["pwd","otp"]`.
3. Failure -> `attempts++`; after 5 the challenge is dead (start login again).
   Per-account and per-IP limits on `/auth/mfa/verify` (section 12). Event `MFA_FAILED`.
4. Recovery code instead of TOTP: hash, compare in constant time, mark used,
   event `MFA_RECOVERY_CODE_USED`, email notice; show "N codes left".

**Disable:** `POST /account/mfa/totp/disable {currentPassword, code}` -> delete
secret and recovery codes, `token_version++`, event + email.

## 10. Account deletion and export (ACC-15, ACC-16)

**Deletion policy: "per D4" - D4 (Part F) has NOT been provided to the agent.**
The design supports both modes via config (`app.auth.deletion.mode`) so D4 can
be applied without code changes `[UBD]`:

| Mode | Behaviour |
|---|---|
| IMMEDIATE | In one transaction: revoke all families; delete email tokens, MFA rows, OAuth identities, preferences; delete `users` row (FK cascades) except rows the retention policy keeps; send confirmation email (to the address captured before deletion). |
| GRACE_PERIOD | Status `DELETION_PENDING`, all families revoked, login returns `403 account-deletion-pending` with a "cancel deletion" path (password) until `effectiveAt`; a scheduled job performs the IMMEDIATE steps at `effectiveAt`. |

Retention after deletion (consent records, security events: keep or delete,
how long) is U-8 / D4. Default until decided: delete everything linked to the
user except an anonymised `ACCOUNT_DELETED` audit row with no email/IP `[TA]`.

The extension separately offers to clear its local data (prefs, vault,
journal) - that data never reached the backend (A1, ADR-006).

**Export format** (`GET /account/export`, `Content-Disposition: attachment; filename="account-export-<date>.json"`):

```json
{
  "schemaVersion": 1,
  "exportedAt": "2026-11-28T10:00:00Z",
  "account": { "id": "0193...", "email": "user@example.com", "displayName": "Asha",
               "emailVerifiedAt": "...", "createdAt": "...", "mfaEnabled": true,
               "linkedProviders": [ { "provider": "GOOGLE", "linkedAt": "..." } ] },
  "consents": [ { "document": "TERMS", "version": "2026-11-01", "acceptedAt": "...", "ip": "203.0.113.25" } ],
  "sessions": [ { "id": "0193...", "deviceLabel": "Chrome on Windows", "createdAt": "...", "lastUsedAt": "...", "expiresAt": "...", "revokedAt": null } ],
  "securityEvents": [ { "type": "LOGIN_SUCCESS", "occurredAt": "...", "ip": "203.0.113.25", "deviceLabel": "..." } ],
  "preferences": { }
}
```

Excluded (secrets): password hash, token hashes, TOTP secret, recovery-code
hashes, MFA challenges. Rate limit: 1 export per hour per user `[TA]`.
Requires recent authentication (section 7 notes). Event `DATA_EXPORTED`.

## 11. CORS and CSRF

**CORS (API paths `/api/**`):**

| Setting | Value |
|---|---|
| Allowed origins | exactly the configured list: `chrome-extension://<prod-id>` and, in dev profiles only, `chrome-extension://<dev-id>`. No wildcards, no `null`. |
| Allowed methods | `GET, POST, PATCH, DELETE` |
| Allowed request headers | `Authorization, Content-Type` |
| Exposed headers | `Retry-After`, `X-Request-Id` (correlation id, added Step 2.4) |
| Allow credentials | **false** (no cookies are used) |
| Max age | 600 s `[TA]` |

The landing pages (`/app/verify-email`, `/app/reset-password`,
`/app/confirm-email`) are served by the backend on the **same origin** as the
API, so they need no CORS entry.

Note: Chrome extensions with host permission for the API may bypass CORS for
their own requests (NOT VERIFIED for MV3 service workers - check in the
foundation step). CORS here protects against **other websites** calling the API
from a user's browser; it is not an authentication control.

**CSRF exposure analysis:**
- CSRF works by making the victim's browser send a request with **ambient
  credentials** (cookies, HTTP auth) to our API. We use **no cookies and no
  HTTP auth**; every authenticated call needs the `Authorization: Bearer`
  header, which only our extension's code can add. A malicious site cannot add
  that header to a cross-site request without a CORS preflight, which our
  allow-list rejects.
- Public endpoints (register, login, forgot, refresh) carry all inputs in the
  JSON body; an attacker can already call them directly, so a forged browser
  request gains nothing (rate limits still apply).
- `Content-Type: application/json` is required (415 otherwise), which also
  blocks simple HTML form posts.
- Landing pages hold no session; their POSTs carry the email token in the body.
- Therefore Spring Security's CSRF protection is **disabled** for `/api/**`
  and the session policy is **STATELESS**. If cookies are ever introduced,
  this analysis must be redone (new ADR).

## 12. Rate limits (Bucket4j in-process, ADR-018) - defaults, all config

| Endpoint | Key | Default limit `[TA]` |
|---|---|---|
| register | IP | 5 / hour |
| register, resend-verification, forgot-password | normalised email | 3 / hour |
| resend-verification, forgot-password | IP | 10 / hour |
| login | IP | 20 / minute |
| login | normalised email | progressive lockout (section 4) |
| mfa/verify | challenge | 5 attempts (hard) |
| mfa/verify | IP | 20 / minute |
| refresh | refresh family | 10 / minute |
| refresh | IP | 60 / minute |
| reset-password, verify-email, email/confirm | IP | 20 / hour |
| export | user | 1 / hour |
| all authenticated endpoints | user | 120 / minute |

Exceeded -> `429` problem+json `rate-limited` + `Retry-After`. Client IP comes
from the configured trusted proxy header only.

## 13. Security events (ACC-14)

`REGISTERED, EMAIL_VERIFIED, LOGIN_SUCCESS, LOGIN_FAILED, ACCOUNT_LOCKED_TEMPORARILY,
MFA_REQUIRED, MFA_FAILED, MFA_ENABLED, MFA_DISABLED, MFA_RECOVERY_CODE_USED,
REFRESH_TOKEN_REUSE, LOGOUT, LOGOUT_ALL, SESSION_REVOKED, PASSWORD_RESET_REQUESTED,
PASSWORD_RESET, PASSWORD_CHANGED, EMAIL_CHANGE_REQUESTED, EMAIL_CHANGED,
GOOGLE_SIGN_IN, GOOGLE_LINKED, GOOGLE_UNLINKED, DATA_EXPORTED, ACCOUNT_DELETION_REQUESTED, ACCOUNT_DELETED`.

Never stored: passwords, tokens, codes, secrets. The API returns IPs masked
(e.g. `203.0.113.x`) `[TA]`; full IP only in the export (it is the user's data).

## 14. Remaining flow sheets

### 14.1 Refresh (ACC-05)

| Item | Detail |
|---|---|
| Fields | `refreshToken` (string, `rt_` + 43 chars) |
| Steps | hash -> `SELECT ... FOR UPDATE` by `token_hash` -> checks (exists, family not revoked, not rotated, not expired) -> insert new token row (same family, new expiry) -> set old `rotated_at`, `last_used_at` -> new access token (current `token_version`) |
| Errors | 400 validation-failed; 401 refresh-token-invalid (unknown/expired/revoked); 401 refresh-token-reused (rotated token presented -> family revoked); 429 rate-limited |
| Security notes | Only hashes stored; reuse revokes family + event + email; single-flight on the client; absolute + idle expiry; family limit per user (e.g. 20 active, oldest revoked) `[TA]` |

### 14.2 Forgot / reset password (ACC-06, ACC-07)

| Item | Detail |
|---|---|
| Fields | forgot: `email`; reset: `token` (43 chars), `newPassword` (same policy as register) |
| Steps | forgot -> always 202; if a verified or unverified user exists: RESET_PASSWORD token (32 bytes, SHA-256, 1 h, single use; older reset tokens invalidated) + email link `https://<API_BASE_URL>/app/reset-password#token=...`. Landing page form (new password twice) -> `POST /auth/reset-password` |
| On success | new Argon2 hash; token used; **all refresh families revoked**; `token_version++`; lockout counter cleared; unverified email becomes verified (the user proved inbox access) `[TA]`; events `PASSWORD_RESET`; notice email |
| Errors | 400 token-invalid (one message for unknown/expired/used); 400 validation-failed (`PASSWORD_TOO_SHORT`, `PASSWORD_COMMON`, ...); 429 |
| Security notes | No enumeration on forgot; token only in URL fragment; landing page `Referrer-Policy: no-referrer`, strict CSP; token consumed only on explicit submit; link base from config (T-MAIL-05); MFA users: reset does **not** disable TOTP - next login still needs the code `[TA]` |

### 14.3 Change email (ACC-09)

| Item | Detail |
|---|---|
| Fields | `newEmail`, `currentPassword`, `totpCode` (if MFA) |
| Steps | verify password (+TOTP) -> if `newEmail` is free: CHANGE_EMAIL token (24 h) with `new_email`, mail to the **new** address `https://<API_BASE_URL>/app/confirm-email#token=...`; notice to the **old** address ("an email change was requested; if not you, reset your password and sign out all devices"). If `newEmail` is taken: same 202, no token, notice to the new address's owner `[TA]` |
| Confirm | `POST /account/email/confirm {token}` -> re-check uniqueness inside the transaction -> update `email`, `email_normalized`, `email_verified_at`; event `EMAIL_CHANGED`; notice to old address |
| Errors | 400 validation-failed; 401 invalid-credentials / mfa-invalid; 400 token-invalid; 409 email-unavailable (only at confirm, only to the holder of a valid token); 429 |
| Security notes | Old address always informed; email unchanged until the new address is proven; uniqueness enforced by the DB unique index (race-safe) |

## 15. Sequence diagrams

### 15.1 Register + verify email

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant EXT as Extension (side panel + service worker)
  participant API as Spring Boot API
  participant DB as MySQL
  participant MAIL as Email provider
  participant LP as Landing page (API origin)

  U->>EXT: email, display name, accept terms + privacy
  EXT->>API: POST /api/v1/auth/register
  API->>API: rate limit (IP, email) and DTO validation
  API->>DB: SELECT user by email_normalized
  alt new email
    API->>API: Argon2 hash random one-time value (discarded)
    API->>DB: INSERT passwordless user (PENDING_VERIFICATION) + consent records
    API->>DB: INSERT email_tokens (VERIFY_EMAIL, sha256(token), 24h)
    API-->>MAIL: queue verification mail (after commit)
  else email exists
    API->>API: Argon2 hash random one-time value (discarded) - equal timing
    API-->>MAIL: queue new verification link or "someone tried to register" notice
  end
  API-->>EXT: 202 status CHECK_EMAIL (identical in all cases)
  MAIL-->>U: link https://API/app/verify-email with token in fragment
  U->>LP: open link (page does nothing yet)
  U->>LP: click Confirm
  LP->>API: POST /api/v1/auth/verify-email (token in body)
  API->>DB: find by sha256(token), check unused + unexpired, mark used, set email_verified_at, status ACTIVE
  API->>DB: INSERT security_events EMAIL_VERIFIED
  API-->>LP: 200 VERIFIED
  U->>EXT: use Forgot password to set a password after verification
  LP-->>U: "Verified - return to the extension"
  U->>EXT: click "I've verified - continue"
  EXT->>API: POST /api/v1/auth/login (see 15.2)
```

### 15.2 Login (password, no MFA)

```mermaid
sequenceDiagram
  autonumber
  participant EXT as Extension service worker
  participant API as Spring Boot API
  participant RL as Bucket4j limiter
  participant DB as MySQL

  EXT->>API: POST /api/v1/auth/login with email, password, deviceLabel
  API->>RL: check IP bucket and email lockout state
  alt limited or in lockout wait
    API-->>EXT: 429 rate-limited with Retry-After
  else allowed
    API->>DB: SELECT user by email_normalized (explicit SQL)
    alt no such user
      API->>API: argon2.matches(password, DUMMY_HASH) - same cost
      API->>RL: record failure for email key
      API-->>EXT: 401 invalid-credentials
    else user found
      API->>API: argon2.matches(password, user.password_hash)
      alt wrong password
        API->>RL: record failure - may start progressive wait
        API->>DB: INSERT security_events LOGIN_FAILED (and LOCKED event + email on first wait)
        API-->>EXT: 401 invalid-credentials (identical body)
      else unverified email
        API-->>EXT: 403 email-not-verified
      else ok
        API->>RL: reset email failures
        API->>DB: INSERT refresh_tokens (new family, sha256 hash, device label, expiries)
        API->>DB: INSERT security_events LOGIN_SUCCESS
        API->>API: sign ES256 access JWT (sub, iat, exp, jti, ver, kid)
        API-->>EXT: 200 accessToken, refreshToken, expiries, user
        EXT->>EXT: access token to memory + storage.session, refresh token to storage.local
      end
    end
  end
```

### 15.3 Refresh rotation and reuse attack

```mermaid
sequenceDiagram
  autonumber
  participant EXT as Real extension
  participant ATT as Attacker (stole refresh token R1)
  participant API as Spring Boot API
  participant DB as MySQL
  participant MAIL as Email provider

  Note over EXT,API: Normal rotation
  EXT->>API: POST /auth/refresh with R1
  API->>DB: SELECT token by sha256(R1) FOR UPDATE
  API->>DB: INSERT R2 (same family), UPDATE R1 rotated_at
  API-->>EXT: 200 new access token + R2
  EXT->>EXT: replace R1 with R2 in storage.local

  Note over ATT,API: Attacker replays the stolen, already rotated R1
  ATT->>API: POST /auth/refresh with R1
  API->>DB: SELECT token by sha256(R1) FOR UPDATE - rotated_at is set
  API->>DB: UPDATE all tokens of the family SET revoked_at, reason REUSE
  API->>DB: INSERT security_events REFRESH_TOKEN_REUSE
  API-->>MAIL: queue notice "a device was signed out because of unusual activity"
  API-->>ATT: 401 refresh-token-reused

  Note over EXT,API: Real extension is also signed out - safe failure
  EXT->>API: POST /auth/refresh with R2
  API->>DB: family revoked
  API-->>EXT: 401 refresh-token-invalid
  EXT->>EXT: clear tokens, show sign-in screen with explanation
```

### 15.4 Reset password

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant EXT as Extension
  participant API as Spring Boot API
  participant DB as MySQL
  participant MAIL as Email provider
  participant LP as Landing page (API origin)

  U->>EXT: Forgot password, enter email
  EXT->>API: POST /api/v1/auth/forgot-password
  API->>API: rate limit (IP, email)
  API->>DB: SELECT user by email_normalized
  opt user exists
    API->>DB: invalidate older RESET tokens, INSERT RESET_PASSWORD token hash (1h)
    API-->>MAIL: queue reset mail with link to /app/reset-password and token in fragment
  end
  API-->>EXT: 202 CHECK_EMAIL (same either way)
  U->>LP: open link, type new password twice, submit
  LP->>API: POST /api/v1/auth/reset-password with token and newPassword
  API->>API: password policy check, Argon2 hash
  API->>DB: mark token used, UPDATE password_hash, token_version + 1
  API->>DB: revoke all refresh families, clear lockout, INSERT PASSWORD_RESET event
  API-->>MAIL: queue "your password was changed" notice
  API-->>LP: 204
  LP-->>U: "Password changed - sign in again in the extension"
```

### 15.5 Change email

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant EXT as Extension
  participant API as Spring Boot API
  participant DB as MySQL
  participant MAIL as Email provider
  participant LP as Landing page (API origin)

  U->>EXT: new email + current password (+ TOTP code)
  EXT->>API: PATCH /api/v1/account/email (Bearer JWT)
  API->>API: verify password (+ TOTP), rate limit
  API->>DB: is new email free?
  alt free
    API->>DB: INSERT CHANGE_EMAIL token hash with new_email (24h)
    API-->>MAIL: confirm link to NEW address
  else taken
    API-->>MAIL: notice to the new address owner (no token)
  end
  API-->>MAIL: notice to OLD address "email change requested"
  API->>DB: INSERT EMAIL_CHANGE_REQUESTED event
  API-->>EXT: 202 CHECK_EMAIL
  U->>LP: open link from new inbox, click Confirm
  LP->>API: POST /api/v1/account/email/confirm with token
  API->>DB: check token, re-check uniqueness, UPDATE email + email_normalized + verified time
  API->>DB: INSERT EMAIL_CHANGED event
  API-->>MAIL: notice to OLD address "email was changed"
  API-->>LP: 200 EMAIL_CHANGED
```

### 15.6 Google sign-in (optional)

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant EXT as Extension service worker
  participant ID as chrome.identity
  participant G as Google sign-in (OIDC)
  participant API as Spring Boot API
  participant JWKS as Google JWKS
  participant DB as MySQL

  EXT->>EXT: create random nonce (kept in memory)
  EXT->>ID: launchWebAuthFlow(Google auth URL, response_type id_token, client_id, redirect chromiumapp.org, nonce)
  ID->>G: open Google sign-in window
  U->>G: choose account, consent
  G-->>ID: redirect to chromiumapp.org with id_token in fragment
  ID-->>EXT: final URL
  EXT->>EXT: extract id_token, check nonce claim locally
  EXT->>API: POST /api/v1/auth/google with idToken, nonce, deviceLabel, consent versions
  API->>JWKS: fetch keys (cached, refresh on unknown kid)
  API->>API: verify signature, iss, aud = our client id, exp, nonce, email_verified true
  API->>DB: find oauth_identities (GOOGLE, sub)
  alt already linked
    API->>API: MFA? then challenge, else issue tokens
    API-->>EXT: 200 TokenResponse (or mfaRequired)
  else not linked and email unknown
    API->>DB: INSERT users ACTIVE (no password) + consent_records + oauth_identities
    API-->>EXT: 200 TokenResponse
  else not linked and an account with that email exists
    API-->>EXT: 409 account-link-required (never auto-link)
    EXT-->>U: "Sign in with your password, then link Google in Settings"
  end
```

### 15.7 Login with TOTP

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant EXT as Extension
  participant API as Spring Boot API
  participant DB as MySQL

  U->>EXT: email + password
  EXT->>API: POST /api/v1/auth/login
  API->>API: password ok, account has mfa_enabled
  API->>DB: INSERT mfa_challenges (sha256(mfaToken), 5 min, attempts 0)
  API-->>EXT: 200 mfaRequired true, mfaToken, expiresAt (no access or refresh token)
  EXT-->>U: ask for 6-digit code (or a recovery code)
  U->>EXT: code
  EXT->>API: POST /api/v1/auth/mfa/verify with mfaToken and code
  API->>DB: load challenge FOR UPDATE, check unused, unexpired, attempts below 5
  API->>API: decrypt TOTP secret (AES-GCM, key by key_id), check steps now-1..now+1
  alt valid and step newer than last_used_step
    API->>DB: mark challenge used, set last_used_step, new refresh family
    API->>DB: INSERT LOGIN_SUCCESS (amr pwd+otp)
    API-->>EXT: 200 TokenResponse
  else invalid
    API->>DB: attempts + 1, INSERT MFA_FAILED
    API-->>EXT: 401 mfa-invalid (challenge dead after 5 attempts)
  end
```

## 16. Traceability

| Requirement | Sections |
|---|---|
| ACC-01 Register | 2, 15.1 |
| ACC-02 Email verification | 3, 15.1 |
| ACC-03 Login | 4, 5, 15.2 |
| ACC-04 Logout | 5.3, 7 |
| ACC-05 Refresh | 5.3, 14.1, 15.3 |
| ACC-06/07 Forgot/reset | 14.2, 15.4 |
| ACC-08 Change password | 7 |
| ACC-09 Change email | 14.3, 15.5 |
| ACC-10 Google | 8, 15.6 |
| ACC-11 TOTP | 9, 15.7 |
| ACC-12 Profile | 7 (`/me`) |
| ACC-13 Sessions | 5.3, 7 |
| ACC-14 Security events | 13 |
| ACC-15 Delete | 10 |
| ACC-16 Export | 10 |
| ACC-17 Consent | 2 |

## 17. Open points

| ID | Question |
|---|---|
| D4 | (Part F, not provided) Account deletion policy: IMMEDIATE or GRACE_PERIOD, and what is retained. Design supports both via config. Links U-8. |
| U-27 | Extra endpoint `POST /api/v1/auth/reauth` (recent authentication for export and other sensitive actions) - approve adding it to the endpoint list? |
| U-28 | Common-password deny-list source and size (licence check under W8). |
| U-29 | Google OIDC values (issuer strings, JWKS URL, implicit `id_token` support via launchWebAuthFlow) and whether `getAuthToken` details above are current - verify against Google and Chrome docs before implementing ACC-10. |
