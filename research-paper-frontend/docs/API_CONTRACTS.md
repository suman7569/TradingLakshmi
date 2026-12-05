# API and Message Contracts

Step 1.7 - 2026-11-29. Two kinds of contract:
1. **Backend HTTP API** (`/api/v1`), drafted as OpenAPI 3.1 in
   `backend/src/main/resources/openapi/openapi.yaml` (backend branch). That
   file is the source of truth for DTO shapes; this document summarises it.
2. **Extension message contracts** between extension contexts (side panel,
   popup, options, service worker, offscreen document, bundled pages).

Plus the requirement map (section 6): every requirement -> screen
(FRONTEND_DESIGN) and/or endpoint and/or message.

Tags: `[TA]`, `[UBD]`, `[PI]`, `NOT VERIFIED`. **Proposed** = endpoint not in
AUTH_DESIGN; added because a requirement needs it; owner approval needed.

## 1. Backend API conventions

| Item | Rule |
|---|---|
| Base path | `/api/v1` (version in path; breaking change -> `/api/v2`, old version kept for one extension release `[TA]`) |
| Format | JSON only; `Content-Type: application/json` required on bodies (else 415) |
| Auth | `Authorization: Bearer <access JWT>` (ES256, 15 min, AUTH_DESIGN 5); public endpoints marked `none` |
| IDs | Only UUIDv7 `public_id`s leave the backend (ADR-016) |
| Times | ISO 8601 UTC strings |
| Unknown fields | Rejected (400 `validation-failed`) - every request schema has `additionalProperties: false`; A1 contract |
| Errors | RFC 9457 `application/problem+json` with `type`, `title`, `status`, `detail`, `instance`, `correlationId`, optional `errors[]` (section 3) |
| Rate limits | Bucket4j in-process (ADR-018), defaults below (config, A5); 429 + `Retry-After` |
| CORS | Allowed origins = configured extension ids only; no credentials (AUTH_DESIGN 11) |
| A1 | No endpoint accepts or returns Kite/Gemini keys or tokens, prompts, market data or journal entries. The only "token" fields are our own backend tokens. |

## 2. Endpoint catalogue (36 operations)

Auth: **none** = public, **JWT** = bearer. Rate limits: key -> limit.
Errors list problem slugs (section 3); every endpoint can also return
`429 rate-limited`, `500 internal-error`, `415 unsupported-media-type` (bodies).

| # | Method + path | operationId | Auth | Request DTO | Success | Errors | Rate limit | Req | Status |
|---|---|---|---|---|---|---|---|---|---|
| 1 | GET `/legal/versions` | getLegalVersions | none | - | 200 `LegalVersionsResponse` | - | ip 60/min | ACC-17, LEG-02/03 | **Proposed** |
| 2 | POST `/auth/register` | register | none | `RegisterRequest` | 202 `StatusResponse{CHECK_EMAIL}` | validation-failed, consent-version-outdated | ip 5/h; email 3/h | ACC-01, ACC-17 | AUTH_DESIGN |
| 3 | POST `/auth/verify-email` | verifyEmail | none | `TokenRequest` | 200 `{VERIFIED}` | token-invalid | ip 20/h | ACC-02 | AUTH_DESIGN |
| 4 | POST `/auth/resend-verification` | resendVerification | none | `EmailRequest` | 202 `{CHECK_EMAIL}` | validation-failed | ip 10/h; email 3/h | ACC-02 | AUTH_DESIGN |
| 5 | POST `/auth/login` | login | none | `LoginRequest` | 200 `TokenResponse` \| `MfaRequiredResponse` | validation-failed, invalid-credentials, email-not-verified, account-deletion-pending | ip 20/min; email progressive lockout | ACC-03 | AUTH_DESIGN |
| 6 | POST `/auth/mfa/verify` | verifyMfa | none (mfaToken) | `MfaVerifyRequest` | 200 `TokenResponse` | mfa-invalid, mfa-challenge-expired | challenge 5 attempts; ip 20/min | ACC-11 | AUTH_DESIGN |
| 7 | POST `/auth/google` | signInWithGoogle | none | `GoogleSignInRequest` | 200 `TokenResponse` \| `MfaRequiredResponse` | google-token-invalid, account-link-required, consent-version-outdated | ip 20/min | ACC-10 | AUTH_DESIGN (optional, U-6) |
| 8 | POST `/auth/refresh` | refreshTokens | none (body) | `RefreshRequest` | 200 `TokenResponse` | refresh-token-invalid, refresh-token-reused | family 10/min; ip 60/min | ACC-05 | AUTH_DESIGN |
| 9 | POST `/auth/reauth` | reauthenticate | JWT | `ReauthRequest` | 200 `TokenResponse` | invalid-credentials, mfa-invalid | user 10/h | ACC-16 | **Proposed (U-27)** |
| 10 | POST `/auth/cancel-deletion` | cancelDeletion | none | `CancelDeletionRequest` | 200 `{DELETION_CANCELLED}` | invalid-credentials, deletion-not-pending | ip 20/min; email lockout | ACC-15 | **Proposed** (GRACE_PERIOD only) |
| 11 | POST `/auth/logout` | logout | JWT | `RefreshRequest` | 204 | unauthorized | user 120/min | ACC-04 | AUTH_DESIGN |
| 12 | POST `/auth/logout-all` | logoutAll | JWT | - | 204 | unauthorized | user 120/min | ACC-04, ACC-13 | AUTH_DESIGN |
| 13 | POST `/auth/forgot-password` | forgotPassword | none | `EmailRequest` | 202 `{CHECK_EMAIL}` | validation-failed | ip 10/h; email 3/h | ACC-06 | AUTH_DESIGN |
| 14 | POST `/auth/reset-password` | resetPassword | none | `ResetPasswordRequest` | 204 | token-invalid, validation-failed | ip 20/h | ACC-07 | AUTH_DESIGN |
| 15 | GET `/me` | getMe | JWT | - | 200 `MeResponse` | unauthorized | user 120/min | ACC-12 | AUTH_DESIGN |
| 16 | PATCH `/me` | updateProfile | JWT | `UpdateProfileRequest` | 200 `MeResponse` | validation-failed, unauthorized | user 120/min | ACC-12 | **Proposed** |
| 17 | PATCH `/account/password` | changePassword | JWT | `ChangePasswordRequest` | 204 | validation-failed, invalid-credentials, mfa-invalid | user 10/h | ACC-08 | AUTH_DESIGN |
| 18 | PATCH `/account/email` | changeEmail | JWT | `ChangeEmailRequest` | 202 `{CHECK_EMAIL}` | validation-failed, invalid-credentials, mfa-invalid | user 5/h | ACC-09 | AUTH_DESIGN |
| 19 | POST `/account/email/confirm` | confirmEmailChange | none | `TokenRequest` | 200 `{EMAIL_CHANGED}` | token-invalid, email-unavailable | ip 20/h | ACC-09 | AUTH_DESIGN |
| 20 | POST `/account/consents` | acceptConsents | JWT | `ConsentRequest` | 204 | validation-failed, consent-version-outdated | user 20/h | ACC-17 | **Proposed** |
| 21 | GET `/account/sessions` | listSessions | JWT | - | 200 `SessionDto[]` | unauthorized | user 120/min | ACC-13 | AUTH_DESIGN |
| 22 | DELETE `/account/sessions/{id}` | revokeSession | JWT | - | 204 | not-found | user 120/min | ACC-13 | AUTH_DESIGN |
| 23 | GET `/account/security-events` | listSecurityEvents | JWT | query `cursor`, `limit` (1-100) | 200 `SecurityEventPage` | validation-failed | user 120/min | ACC-14 | AUTH_DESIGN |
| 24 | POST `/account/delete` | deleteAccount | JWT | `DeleteAccountRequest` | 202 `DeleteAccountResponse` | validation-failed, invalid-credentials, mfa-invalid | user 5/h | ACC-15 | AUTH_DESIGN |
| 25 | GET `/account/export` | exportAccount | JWT (recent auth) | - | 200 `AccountExport` (attachment) | recent-auth-required | user 1/h | ACC-16 | AUTH_DESIGN |
| 26 | POST `/account/mfa/totp/setup` | setupTotp | JWT | `PasswordOnlyRequest` | 200 `TotpSetupResponse` | invalid-credentials, mfa-already-enabled | user 10/h | ACC-11 | AUTH_DESIGN (optional) |
| 27 | POST `/account/mfa/totp/confirm` | confirmTotp | JWT | `CodeRequest` | 200 `RecoveryCodesResponse` | mfa-invalid | user 10/min | ACC-11 | AUTH_DESIGN |
| 28 | POST `/account/mfa/totp/disable` | disableTotp | JWT | `DisableTotpRequest` | 204 | invalid-credentials, mfa-invalid | user 10/h | ACC-11 | AUTH_DESIGN |
| 29 | POST `/account/link/google` | linkGoogle | JWT | `LinkGoogleRequest` | 204 | invalid-credentials, already-linked, google-token-invalid | user 10/h | ACC-10 | AUTH_DESIGN (optional) |
| 30 | DELETE `/account/link/google` | unlinkGoogle | JWT | `PasswordOnlyRequest` | 204 | invalid-credentials, last-sign-in-method | user 10/h | ACC-10 | **Proposed** (event GOOGLE_UNLINKED had no endpoint) |
| 31 | GET `/account/preferences` | getPreferences | JWT | - | 200 `PreferencesDto` | not-found (never synced) | user 120/min | ADV-05, UI-06 | **Proposed** |
| 32 | PUT `/account/preferences` | putPreferences | JWT | `PreferencesDto` (with `version`) | 200 `PreferencesDto` | validation-failed, version-conflict, payload-too-large | user 30/min | ADV-05 | **Proposed** |
| 33 | DELETE `/account/preferences` | deletePreferences | JWT | - | 204 | - | user 30/min | ADV-05 (sync off) | **Proposed** |
| 34 | GET `/account/alert-rules` | listAlertRules | JWT | - | 200 `AlertRuleDto[]` | - | user 120/min | ADV-03/05 | **Proposed (U-31)** |
| 35 | PUT `/account/alert-rules/{id}` | putAlertRule | JWT | `AlertRuleDto` | 200 `AlertRuleDto` | validation-failed, version-conflict, limit-reached | user 60/min | ADV-03/05 | **Proposed (U-31)** |
| 36 | DELETE `/account/alert-rules/{id}` | deleteAlertRule | JWT | - | 204 | not-found | user 60/min | ADV-03/05 | **Proposed (U-31)** |

All authenticated endpoints also share the per-user ceiling of 120/min
(AUTH_DESIGN 12). Not under `/api/v1` (served by the backend, same origin):
landing pages `GET /app/verify-email`, `/app/reset-password`,
`/app/confirm-email` (HTML, AUTH_DESIGN 3) and `GET /actuator/health/readiness`
(B5; no other actuator endpoint exposed).

### 2.1 Main DTOs (full schemas in openapi.yaml)

| DTO | Fields (constraints) |
|---|---|
| `RegisterRequest` | email (email, <=254), displayName? (1-64), acceptedTermsVersion, acceptedPrivacyVersion (`^[A-Za-z0-9._-]{1,32}$`); password is set after email verification through reset |
| `LoginRequest` | email, password (1-128), deviceLabel? (<=80, no control chars) |
| `MfaVerifyRequest` | mfaToken (43-char base64url) + exactly one of code (`^[0-9]{6}$`) / recoveryCode (`^[A-Z2-7]{10}$`) |
| `RefreshRequest` | refreshToken (`^rt_[A-Za-z0-9_-]{43}$`) |
| `TokenResponse` | accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt, tokenType `Bearer`, user {id, displayName, emailVerified, mfaEnabled} |
| `MeResponse` | id, email, displayName, emailVerified, mfaEnabled, createdAt, linkedProviders [GOOGLE] |
| `SessionDto` | id (family public id), deviceLabel, createdAt, lastUsedAt, expiresAt, current |
| `SecurityEventPage` | items [{type, occurredAt, ipMasked, deviceLabel}], nextCursor |
| `PreferencesDto` | version (optimistic lock), prefs {schemaVersion, theme, chain{columns[], windowSize, flashOnChange}, watchlist{underlyings[]}, ui{density, locale}} - allow-list, everything else rejected |
| `AlertRuleDto` | id, label, underlying, metric, comparator, enabled, version - **no threshold** (U-31) |
| `AccountExport` | schemaVersion 1, exportedAt, account, consents, sessions, securityEvents, preferences, alertRules - no hashes/secrets |

## 3. Problem-details catalogue (stable `type` codes)

`type` = `https://<API_BASE_URL>/problems/<slug>`. Slugs are a **stable
contract**: never renamed, only added. The extension maps slugs (not
messages) to UI text.

| Slug | Status | Meaning | Extension UI reaction |
|---|---|---|---|
| `validation-failed` | 400 | DTO/bean validation failed; `errors[]` has `{field, code}` | Inline field errors |
| `token-invalid` | 400 | Email/reset/confirm token unknown, expired, used or superseded | "Link invalid or expired - request a new one" |
| `mfa-invalid` | 400/401 | Wrong TOTP/recovery code | Inline code error |
| `unauthorized` | 401 | Missing/invalid/expired access JWT | Try refresh once (single-flight), else token-expired state |
| `invalid-credentials` | 401 | Wrong email/password (identical body for unknown email) | Inline "email or password incorrect" |
| `mfa-challenge-expired` | 401 | MFA challenge timed out or exhausted | Back to login |
| `google-token-invalid` | 401 | Google ID token failed verification | "Google sign-in failed" |
| `refresh-token-invalid` | 401 | Unknown/expired/revoked refresh token | Clear tokens, sign-in screen |
| `refresh-token-reused` | 401 | Reuse detected; family revoked | Clear tokens, explain "signed out for safety" |
| `email-not-verified` | 403 | Correct password, email unverified | Verify notice + resend |
| `account-deletion-pending` | 403 | GRACE_PERIOD deletion pending | Offer "Cancel deletion" |
| `recent-auth-required` | 403 | Sensitive action needs fresh password | Ask password -> `/auth/reauth` -> retry |
| `forbidden` | 403 | Authenticated but not allowed (added Step 2.4, ADR-029) | Bug / refresh session |
| `not-found` | 404 | Resource missing or not yours | Refresh list |
| `method-not-allowed` | 405 | HTTP method not supported for the resource (added Step 2.4) | Bug |
| `not-acceptable` | 406 | Client does not accept JSON (added Step 2.4) | Bug |
| `consent-version-outdated` | 409 | Terms/privacy version changed; body `currentVersions` | Show consent screen |
| `account-link-required` | 409 | Google email belongs to an existing account | "Sign in with password, then link Google" |
| `email-unavailable` | 409 | New email taken at confirm time | Message on landing page |
| `mfa-already-enabled` | 409 | TOTP already on | Refresh account |
| `already-linked` | 409 | Google already linked | Refresh account |
| `last-sign-in-method` | 409 | Unlinking would leave no way to sign in | "Set a password first" |
| `deletion-not-pending` | 409 | Cancel called without a pending deletion | Refresh |
| `version-conflict` | 409 | Optimistic lock failed; body `serverVersion` | Reload, newest wins, notify (ADV-05) |
| `payload-too-large` | 413 | Body over limit (prefs 16 KB) | Error |
| `unsupported-media-type` | 415 | Not JSON | Bug |
| `limit-reached` | 422 | Per-user resource cap (alert rules) | "Limit reached" |
| `rate-limited` | 429 | Bucket exhausted; `Retry-After` | Wait/countdown |
| `internal-error` | 500 | Unexpected; correlation id only | backend-down state if repeated |

## 4. Backend client behaviour in the extension

- One client in the **service worker**; UI calls it with message `api.call`
  (section 5) so tokens never live in page contexts beyond the SW (ADR-019).
- Access token attached from memory/`storage.session`; on `unauthorized` the
  client runs **one** single-flight `/auth/refresh` and retries the original
  request once.
- Network error, timeout (10 s `[TA]`) or 5xx -> `BACKEND_UNAVAILABLE` ->
  backend-down state (FRONTEND 4.1); never blocks local features (ADR-003).
- Responses validated with zod schemas generated from openapi.yaml (tool
  chosen under W8 in the build step; hand-written zod until then).

## 5. Extension message contracts

### 5.1 Envelope and rules (F3)

```ts
// request
{ v: 1, id: string /* uuid */, type: MessageType, payload: unknown }
// response
{ v: 1, id: string, ok: true, data: unknown } | { v: 1, id: string, ok: false, error: { code: AppErrorCode, message: string, retryable: boolean, details?: SafeDetails } }
// event (no response): { v: 1, type: EventType, payload: unknown }
```

- Implemented in Step 2.3 (ADR-028): contracts + AppError in `packages/shared/src/{bus,errors}`,
  transport in `extension/src/core/bus` (client, server, sender check). `details` carries
  `AppError.safeDetails` (e.g. `VAULT_WAIT {until}`), redacted again; the error's `cause`
  never crosses contexts. The response `id` echoes the request id (`''` if the request had none).
- Transport: `chrome.runtime.sendMessage` for request/response;
  long-lived `chrome.runtime.connect` ports for streams (`chain:<id>`,
  `ai:<id>`); `postMessage` between the offscreen document and its workers.
- **Sender validation** on every receiver: `sender.id === chrome.runtime.id`;
  `sender.url` must start with `chrome-extension://<own id>/`; the page path
  decides the **context** (`sidepanel.html` -> SIDE_PANEL, `popup.html` ->
  POPUP, `options.html` -> OPTIONS, `offscreen.html` -> OFFSCREEN,
  `order-handoff.html` -> HANDOFF); the message's allowed-sender list is
  checked; anything else -> `FORBIDDEN_SENDER` and logged. No
  `externally_connectable`, no content scripts (ADR-008), so no outside sender
  exists; the check is defence in depth.
- Every payload and response parsed with zod (unknown keys rejected); failure ->
  `INVALID_MESSAGE`.
- Timeout per message type (table); caller rejects with `MESSAGE_TIMEOUT`.
- Secrets in messages: only `ai.getKey` returns a secret, only to
  SIDE_PANEL/OFFSCREEN; the redacting logger never logs payloads of
  messages flagged `sensitive`.

Context codes: SP = side panel, PU = popup, OP = options page, SW = service
worker, OS = offscreen document, HO = order hand-off page.

### 5.2 Request/response messages

| Message | From -> To | Payload (zod sketch) | Response | Timeout | Req |
|---|---|---|---|---|---|
| `vault.status` | SP, PU, OP -> SW | `{}` | `{exists, unlocked, autoLockAt: epochMs \| null, waitUntil: epochMs \| null, failures, idleMinutes, idleChoicesMinutes}` (built Step 4.5, ADR-043) | 5 s | KITE-02 |
| `vault.create` | SP -> SW | `{passphrase: string.min(cfg), kite: {apiKey: string.min(1), apiSecret: string.min(1)}}` **sensitive** | `{ok: true}` | 20 s | KITE-01/02 |
| `vault.unlock` | SP, OP -> SW | `{passphrase: string}` **sensitive** | `{unlocked: true}` \| error `VAULT_WRONG_PASSPHRASE` / `VAULT_WAIT {until}` | 20 s (PBKDF2) | KITE-02 |
| `vault.lock` | SP, PU, OP -> SW | `{}` | `{}` (Step 4.5) | 5 s | KITE-02 |
| `vault.changePassphrase` | SP, OP -> SW | `{currentPassphrase, newPassphrase}` **sensitive** | `{}` (Step 4.5: verify + re-encrypt all entries in one storage write) | 120 s | KITE-02 |
| `vault.setAutoLock` | SP, OP -> SW | `{idleMinutes: one of config choices}` | `{}` (Step 4.5) | 5 s | KITE-02 |
| `vault.reset` | SP, OP -> SW | `{confirm: literal('RESET')}` | `{remote: INVALIDATED \| FAILED \| NOT_NEEDED}` (Step 4.5 wipe-all; works locked; disconnects Kite first) | 20 s | KITE-07 |
| `vault.setGeminiKey` | SP, OP -> SW | `{apiKey: string.min(1)}` **sensitive** | `{ok, last4}` | 10 s | AI-01 |
| `vault.removeGeminiKey` | SP, OP -> SW | `{}` | `{ok}` | 5 s | AI-01 |
| `kite.status` | SP, PU, OP, OS -> SW | `{}` | `KiteStatus {state, since, userIdMasked, shortName, vaultUnlocked, expiresAt, staleSince, reason}` (built Step 4.3, ADR-041; state = NOT_CONFIGURED/LOCKED/DISCONNECTED/CONNECTING/CONNECTED/EXPIRED/ERROR) | 5 s | KITE-08 |
| `kite.login.prepare` | SP -> SW | `{}` | `{loginUrl: url}` | 5 s | KITE-03 |
| `kite.login.complete` | SP -> SW | `{finalUrl: url}` | `KiteStatus` | 20 s | KITE-03/04 |
| `kite.login.cancel` | SP -> SW | `{}` | `KiteStatus` (Step 4.3: login window closed -> DISCONNECTED) | 5 s | KITE-03 |
| `kite.disconnect` | SP, PU, OP -> SW | `{}` | `{status: KiteStatus, remote: INVALIDATED \| FAILED \| NOT_NEEDED}` (Step 4.3) | 15 s | KITE-06 |
| `kite.forget` | OP, SP -> SW | `{confirm: literal('FORGET')}` | `KiteStatus` (Step 4.3) | 15 s | KITE-07 |
| `kite.checkConnection` | SP, OP -> SW | `{}` | `KiteStatus` (Step 4.3: `GET /user/profile`; 403 TokenException -> EXPIRED) | 15 s | KITE-05/08 |
| `kite.testConnection` | OP, SP -> SW | `{}` | `{ok, kiteUserId}` | 10 s | KITE-01 |
| `kite.rest` | OS -> SW | `{endpoint: enum(K4..K9), params: object}` | `{data}` \| Kite AppError (KITE 5.4) | per endpoint +5 s | MKT-01..04, ANA-03 |
| `market.status` | SP, PU -> SW | `{}` | `{status: enum(MKT-07), nextChangeAt?, holidayName?}` | 2 s | MKT-07 |
| `market.ws.subscriptions` | SP, PU -> SW | `{subscriptions: [{instrumentToken, mode}]}` | `WebSocketStatus` (configured cap; desired token/mode set) | 10 s | MKT-05 |
| `offscreen.ws.configure` | SW -> OS | `{credentials: {apiKey, accessToken} \| null, subscriptions}` (**sensitive**) | `WebSocketStatus` | 10 s | MKT-05 |
| `market.ws.ticks` | OS -> extension pages | `{ticks: MarketTick[]}` (batched, direct runtime event; not a request/reply bus message) | - | configured batch interval | MKT-05 |
| `market.underlyings` | SP -> OS | `{}` | `[{symbol, exchange, expiries: date[]}]` | 5 s | MKT-02, UI-02 |
| `market.instruments.status` | SP, PU, OP -> SW | `{}` | `InstrumentsStatus {state: IDLE\|NEEDS_KITE\|RUNNING\|DONE\|FAILED, activeDate, targetDate, exchanges[{exchange, state, rows, badRows, bytes, totalBytes}], error, nextAttemptAt, updatedAt}` (Step 5.1, ADR-044) | 5 s | MKT-01 |
| `market.instruments.load` | SP, OP -> SW | `{force?: boolean}` | `InstrumentsStatus` - starts/resumes in the background (Step 5.1: the SW orchestrates, the offscreen Web Worker parses; was SW,SP -> OS in the draft) | 10 s | MKT-01 |
| `offscreen.instruments.run` | SW -> OS | `InstrumentsJob` (one exchange; carries the access token - **sensitive**) | `{rows, badRows, skipped: {reason: count}, bytes, offMainThread}` | 600 s | MKT-01 |
| `market.instruments.progress` | OS -> SW | `{jobId, exchange, rows, badRows, bytes, totalBytes}` (throttled 250 ms) | `{}` | 5 s | MKT-01 |
| `chain.open` | SP -> OS | `{underlying, expiry, windowStrikes: int 1..50, pinned?: boolean}` | `{chainId, port: 'chain:<id>', strikes: number[], atm}` | 15 s | MKT-04/05/06, UI-03 |
| `chain.update` | SP -> OS | `{chainId, windowStrikes?, pinned?}` | `{strikes, atm}` | 5 s | MKT-06 |
| `chain.close` | SP -> OS | `{chainId}` | `{ok}` | 2 s | MKT-05 |
| `analytics.snapshot` | SP -> OS | `{chainId}` | `AnalyticsResult` (ANALYTICS_DESIGN outputs) | 5 s | ANA-01..06, UI-04 |
| `analytics.history` | SP -> OS | `{underlying, expiry, from: iso, to: iso}` | `[{ts, pcrOi, pcrVol, maxPain, spot}]` | 10 s | ANA-07, UI-05 |
| `analytics.diff` | SP -> OS | `{chainId, windowMinutes: enum(cfg)}` | `RecentChanges` (AI_DESIGN 4.2) \| `NOT_ENOUGH_HISTORY` | 5 s | AI-04 |
| `ai.context.build` | SP -> OS | `{chainId, template: enum(...), windowMinutes?}` | `AiContext` (ai-context.v1) | 5 s | AI-02..05 |
| `ai.getKey` | SP, OS -> SW | `{}` **sensitive** | `{apiKey}` \| `VAULT_LOCKED` / `AI_DISABLED` | 3 s | AI-01..05 |
| `alerts.rules.save` | SP -> SW | `AlertRule` (local, incl. threshold) | `{ok, id}` | 3 s | ADV-03 |
| `alerts.rules.delete` | SP -> SW | `{id}` | `{ok}` | 3 s | ADV-03 |
| `order.handoff.create` | SP -> SW | `{orders: BasketOrder[] (1..10)}` | `{handoffId}`; SW opens `order-handoff.html#<id>` | 3 s | UI-11 |
| `order.handoff.get` | HO -> SW | `{handoffId}` | `{orders, apiKey, basketUrl}` (single use, 5 min) | 3 s | UI-11 |
| `api.call` | SP, PU, OP -> SW | `{operationId: enum(openapi operationIds), params?, body?}` | `{status, data}` \| `{problem}` | 15 s | all ACC, ADV-05 |
| `auth.session` | SP, PU, OP -> SW | `{}` | `{signedIn, user?: UserSummary}` | 2 s | ACC-03 |
| `prefs.sync` | SP, OP -> SW | `{direction: enum(PUSH, PULL)}` | `{version}` \| `version-conflict` | 15 s | ADV-05 |
| `data.clearLocal` | OP -> SW | `{scope: enum(MARKET, AI_HISTORY, JOURNAL, ALL), confirm: string}` | `{ok}` | 30 s | KITE-07, ACC-15, LEG-02 |
| `offscreen.ensure` | SW -> (internal) | - | - | - | ADR-005 |

`api.call` carries backend tokens only inside the SW (it adds the header);
the page sends `operationId` + DTO, never a token. Login/refresh responses
are consumed by the SW, which returns only `UserSummary` to the page.

### 5.3 Events and streams (no response)

| Event / port | From -> To | Payload | Req |
|---|---|---|---|
| `kite.status.changed` | SW -> all | Built in Step 4.3 as a `chrome.storage.onChanged` notification for `storage.session 'kite.status'`; pages then call `kite.status` (masked view) - ADR-041 | KITE-05/08, UI-08 |
| `vault.changed` | SW -> all | `{unlocked}` | KITE-02 |
| `market.status.changed` | SW -> all | `{status, nextChangeAt}` | MKT-07, UI-08 |
| `auth.changed` | SW -> all | `{signedIn, reason?: 'REUSE' \| 'EXPIRED' \| 'LOGOUT'}` | ACC-03/04/05 |
| port `chain:<id>` | OS -> SP | `ChainBatch {ts, ticks: [{token, ltp, chgPct, oi, oiChg, vol, tag, lastTickAt}], analytics?: AnalyticsResult, freshness}` every 250 ms | MKT-05, MKT-08, UI-03/04 |
| port `ws:status` | OS -> SW | `{connected, lastMessageAt, reconnectAttempt}` | MKT-05/08 |
| `alerts.fired` | OS -> SW (-> notification) | `{ruleId, firedAt, observedValue}` | ADV-03 |
| port `ai:<id>` (offscreen fallback only) | OS -> SP | `{chunk}` / `{done, usage}` / `{error}` | AI-02..05 |

Direct storage access (no message): journal CRUD and onboarding flags are
read/written by the side panel/options page through the shared storage module
(IndexedDB `journal`, `storage.local onboarding`), because only those pages
use them `[TA]`.

## 6. Requirement map (77/77)

Screen ids: W Welcome, R Register, V Verify notice, L Login/MFA, F
Forgot/Reset, AC Account, KW Kite wizard, VU Vault unlock, DB Dashboard
(tabs Chain/Charts/AI/Alerts/Journal), ST Settings, AB About/Disclaimer, OT
Onboarding tour, PU Popup, HO Order hand-off. Endpoint numbers from section 2.

| Req | Screen | Endpoint | Message |
|---|---|---|---|
| ACC-01 Register | R | #1, #2 | api.call |
| ACC-02 Verify email | V, landing page | #3, #4 | api.call |
| ACC-03 Login | L | #5 | api.call, auth.session, auth.changed |
| ACC-04 Logout | AC, ST | #11, #12 | api.call, auth.changed |
| ACC-05 Refresh | (background) | #8 | SW internal, auth.changed |
| ACC-06 Forgot | F | #13 | api.call |
| ACC-07 Reset | landing page | #14 | - |
| ACC-08 Change password | AC | #17 | api.call |
| ACC-09 Change email | AC, landing page | #18, #19 | api.call |
| ACC-10 Google | L, AC | #7, #29, #30 | api.call |
| ACC-11 TOTP | L, AC | #6, #26-#28 | api.call |
| ACC-12 Profile | AC | #15, #16 | api.call |
| ACC-13 Sessions | AC | #21, #22, #12 | api.call |
| ACC-14 Security events | AC | #23 | api.call |
| ACC-15 Delete | AC (danger zone) | #24, #10 | api.call, data.clearLocal |
| ACC-16 Export | AC | #25, #9 | api.call |
| ACC-17 Consent | R, consent screen | #1, #2, #20 | api.call |
| KITE-01 Wizard | KW | - | vault.create, kite.testConnection |
| KITE-02 Vault | KW, VU, ST | - | vault.* , vault.changed |
| KITE-03 Connect | KW, DB status bar | - | kite.login.prepare/complete |
| KITE-04 Token exchange | (SW) | - | kite.login.complete |
| KITE-05 Expiry | DB banner, PU | - | kite.status.changed |
| KITE-06 Disconnect | ST, PU | - | kite.disconnect |
| KITE-07 Forget | ST | - | kite.forget, vault.reset, data.clearLocal |
| KITE-08 Status | DB status bar, PU | - | kite.status, kite.status.changed |
| MKT-01 Instruments | DB (loading state) | - | market.instruments.load, kite.rest |
| MKT-02 Universe | DB selectors | - | market.underlyings |
| MKT-03 Spot | DB status bar | - | kite.rest, port chain |
| MKT-04 Chain window | DB Chain | - | chain.open, kite.rest |
| MKT-05 WebSocket | DB Chain | - | port chain, port ws:status |
| MKT-06 Re-centre | DB Chain | - | chain.update |
| MKT-07 Market status | DB banner, PU | - | market.status, market.status.changed |
| MKT-08 Stale | DB banner, cells | - | port chain (freshness), ws:status |
| ANA-01 PCR | DB cards | - | analytics.snapshot, port chain |
| ANA-02 Max pain | DB cards, Charts | - | analytics.snapshot |
| ANA-03 OI change | DB Chain | - | port chain, kite.rest (K9) |
| ANA-04 Build-up | DB Chain tags | - | port chain |
| ANA-05 S/R | DB cards, strike badges | - | analytics.snapshot |
| ANA-06 Stance | DB cards | - | analytics.snapshot |
| ANA-07 Snapshots | DB Charts | - | analytics.history |
| UI-01 Side panel | all side-panel screens | - | - |
| UI-02 Selectors | DB header | - | market.underlyings, chain.open |
| UI-03 Chain table | DB Chain (FRONTEND 5) | - | chain.*, port chain |
| UI-04 Analytics panel | DB cards | - | analytics.snapshot |
| UI-05 Charts | DB Charts | - | analytics.history |
| UI-06 Settings | ST | #31-#33 (sync) | prefs.sync, vault.*, kite.* |
| UI-07 Onboarding | OT, W | - | (direct storage) |
| UI-08 States | all (FRONTEND 4) | - | *.changed events |
| UI-09 Accessibility | all (FRONTEND 7) | - | - |
| UI-10 Theme | ST, all (FRONTEND 6) | #32 (theme sync) | prefs.sync |
| UI-11 Kite order window | DB Chain row menu, HO | - | order.handoff.create/get |
| AI-01 Own key + warning | ST, DB AI | - | vault.setGeminiKey/removeGeminiKey |
| AI-02 Explain chain | DB AI | - | ai.context.build, ai.getKey |
| AI-03 Explain metric | DB cards (?) | - | ai.context.build, ai.getKey |
| AI-04 What changed | DB AI | - | analytics.diff, ai.context.build |
| AI-05 Q&A | DB AI | - | ai.context.build, ai.getKey |
| AI-06 Guardrails | DB AI (answer card) | - | (side panel local) |
| AI-07 Caps | DB AI meter, ST | - | (storage.local ai.usage) |
| AI-08 Kill switch | DB AI, ST | - | (storage.local ai.settings) |
| ADV-01 Greeks/IV | DB Chain optional columns | - | port chain |
| ADV-02 Payoff builder | DB Charts | - | analytics.snapshot, order.handoff.create |
| ADV-03 Alerts | DB Alerts | #34-#36 | alerts.rules.*, alerts.fired |
| ADV-04 Journal | DB Journal | - | (direct IndexedDB) |
| ADV-05 Prefs sync | AC, ST | #31-#33 | prefs.sync |
| ADV-06 Index flow | DB Charts (breadth) | - | kite.rest (K8), port chain |
| ADV-07 News | none - scope open (U-7) | - | - |
| ADV-08 Kite-page helpers | none - deferred (ADR-008) | - | - |
| OPS-01 Logging | - | all (correlation id) | logger (no message) |
| OPS-02 Errors | all error states | problem catalogue (3) | AppError in responses |
| OPS-03 Backups | - (operator) | - | - |
| OPS-04 CI | - | openapi.yaml contract test | - |
| OPS-05 Deployment | - | `/actuator/health/readiness` | - |
| LEG-01 Disclaimer | W, OT, DB footer, AI cards, AB | - | - |
| LEG-02 Privacy | R, AB | #1, #20 | - |
| LEG-03 Terms | R, AB | #1, #20 | - |
| LEG-04 Limited Use | AB, ST legal | - | - |
| LEG-05 Permissions | AB | - | - |

ADV-07, ADV-08, OPS-03 have no screen/endpoint/message by decision (scope
open, deferred, operator-only); they are listed so the map is complete.

## 7. Open items

| ID | Item |
|---|---|
| U-27 + new | Approve the 12 **proposed** endpoints (#1, #9, #10, #16, #20, #30-#36) |
| U-31 | Alert-rule sync shape (no threshold) |
| U-6 | Google / TOTP in first release (#6, #7, #26-#30) |
| O-1 | Generated zod from openapi.yaml - tool choice under W8 |
| O-2 | A1 schema guard must allow-list `accessToken` (our own JWT) and the alert metric name `OPTION_LTP` |
