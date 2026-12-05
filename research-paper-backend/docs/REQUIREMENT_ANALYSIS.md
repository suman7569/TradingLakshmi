# Requirement Analysis

Step 0.3 - 2026-11-28. Specifies every requirement group with stable IDs,
then a traceability matrix and recommended extra features.

## 0. Conventions

### 0.1 Classification (CLAUDE.md W11)

Every requirement carries one classification:

- **Confirmed requirement** - stated by the owner (CLAUDE.md or a step prompt).
- **Existing behavior** - already built (none yet; repository is empty).
- **Technical assumption** - detail the agent filled in to make the requirement
  testable; owner may change it.
- **Proposed improvement** - agent suggestion, not yet approved.
- **Unresolved business decision** - needs an owner answer before build.

Where a requirement is Confirmed but a detail inside it is the agent's
assumption, the detail is tagged inline as `[TA]` (Technical assumption) or
`[UBD]` (Unresolved business decision).

### 0.2 Where each group runs (CLAUDE.md A1, product layout)

| Group | Runs in                                            | Branch                 | Why                                               |
| ----- | -------------------------------------------------- | ---------------------- | ------------------------------------------------- |
| ACC   | Backend (Spring Boot + MySQL) + extension UI       | `backend` + `frontend` | User accounts are the backend's only job          |
| KITE  | Extension only                                     | `frontend`             | A1: Kite key/secret/token never leave the browser |
| MKT   | Extension only                                     | `frontend`             | A1: market data never leaves the browser          |
| ANA   | Extension only (`packages/analytics`, Web Workers) | `frontend`             | Pure TS engine, F2                                |
| UI    | Extension only                                     | `frontend`             | -                                                 |
| AI    | Extension only                                     | `frontend`             | A1: Gemini key never leaves the browser           |
| ADV   | Mostly extension; prefs sync uses backend          | both                   | Only non-market, user-owned data may sync         |
| OPS   | Both                                               | both                   | -                                                 |
| LEG   | Docs + extension UI + backend consent              | both                   | -                                                 |

### 0.3 User types

- **Visitor** - extension installed, no backend account.
- **Account user** - signed in to the backend account.
- **Kite-connected user** - has a valid Kite session in this browser.
- **Operator** - the owner running the backend (ops, backups, deploy).

Backend account is optional (ADR-003): Visitors can use all Kite, market, analytics and AI features.

### 0.4 Values that must never be hardcoded (CLAUDE.md A5)

Every number that comes from Kite, the exchanges, Gemini or a policy setting
(lot sizes, strike gaps, expiries, holidays, trading hours, rate limits,
token TTLs, model names, password-hashing parameters, caps, windows) is read
from the instruments dump, exchange data or a versioned config file. Where a
requirement below says "configurable", no default is fixed by this document.

### 0.5 External facts

Requirements that depend on Kite/Gemini/Chrome/SEBI behaviour reference
`docs/EXTERNAL_FACTS.md`. Step 0.2 (re-verification) is BLOCKED (network
access), so those details remain as recorded there, including NOT VERIFIED rows.

### 0.6 Open questions raised by this analysis

| ID   | Question                                                                                                                                                                                                                                                                           | Affects                |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| U-4  | RESOLVED 2026-11-28 -> ADR-003: account optional; all core features work signed-out.                                                                                                                                                                                               | ACC, KITE, MKT, UI-07  |
| U-5  | RESOLVED 2026-11-28 -> ADR-006: journal entries stay in the browser only (ADR-004 superseded; A1 unchanged).                                                                                                                                                                       | ADV-04, ADV-05         |
| U-6  | Are Google sign-in (ACC-10) and TOTP 2FA (ACC-11) in the first release or later?                                                                                                                                                                                                   | ACC-10, ACC-11         |
| U-7  | ADV-08 deferred (ADR-008, not in first release). Still open: is news sentiment (ADV-07) in scope? Original question: Are news sentiment (ADV-07) and Kite-page content scripts (ADV-08) in scope at all? ADV-08 needs host permission on kite.zerodha.com and must not violate A2. | ADV-07, ADV-08, LEG-05 |
| U-8  | Account deletion: immediate hard delete, or grace period? Retention for security-event log after deletion? (DPDP)                                                                                                                                                                  | ACC-15, ACC-14         |
| U-9  | Which email-sending provider for verification/reset mails?                                                                                                                                                                                                                         | ACC-02, ACC-06, ACC-09 |
| U-10 | SEBI position on showing "signals" / market-stance (Part F D7, not yet provided to the agent). Affects wording of ANA-06 and all AI output.                                                                                                                                        | ANA-06, AI-*, LEG-01   |
| U-11 | Where is the backend hosted, and who operates it?                                                                                                                                                                                                                                  | OPS-03, OPS-05         |
| U-12 | AI kill switch: may the extension fetch any remote config flag at all (privacy, A1)?                                                                                                                                                                                               | AI-08                  |

## 1. ACC - Accounts (backend + extension UI)

Group rules for all ACC requirements (CLAUDE.md B1-B6, A1):

- No ACC endpoint may accept, store or log Kite or Gemini keys, tokens or market data (A1).
- Every request DTO is validated with jakarta.validation; errors are RFC 9457 problem+json (B4).
- Auth endpoints are rate limited (Bucket4j or equivalent); limits from config (B4, A5).
- Times stored as UTC DATETIME(6) (B3). Passwords hashed with Argon2, parameters from config (B4).
- Security-relevant actions write a row to the security-event log (ACC-14).

### ACC-01 Register

| Field               | Detail                                                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Description         | Create a backend account with email + password.                                                                                                                                                                                |
| Purpose             | Identity for user-owned data (preferences, consent, sync).                                                                                                                                                                     |
| User type           | Visitor                                                                                                                                                                                                                        |
| Trigger             | User submits the registration form in the extension.                                                                                                                                                                           |
| Input               | email, password, accepted terms version, accepted privacy version.                                                                                                                                                             |
| Output              | Account in state `PENDING_VERIFICATION`; verification email sent (ACC-02); 201 with no tokens until verified `[TA]`.                                                                                                           |
| Business rules      | One account per email (case-insensitive uniqueness, collation documented per B3). Consent recorded with ACC-17 in the same transaction. Response must not reveal whether an email already exists (same response shape) `[TA]`. |
| Validation rules    | Email: syntactically valid, length limit from config. Password: length and strength policy from config `[TA]`. Terms/privacy versions must equal the current published versions.                                               |
| Error cases         | 400 validation; 409 is NOT used (enumeration risk) `[TA]`; 429 rate limited; 500 mail send failure -> account kept, user can resend (ACC-02).                                                                                  |
| Dependencies        | ACC-02, ACC-17, ACC-14, email provider (U-9).                                                                                                                                                                                  |
| Acceptance criteria | Valid input creates exactly one account and one consent record; duplicate email gives the same response shape as success; password stored only as Argon2 hash; integration test on Testcontainers-MySQL.                       |
| Classification      | Confirmed requirement                                                                                                                                                                                                          |

### ACC-02 Email verification

| Field               | Detail                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| Description         | Prove ownership of the email via a single-use link/code.                                                       |
| Purpose             | Prevent fake accounts; required before login `[TA]`.                                                           |
| User type           | Visitor (pending account)                                                                                      |
| Trigger             | Registration (ACC-01), change email (ACC-09), or "resend" action.                                              |
| Input               | Verification token from email.                                                                                 |
| Output              | Account `ACTIVE`; token consumed.                                                                              |
| Business rules      | Token random, single use, stored hashed (SHA-256), TTL from config. Resend invalidates previous tokens `[TA]`. |
| Validation rules    | Token format; not expired; not used.                                                                           |
| Error cases         | Expired/used/unknown token -> 400 problem+json with "request a new link"; resend rate limited (429).           |
| Dependencies        | ACC-01, ACC-09, email provider (U-9).                                                                          |
| Acceptance criteria | Valid token activates once; second use fails; expired token fails; raw token never in DB or logs.              |
| Classification      | Confirmed requirement                                                                                          |

### ACC-03 Login

| Field               | Detail                                                                                                                                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Exchange email + password for an access token (JWT, short TTL) and refresh token (opaque).                                                                                                                                                                      |
| Purpose             | Authenticate extension calls to the backend.                                                                                                                                                                                                                    |
| User type           | Account user                                                                                                                                                                                                                                                    |
| Trigger             | User submits login form.                                                                                                                                                                                                                                        |
| Input               | email, password; TOTP code if 2FA enabled (ACC-11).                                                                                                                                                                                                             |
| Output              | access token, refresh token (new family), expiry times.                                                                                                                                                                                                         |
| Business rules      | Generic error for wrong email or wrong password. Unverified accounts cannot log in. Refresh token stored SHA-256 hashed, new family per login (B4). Login query uses explicit SQL (B2). Repeated failures trigger throttling/lockout policy from config `[TA]`. |
| Validation rules    | Both fields present, length limits.                                                                                                                                                                                                                             |
| Error cases         | 401 invalid credentials (generic); 403 email not verified; 401 TOTP required/invalid; 429 rate limited.                                                                                                                                                         |
| Dependencies        | ACC-01, ACC-02, ACC-11, ACC-14.                                                                                                                                                                                                                                 |
| Acceptance criteria | Correct credentials return both tokens; wrong password and unknown email give identical response; event logged; tokens never logged (redaction test).                                                                                                           |
| Classification      | Confirmed requirement                                                                                                                                                                                                                                           |

### ACC-04 Logout

| Field               | Detail                                                                               |
| ------------------- | ------------------------------------------------------------------------------------ |
| Description         | End the current session.                                                             |
| Purpose             | Let the user sign out of this browser.                                               |
| User type           | Account user                                                                         |
| Trigger             | Logout action.                                                                       |
| Input               | Refresh token (and access token for auth).                                           |
| Output              | Refresh token family revoked; extension clears stored backend tokens. 204.           |
| Business rules      | Logout is idempotent. Does NOT affect the Kite session (KITE-06 is separate) `[TA]`. |
| Validation rules    | Token present.                                                                       |
| Error cases         | Unknown/already revoked token -> still 204 `[TA]`.                                   |
| Dependencies        | ACC-05, ACC-13.                                                                      |
| Acceptance criteria | After logout, the refresh token cannot be used; repeated logout returns 204.         |
| Classification      | Confirmed requirement                                                                |

### ACC-05 Token refresh

| Field               | Detail                                                                                                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Exchange a refresh token for a new access + refresh token pair (rotation).                                                                                                                     |
| Purpose             | Short-lived access tokens without frequent logins.                                                                                                                                             |
| User type           | Account user                                                                                                                                                                                   |
| Trigger             | Access token expired or about to expire.                                                                                                                                                       |
| Input               | Refresh token.                                                                                                                                                                                 |
| Output              | New access token + new refresh token in the same family; old one marked used.                                                                                                                  |
| Business rules      | Rotation per family; reuse of an already-used refresh token revokes the whole family and logs a security event (reuse detection, B4). TTLs from config. Lookup by hash with explicit SQL (B2). |
| Validation rules    | Token format.                                                                                                                                                                                  |
| Error cases         | 401 expired/revoked/unknown; reuse -> 401 + family revoked + event. Concurrent refresh race handled (DB-level lock or unique constraint) `[TA]`.                                               |
| Dependencies        | ACC-03, ACC-13, ACC-14.                                                                                                                                                                        |
| Acceptance criteria | Rotation works; reusing an old token revokes the family; concurrency test shows only one winner.                                                                                               |
| Classification      | Confirmed requirement                                                                                                                                                                          |

### ACC-06 Forgot password

| Field               | Detail                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------- |
| Description         | Request a password-reset email.                                                                               |
| Purpose             | Recover access.                                                                                               |
| User type           | Visitor / Account user                                                                                        |
| Trigger             | "Forgot password" form.                                                                                       |
| Input               | email.                                                                                                        |
| Output              | Always the same 202 response; email sent only if account exists.                                              |
| Business rules      | No enumeration. Reset token single use, hashed, TTL from config. New request invalidates older tokens `[TA]`. |
| Validation rules    | Email format.                                                                                                 |
| Error cases         | 429 rate limited (per IP and per email).                                                                      |
| Dependencies        | ACC-07, email provider (U-9).                                                                                 |
| Acceptance criteria | Same response for known and unknown emails; token stored hashed; rate limit enforced.                         |
| Classification      | Confirmed requirement                                                                                         |

### ACC-07 Reset password

| Field               | Detail                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| Description         | Set a new password using a reset token.                                                        |
| Purpose             | Complete recovery.                                                                             |
| User type           | Visitor                                                                                        |
| Trigger             | User opens reset link and submits new password.                                                |
| Input               | reset token, new password.                                                                     |
| Output              | Password updated; ALL refresh token families revoked; event logged; notification email `[TA]`. |
| Business rules      | Token single use; same password policy as ACC-01.                                              |
| Validation rules    | Token valid; password policy.                                                                  |
| Error cases         | 400 invalid/expired token; 400 weak password.                                                  |
| Dependencies        | ACC-06, ACC-13, ACC-14.                                                                        |
| Acceptance criteria | After reset, old password and all old refresh tokens fail.                                     |
| Classification      | Confirmed requirement                                                                          |

### ACC-08 Change password

| Field               | Detail                                                                            |
| ------------------- | --------------------------------------------------------------------------------- |
| Description         | Signed-in user changes password.                                                  |
| Purpose             | Account hygiene.                                                                  |
| User type           | Account user                                                                      |
| Trigger             | Settings > Security.                                                              |
| Input               | current password, new password.                                                   |
| Output              | Password updated; other sessions revoked (current one kept) `[TA]`; event logged. |
| Business rules      | Current password required; new must satisfy policy and differ from current.       |
| Validation rules    | Policy from config.                                                               |
| Error cases         | 401 wrong current password (counts toward throttling); 400 policy failure.        |
| Dependencies        | ACC-13, ACC-14.                                                                   |
| Acceptance criteria | Wrong current password rejected; other sessions revoked; event logged.            |
| Classification      | Confirmed requirement                                                             |

### ACC-09 Change email

| Field               | Detail                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Description         | Change the account email after verifying the new address.                                                                    |
| Purpose             | Keep contact address current.                                                                                                |
| User type           | Account user                                                                                                                 |
| Trigger             | Settings > Account.                                                                                                          |
| Input               | new email, current password.                                                                                                 |
| Output              | Pending change; verification sent to new address; notice sent to old address `[TA]`. Email switches only after verification. |
| Business rules      | New email must be unique (same collation rule). Enumeration-safe responses.                                                  |
| Validation rules    | Email format; password correct.                                                                                              |
| Error cases         | 401 wrong password; expired verification token.                                                                              |
| Dependencies        | ACC-02, ACC-14, U-9.                                                                                                         |
| Acceptance criteria | Email unchanged until verification; old address notified; event logged.                                                      |
| Classification      | Confirmed requirement                                                                                                        |

### ACC-10 Google sign-in (optional)

| Field               | Detail                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Sign in / sign up with a Google account.                                                                                                                      |
| Purpose             | Convenience.                                                                                                                                                  |
| User type           | Visitor / Account user                                                                                                                                        |
| Trigger             | "Continue with Google".                                                                                                                                       |
| Input               | Google ID token obtained in the extension (mechanism per ADR; chrome.identity is a candidate).                                                                |
| Output              | Backend tokens as in ACC-03; account linked to Google subject id.                                                                                             |
| Business rules      | Backend verifies the ID token signature, audience and issuer. Linking to an existing email account requires that account's password or verified email `[TA]`. |
| Validation rules    | Token signature/audience/expiry.                                                                                                                              |
| Error cases         | Invalid token 401; email collision handled by linking flow.                                                                                                   |
| Dependencies        | ACC-03, ACC-17, external facts (Google identity - not yet in EXTERNAL_FACTS).                                                                                 |
| Acceptance criteria | Verified Google login creates/links one account; forged token rejected.                                                                                       |
| Classification      | Confirmed requirement (optional); release timing `[UBD]` U-6                                                                                                  |

### ACC-11 TOTP 2FA (optional)

| Field               | Detail                                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Enable/disable time-based one-time passwords; recovery codes.                                                                                |
| Purpose             | Stronger account security.                                                                                                                   |
| User type           | Account user                                                                                                                                 |
| Trigger             | Settings > Security > Enable 2FA.                                                                                                            |
| Input               | Confirmation code from authenticator app; password for disable.                                                                              |
| Output              | 2FA enabled; one-time recovery codes shown once.                                                                                             |
| Business rules      | TOTP secret encrypted at rest (key from server config, never in repo) `[TA]`; recovery codes stored hashed; time-step tolerance from config. |
| Validation rules    | 6-digit code format `[TA]`; replay of same code in the same step rejected.                                                                   |
| Error cases         | Wrong code; lost device -> recovery code path.                                                                                               |
| Dependencies        | ACC-03, ACC-14.                                                                                                                              |
| Acceptance criteria | Login requires a valid code after enabling; recovery code works once; disabling requires password + code.                                    |
| Classification      | Confirmed requirement (optional); release timing `[UBD]` U-6                                                                                 |

### ACC-12 Profile

| Field               | Detail                                                                  |
| ------------------- | ----------------------------------------------------------------------- |
| Description         | View and edit basic profile (display name, preferences such as theme).  |
| Purpose             | Personalisation.                                                        |
| User type           | Account user                                                            |
| Trigger             | Settings > Profile.                                                     |
| Input               | display name and other non-sensitive fields.                            |
| Output              | Updated profile DTO (record, never the JPA entity - B1).                |
| Business rules      | Profile must never contain Kite user id, Kite keys or market data (A1). |
| Validation rules    | Lengths, allowed characters.                                            |
| Error cases         | 400 validation; 401 unauthenticated.                                    |
| Dependencies        | ACC-03.                                                                 |
| Acceptance criteria | Read/update works; response DTO has no internal fields.                 |
| Classification      | Confirmed requirement                                                   |

### ACC-13 Active sessions

| Field               | Detail                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Description         | List the user's active refresh-token families and revoke one or all.                                                                             |
| Purpose             | Let users sign out lost devices.                                                                                                                 |
| User type           | Account user                                                                                                                                     |
| Trigger             | Settings > Security > Sessions.                                                                                                                  |
| Input               | session id to revoke, or "revoke all others".                                                                                                    |
| Output              | List: created at, last used at, coarse device label `[TA]`; current session flagged.                                                             |
| Business rules      | Revocation is immediate for refresh; access tokens expire by TTL. Stored IP/user-agent kept only as needed and covered by privacy policy `[TA]`. |
| Validation rules    | Session belongs to the caller.                                                                                                                   |
| Error cases         | 404 for another user's session (no existence leak).                                                                                              |
| Dependencies        | ACC-03, ACC-05.                                                                                                                                  |
| Acceptance criteria | Revoked session cannot refresh; user cannot see or revoke others' sessions.                                                                      |
| Classification      | Confirmed requirement                                                                                                                            |

### ACC-14 Security-event log

| Field               | Detail                                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Append-only log of security events per user, viewable by the user.                                                                        |
| Purpose             | Transparency and incident investigation.                                                                                                  |
| User type           | Account user; Operator                                                                                                                    |
| Trigger             | Register, verify, login success/failure, refresh reuse, password/email change, 2FA change, session revoke, export, delete.                |
| Input               | Event type, timestamp (UTC), coarse metadata.                                                                                             |
| Output              | Paginated list for the user.                                                                                                              |
| Business rules      | Never contains passwords, tokens or secrets (redaction test). Retention period from config; behaviour after account deletion `[UBD]` U-8. |
| Validation rules    | Event type from a fixed enum.                                                                                                             |
| Error cases         | Logging failure must not block the user action but must be logged at ERROR `[TA]`.                                                        |
| Dependencies        | All ACC.                                                                                                                                  |
| Acceptance criteria | Each listed trigger writes exactly one event; user sees only own events; no secrets in rows.                                              |
| Classification      | Confirmed requirement                                                                                                                     |

### ACC-15 Delete account

| Field               | Detail                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Description         | User deletes their account and backend data.                                                                                               |
| Purpose             | DPDP Act 2023 right to erasure (EXTERNAL_FACTS).                                                                                           |
| User type           | Account user                                                                                                                               |
| Trigger             | Settings > Account > Delete.                                                                                                               |
| Input               | Password (and TOTP if enabled); explicit confirmation.                                                                                     |
| Output              | Account and user-owned data deleted or anonymised; all sessions revoked; confirmation email.                                               |
| Business rules      | Hard delete vs grace period and retained records `[UBD]` U-8. Local extension data is cleared by the extension separately (user prompted). |
| Validation rules    | Re-authentication.                                                                                                                         |
| Error cases         | Wrong password 401.                                                                                                                        |
| Dependencies        | ACC-13, ACC-14, ACC-17, ADV-05, DPDP details in docs/COMPLIANCE_ANALYSIS.md (not yet created).                                             |
| Acceptance criteria | After deletion, login fails, no personal rows remain except those the policy says are retained; FK cascades tested on MySQL.               |
| Classification      | Confirmed requirement                                                                                                                      |

### ACC-16 Export my data

| Field               | Detail                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------- |
| Description         | Download all backend-held personal data in a machine-readable file.                                      |
| Purpose             | DPDP data access right.                                                                                  |
| User type           | Account user                                                                                             |
| Trigger             | Settings > Account > Export.                                                                             |
| Input               | Re-authentication `[TA]`.                                                                                |
| Output              | JSON file: profile, consent records, sessions, security events, synced prefs.                            |
| Business rules      | Contains no secrets (no password hash, no token hashes, no TOTP secret) `[TA]`. Rate limited.            |
| Validation rules    | Authenticated.                                                                                           |
| Error cases         | 429 too frequent.                                                                                        |
| Dependencies        | ACC-12, ACC-13, ACC-14, ACC-17, ADV-05.                                                                  |
| Acceptance criteria | Export contains every personal table's rows for that user and nothing for other users; no secret fields. |
| Classification      | Confirmed requirement                                                                                    |

### ACC-17 Consent records

| Field               | Detail                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------- |
| Description         | Store which terms and privacy-policy versions the user accepted and when.                                     |
| Purpose             | DPDP consent evidence.                                                                                        |
| User type           | Account user                                                                                                  |
| Trigger             | Registration; acceptance of a new version after a policy update.                                              |
| Input               | document type, version, timestamp (UTC).                                                                      |
| Output              | Append-only consent row.                                                                                      |
| Business rules      | When a new version is published, the user must accept before continuing `[TA]`. Current versions from config. |
| Validation rules    | Version must be a published version.                                                                          |
| Error cases         | Old version submitted -> 409/400 with the current version.                                                    |
| Dependencies        | LEG-02, LEG-03.                                                                                               |
| Acceptance criteria | Every account has a consent row for the versions in force at registration; re-consent flow tested.            |
| Classification      | Confirmed requirement                                                                                         |

## 2. KITE - Kite Connect (extension only)

Group rules for all KITE requirements:

- A1: api_key, api_secret, access_token exist only in the browser. Never sent to our backend.
- A2: Official Kite Connect API only, with the user's own app. No scraping, no enctoken.
- A3: No order placement. Exact endpoints, login URL and checksum formula come from
  docs/EXTERNAL_FACTS.md (Kite login flow row: "To re-verify at Step 4.2").
- F4: secrets stored only encrypted (AES-GCM, PBKDF2-SHA-256 key, iterations from config).

### KITE-01 Setup wizard

| Field               | Detail                                                                                                                                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Guided steps to create a Kite Connect app, enter api_key/api_secret, set a passphrase and connect.                                                                                                                                                   |
| Purpose             | The owner's users are not developers; the Kite app setup must be explained.                                                                                                                                                                          |
| User type           | Visitor / Account user                                                                                                                                                                                                                               |
| Trigger             | First launch, or "Connect Kite" when no vault exists.                                                                                                                                                                                                |
| Input               | api_key, api_secret, passphrase (twice).                                                                                                                                                                                                             |
| Output              | Encrypted vault created (KITE-02); user taken to connect (KITE-03).                                                                                                                                                                                  |
| Business rules      | Explains the paid plan needed for live data (EXTERNAL_FACTS: Kite Connect plans) without hardcoding the price (A5). Shows the redirect URL the user must register in the Kite console (value depends on extension id; Kite acceptance NOT VERIFIED). |
| Validation rules    | Fields non-empty; format checks only if verified from docs; passphrase strength policy from config `[TA]`.                                                                                                                                           |
| Error cases         | User abandons -> nothing stored; wrong key/secret detected only at KITE-04.                                                                                                                                                                          |
| Dependencies        | KITE-02, KITE-03, UI-07, EXTERNAL_FACTS (Chrome identity redirect).                                                                                                                                                                                  |
| Acceptance criteria | Wizard completes with a vault and no plaintext secret anywhere in storage; every screen has back/cancel.                                                                                                                                             |
| Classification      | Confirmed requirement                                                                                                                                                                                                                                |

### KITE-02 Encrypted local vault

| Field               | Detail                                                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Store api_key, api_secret (and optionally access_token) encrypted in chrome.storage.local, unlocked by passphrase.                                                                                                        |
| Purpose             | Protect credentials at rest on the user's machine.                                                                                                                                                                        |
| User type           | Visitor / Account user                                                                                                                                                                                                    |
| Trigger             | Wizard save; unlock at browser start; lock on demand / timeout.                                                                                                                                                           |
| Input               | passphrase.                                                                                                                                                                                                               |
| Output              | Locked: encrypted blob in storage.local. Unlocked: key material in chrome.storage.session (F4).                                                                                                                           |
| Business rules      | AES-GCM with random IV per encryption; PBKDF2-SHA-256 with per-vault salt; iteration count from config and stored with the blob so it can be raised later; auto-lock timeout from config `[TA]`. Passphrase never stored. |
| Validation rules    | Blob schema validated with zod on read.                                                                                                                                                                                   |
| Error cases         | Wrong passphrase (GCM auth failure) -> "wrong passphrase"; corrupted blob -> offer reset (KITE-07); attempts throttled `[TA]`.                                                                                            |
| Dependencies        | KITE-07, UI-08 (locked state).                                                                                                                                                                                            |
| Acceptance criteria | Unit tests: encrypt/decrypt round trip; wrong passphrase fails; tampered blob fails; no secret in storage.local in plaintext (storage dump test).                                                                         |
| Classification      | Confirmed requirement                                                                                                                                                                                                     |

### KITE-03 Connect / login

| Field               | Detail                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Open the Kite login page for the user's app and capture the request_token from the redirect.                                                                                                                                          |
| Purpose             | Obtain a daily Kite session.                                                                                                                                                                                                          |
| User type           | Kite-connected user (becoming)                                                                                                                                                                                                        |
| Trigger             | "Connect" in UI, or session expired (KITE-05).                                                                                                                                                                                        |
| Input               | api_key from unlocked vault.                                                                                                                                                                                                          |
| Output              | request_token passed to KITE-04.                                                                                                                                                                                                      |
| Business rules      | Mechanism: chrome.identity.launchWebAuthFlow is the candidate (EXTERNAL_FACTS: mechanism verified, Kite acceptance NOT VERIFIED). Login URL format from EXTERNAL_FACTS (re-verify at Step 4.2). Request_token handled in memory only. |
| Validation rules    | Redirect URL must match the expected redirect; state/nonce check if Kite supports it (NOT VERIFIED).                                                                                                                                  |
| Error cases         | User cancels; redirect rejected by Kite; network error; vault locked.                                                                                                                                                                 |
| Dependencies        | KITE-02, KITE-04, EXTERNAL_FACTS.                                                                                                                                                                                                     |
| Acceptance criteria | With a mocked auth flow, request_token is extracted correctly; cancellation returns UI to disconnected state; no token written to logs.                                                                                               |
| Classification      | Confirmed requirement                                                                                                                                                                                                                 |

### KITE-04 Token exchange

| Field               | Detail                                                                                                                                                                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Exchange request_token for access_token using the session endpoint and checksum.                                                                                                                                 |
| Purpose             | Complete login.                                                                                                                                                                                                  |
| User type           | Kite-connected user                                                                                                                                                                                              |
| Trigger             | KITE-03 success.                                                                                                                                                                                                 |
| Input               | api_key, request_token, api_secret (vault).                                                                                                                                                                      |
| Output              | access_token (+ Kite user profile fields needed for UI) stored in chrome.storage.session; optionally in vault `[TA]`.                                                                                            |
| Business rules      | Checksum formula per EXTERNAL_FACTS (SHA-256 of api_key + request_token + api_secret; re-verify at Step 4.2). Computed with WebCrypto in the extension. Request runs from the extension, never the backend (A1). |
| Validation rules    | Response validated with zod (F1).                                                                                                                                                                                |
| Error cases         | Invalid checksum / token expired / app not subscribed -> mapped user messages; network/timeout.                                                                                                                  |
| Dependencies        | KITE-03, KITE-08.                                                                                                                                                                                                |
| Acceptance criteria | Checksum unit test against a known vector (from official docs once verified); error mapping tests; secret never logged (redaction test).                                                                         |
| Classification      | Confirmed requirement                                                                                                                                                                                            |

### KITE-05 Daily expiry handling

| Field               | Detail                                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Description         | Detect that the access token has expired (daily flush) and move to "expired" state.                                        |
| Purpose             | Kite tokens expire daily (EXTERNAL_FACTS: Kite login flow).                                                                |
| User type           | Kite-connected user                                                                                                        |
| Trigger             | Token-invalid error from any API/WebSocket; scheduled check around the expiry time from config `[TA]`.                     |
| Input               | API error codes.                                                                                                           |
| Output              | State `EXPIRED`; WebSocket closed; UI prompts reconnect.                                                                   |
| Business rules      | Exact expiry time is NOT hardcoded (config, re-verify at 4.2). Detection is error-driven first, time-driven second `[TA]`. |
| Validation rules    | Error responses validated with zod.                                                                                        |
| Error cases         | Ambiguous network error must not be misread as expiry.                                                                     |
| Dependencies        | KITE-08, MKT-05, UI-08.                                                                                                    |
| Acceptance criteria | Simulated token-invalid error moves state to EXPIRED and stops data calls.                                                 |
| Classification      | Confirmed requirement                                                                                                      |

### KITE-06 Disconnect

| Field               | Detail                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | End the Kite session in this browser.                                                                                                   |
| Purpose             | User control.                                                                                                                           |
| User type           | Kite-connected user                                                                                                                     |
| Trigger             | "Disconnect" action.                                                                                                                    |
| Input               | access_token.                                                                                                                           |
| Output              | Session invalidated at Kite (invalidation endpoint per EXTERNAL_FACTS, NOT VERIFIED) and removed locally; WebSocket closed. Vault kept. |
| Business rules      | Local removal must succeed even if the Kite call fails.                                                                                 |
| Validation rules    | -                                                                                                                                       |
| Error cases         | Kite call fails -> local state still cleared; user told.                                                                                |
| Dependencies        | KITE-08, MKT-05.                                                                                                                        |
| Acceptance criteria | After disconnect no access_token exists in any storage area; WebSocket closed.                                                          |
| Classification      | Confirmed requirement                                                                                                                   |

### KITE-07 Forget credentials

| Field               | Detail                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| Description         | Delete the vault and all Kite material from the browser.                                           |
| Purpose             | User control, device handover, corrupted vault recovery.                                           |
| User type           | Any                                                                                                |
| Trigger             | Settings > Kite > Forget.                                                                          |
| Input               | Confirmation.                                                                                      |
| Output              | Vault blob, session material and cached Kite data cleared `[TA]: cached market data also cleared`. |
| Business rules      | Irreversible; confirmation required.                                                               |
| Validation rules    | -                                                                                                  |
| Error cases         | Partial failure reported; retry.                                                                   |
| Dependencies        | KITE-02, KITE-06, MKT-01.                                                                          |
| Acceptance criteria | Storage dump after forget contains no Kite key, secret or token.                                   |
| Classification      | Confirmed requirement                                                                              |

### KITE-08 Connection status model

| Field               | Detail                                                                                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Single typed state machine for the Kite connection, shared by all extension contexts.                                                                                   |
| Purpose             | Every UI state (UI-08) derives from one source of truth.                                                                                                                |
| User type           | All                                                                                                                                                                     |
| Trigger             | Any KITE/MKT event.                                                                                                                                                     |
| Input               | Events: vault created/unlocked/locked, connect start/success/fail, token expired, disconnect, network up/down, WebSocket up/down.                                       |
| Output              | State, e.g. NO_VAULT, LOCKED, DISCONNECTED, CONNECTING, CONNECTED, EXPIRED, ERROR, OFFLINE `[TA]` (final list per ADR).                                                 |
| Business rules      | Transitions defined in one table; broadcast via typed message bus (F3); background service worker is short-lived so state is rebuilt from storage.session on wake (F2). |
| Validation rules    | Messages validated with zod; sender validated.                                                                                                                          |
| Error cases         | Unknown transition -> logged and ignored.                                                                                                                               |
| Dependencies        | F2, F3, UI-08.                                                                                                                                                          |
| Acceptance criteria | Transition table unit-tested exhaustively; state survives service-worker restart.                                                                                       |
| Classification      | Confirmed requirement                                                                                                                                                   |

## 3. MKT - Market data (extension only)

Group rules: A1 (data stays in browser), A2 (official API only), A5 (no hardcoded
lot sizes, strike gaps, expiries, holidays, hours, rate limits). Heavy parsing in
Web Workers; WebSocket in the offscreen document (F2). Rate limits from config
(EXTERNAL_FACTS: per-endpoint numbers NOT VERIFIED).

### MKT-01 Instruments loader (daily)

| Field               | Detail                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Description         | Download the Kite instruments dump once per trading day, parse it and store in IndexedDB.                              |
| Purpose             | Source of truth for tokens, strikes, expiries, lot sizes, tick sizes (A5).                                             |
| User type           | Kite-connected user                                                                                                    |
| Trigger             | First connect of the day; manual refresh.                                                                              |
| Input               | Instruments CSV (URL and columns per EXTERNAL_FACTS - not yet recorded, Step 0.2 blocked).                             |
| Output              | Versioned IndexedDB store keyed by date.                                                                               |
| Business rules      | Parse in a Web Worker; atomic replace (old data kept until new load succeeds); previous days pruned per config `[TA]`. |
| Validation rules    | Each row validated with zod; header columns checked; malformed rows counted and reported.                              |
| Error cases         | Download fails -> keep yesterday's data and mark STALE (MKT-08); schema change -> ERROR with clear message.            |
| Dependencies        | KITE-08, MKT-02, F4.                                                                                                   |
| Acceptance criteria | Fixture CSV parsed correctly; bad rows rejected; load failure keeps previous data.                                     |
| Classification      | Confirmed requirement                                                                                                  |

### MKT-02 Universe filter

| Field               | Detail                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Description         | Select the in-scope underlyings: NSE/BSE indices with listed options, and Nifty 50 constituents that have stock options. |
| Purpose             | Scope rule in CLAUDE.md.                                                                                                 |
| User type           | Kite-connected user                                                                                                      |
| Trigger             | After MKT-01.                                                                                                            |
| Input               | Instruments data; Nifty 50 constituent list (source: official index publisher - NOT VERIFIED, Step 0.2).                 |
| Output              | List of underlyings with available expiries.                                                                             |
| Business rules      | Index list and constituent list never hardcoded (A5); derived from data / versioned config with source date.             |
| Validation rules    | Every underlying must have at least one option contract in the dump.                                                     |
| Error cases         | Constituent file unavailable -> use last known version, flag its date.                                                   |
| Dependencies        | MKT-01, EXTERNAL_FACTS (exchanges - pending).                                                                            |
| Acceptance criteria | Fixture tests: indices without options excluded; non-Nifty-50 stocks excluded.                                           |
| Classification      | Confirmed requirement                                                                                                    |

### MKT-03 Spot quotes

| Field               | Detail                                                                         |
| ------------------- | ------------------------------------------------------------------------------ |
| Description         | Get the underlying's current price (REST snapshot, then live via MKT-05).      |
| Purpose             | Determine ATM and display spot.                                                |
| User type           | Kite-connected user                                                            |
| Trigger             | Underlying selected; periodic fallback when WebSocket is down `[TA]`.          |
| Input               | Instrument token / exchange symbol.                                            |
| Output              | LTP + timestamp.                                                               |
| Business rules      | Uses quote/ltp endpoint per EXTERNAL_FACTS (pending); rate limited per config. |
| Validation rules    | zod on response.                                                               |
| Error cases         | 429 -> backoff; token expired -> KITE-05.                                      |
| Dependencies        | KITE-08, MKT-05.                                                               |
| Acceptance criteria | Mocked REST returns parsed spot; rate limiter test.                            |
| Classification      | Confirmed requirement                                                          |

### MKT-04 Option-chain window around ATM

| Field               | Detail                                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| Description         | Build the chain for one underlying + expiry: N strikes above and below ATM.                               |
| Purpose             | Core view.                                                                                                |
| User type           | Kite-connected user                                                                                       |
| Trigger             | Underlying/expiry selected; re-centering (MKT-06).                                                        |
| Input               | Spot, instruments for that expiry, window size (config / user setting).                                   |
| Output              | Rows: strike, CE and PE fields (LTP, OI, OI change, volume, etc.).                                        |
| Business rules      | Strike gap derived from data, not hardcoded (A5). ATM = strike nearest spot `[TA]` (tie rule documented). |
| Validation rules    | Window size bounded by config and WebSocket instrument limit (NOT VERIFIED).                              |
| Error cases         | Expiry with missing strikes handled; no contracts -> empty state.                                         |
| Dependencies        | MKT-01, MKT-03, MKT-05.                                                                                   |
| Acceptance criteria | Fixture tests for ATM selection, uneven strike gaps, window edges.                                        |
| Classification      | Confirmed requirement                                                                                     |

### MKT-05 Live WebSocket ticks

| Field               | Detail                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Subscribe to the chain's instruments over the Kite WebSocket and decode binary ticks.                                                                                                 |
| Purpose             | Live updates.                                                                                                                                                                         |
| User type           | Kite-connected user                                                                                                                                                                   |
| Trigger             | Chain built; reconnection.                                                                                                                                                            |
| Input               | api_key + access_token; instrument tokens; mode.                                                                                                                                      |
| Output              | Decoded ticks to UI and analytics via message bus.                                                                                                                                    |
| Business rules      | Runs in offscreen document (F2). Packet layout, modes, per-connection and per-key limits from EXTERNAL_FACTS (NOT VERIFIED, re-check before Step 5.3). Reconnect with backoff `[TA]`. |
| Validation rules    | Packet length checks; unknown packet types ignored and counted.                                                                                                                       |
| Error cases         | Disconnect, token expired (KITE-05), limit exceeded.                                                                                                                                  |
| Dependencies        | KITE-08, MKT-04, F2, F3.                                                                                                                                                              |
| Acceptance criteria | Decoder tests with recorded binary fixtures (from official docs, not real data); reconnect test.                                                                                      |
| Classification      | Confirmed requirement                                                                                                                                                                 |

### MKT-06 Re-centering

| Field               | Detail                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------- |
| Description         | Move the strike window when spot moves enough that ATM changes.                        |
| Purpose             | Keep the relevant strikes on screen.                                                   |
| User type           | Kite-connected user                                                                    |
| Trigger             | Spot crosses a threshold (config) `[TA]`.                                              |
| Input               | Spot stream, current window.                                                           |
| Output              | New window; WebSocket subscriptions diffed (unsubscribe old, subscribe new).           |
| Business rules      | Hysteresis to avoid flapping `[TA]`; user can pin the window.                          |
| Validation rules    | -                                                                                      |
| Error cases         | Subscription limit reached -> keep old window, warn.                                   |
| Dependencies        | MKT-04, MKT-05.                                                                        |
| Acceptance criteria | Simulated spot path produces the expected re-centers and minimal subscription changes. |
| Classification      | Confirmed requirement                                                                  |

### MKT-07 Market status / calendar

| Field               | Detail                                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Description         | Know whether the market is pre-open, open, closed, or a holiday.                                                        |
| Purpose             | Correct UI states and stale detection.                                                                                  |
| User type           | All                                                                                                                     |
| Trigger             | Continuous (timer).                                                                                                     |
| Input               | Holiday calendar and session times from official exchange sources via versioned config (source NOT VERIFIED, Step 0.2). |
| Output              | Status enum + next change time.                                                                                         |
| Business rules      | Never hardcoded (A5); times in IST interpreted from config; special sessions supported `[TA]`.                          |
| Validation rules    | Config schema with zod; config carries source + date.                                                                   |
| Error cases         | Calendar missing for current year -> "status unknown" warning.                                                          |
| Dependencies        | UI-08, MKT-08.                                                                                                          |
| Acceptance criteria | Table tests across holiday, weekend, pre-open, open, close boundaries.                                                  |
| Classification      | Confirmed requirement                                                                                                   |

### MKT-08 Stale-data detection

| Field               | Detail                                                                       |
| ------------------- | ---------------------------------------------------------------------------- |
| Description         | Flag data as stale when ticks stop during market hours or snapshots are old. |
| Purpose             | Never show old data as live.                                                 |
| User type           | All                                                                          |
| Trigger             | No tick for longer than threshold (config) while status is OPEN.             |
| Input               | Last tick time, market status.                                               |
| Output              | Stale flag + age shown in UI.                                                |
| Business rules      | Outside market hours, data is "as of close", not stale.                      |
| Validation rules    | -                                                                            |
| Error cases         | Clock skew: use tick exchange timestamps where available `[TA]`.             |
| Dependencies        | MKT-05, MKT-07, UI-08.                                                       |
| Acceptance criteria | Simulated tick gaps produce stale flag only during OPEN.                     |
| Classification      | Confirmed requirement                                                        |

## 4. ANA - Analytics (packages/analytics, pure TypeScript, Web Workers)

Group rules: pure functions, no DOM / Chrome APIs, fully unit-tested with fixtures.
A4: outputs are descriptive and educational, never buy/sell advice. Thresholds and
classification rules come from versioned config, not code constants (A5). Exact
wording limits depend on U-10 (SEBI, Part F D7).

### ANA-01 PCR (OI and volume)

| Field               | Detail                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Description         | Put-call ratio by open interest and by volume, for the selected expiry (whole chain and the visible window `[TA]`). |
| Purpose             | Common sentiment indicator, explained educationally.                                                                |
| User type           | Kite-connected user                                                                                                 |
| Trigger             | Chain update.                                                                                                       |
| Input               | Per-strike CE/PE OI and volume.                                                                                     |
| Output              | PCR-OI, PCR-Vol, scope label, timestamp.                                                                            |
| Business rules      | Divide-by-zero -> "n/a", not infinity. Scope (full chain vs window) must be shown.                                  |
| Validation rules    | Non-negative inputs.                                                                                                |
| Error cases         | Missing data for some strikes -> computed on available, coverage shown.                                             |
| Dependencies        | MKT-04, MKT-05.                                                                                                     |
| Acceptance criteria | Hand-computed fixtures match; zero-call case returns n/a.                                                           |
| Classification      | Confirmed requirement                                                                                               |

### ANA-02 Max pain

| Field               | Detail                                                                            |
| ------------------- | --------------------------------------------------------------------------------- |
| Description         | Strike at which total option-writer payout would be lowest at expiry.             |
| Purpose             | Educational reference level.                                                      |
| User type           | Kite-connected user                                                               |
| Trigger             | Chain update (throttled).                                                         |
| Input               | All strikes' CE/PE OI for the expiry.                                             |
| Output              | Max-pain strike and payout curve.                                                 |
| Business rules      | Uses full expiry, not just visible window `[TA]`; ties -> nearest to spot `[TA]`. |
| Validation rules    | At least two strikes.                                                             |
| Error cases         | Insufficient data -> n/a.                                                         |
| Dependencies        | MKT-01, MKT-04.                                                                   |
| Acceptance criteria | Fixtures with known answers, including ties.                                      |
| Classification      | Confirmed requirement                                                             |

### ANA-03 OI change

| Field               | Detail                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| Description         | Change in OI per strike vs previous day close and vs a chosen intraday snapshot.               |
| Purpose             | Show where positions are being added or removed.                                               |
| User type           | Kite-connected user                                                                            |
| Trigger             | Chain update.                                                                                  |
| Input               | Current OI; previous-day OI (from quote data per EXTERNAL_FACTS, pending); snapshots (ANA-07). |
| Output              | Absolute and % change per strike and side.                                                     |
| Business rules      | Baseline used must be labelled.                                                                |
| Validation rules    | Baseline exists.                                                                               |
| Error cases         | No baseline -> show "n/a" with reason.                                                         |
| Dependencies        | ANA-07, MKT-05.                                                                                |
| Acceptance criteria | Fixture tests for both baselines; % change on zero baseline is n/a.                            |
| Classification      | Confirmed requirement                                                                          |

### ANA-04 OI build-up classification

| Field               | Detail                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Description         | Classify each strike/side as long build-up, short build-up, short covering, or long unwinding from price change and OI change. |
| Purpose             | Standard educational interpretation.                                                                                           |
| User type           | Kite-connected user                                                                                                            |
| Trigger             | Chain update.                                                                                                                  |
| Input               | Price change, OI change, noise thresholds (config).                                                                            |
| Output              | Label per strike/side + "neutral" when below thresholds.                                                                       |
| Business rules      | Labels shown with an explanation, never as advice (A4).                                                                        |
| Validation rules    | Thresholds from config.                                                                                                        |
| Error cases         | Missing baseline -> no label.                                                                                                  |
| Dependencies        | ANA-03.                                                                                                                        |
| Acceptance criteria | Truth-table test of all four quadrants + neutral band.                                                                         |
| Classification      | Confirmed requirement                                                                                                          |

### ANA-05 Support/resistance by OI

| Field               | Detail                                                                          |
| ------------------- | ------------------------------------------------------------------------------- |
| Description         | Identify strikes with highest PE OI (support zone) and CE OI (resistance zone). |
| Purpose             | Educational reference levels.                                                   |
| User type           | Kite-connected user                                                             |
| Trigger             | Chain update.                                                                   |
| Input               | Per-strike OI; number of levels (config).                                       |
| Output              | Ranked levels with OI values and shift since baseline.                          |
| Business rules      | Labelled as "OI-based levels", not predictions (A4).                            |
| Validation rules    | -                                                                               |
| Error cases         | Flat OI -> no clear level reported.                                             |
| Dependencies        | MKT-04, ANA-03.                                                                 |
| Acceptance criteria | Fixture tests including equal-OI ties.                                          |
| Classification      | Confirmed requirement                                                           |

### ANA-06 Market-stance summary

| Field               | Detail                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Combine ANA-01..05 into a short descriptive summary (e.g. "OI data leans bearish because ...") with reasons.                          |
| Purpose             | Plain-language overview for learners.                                                                                                 |
| User type           | Kite-connected user                                                                                                                   |
| Trigger             | Chain update (throttled).                                                                                                             |
| Input               | ANA-01..05 outputs; rule set (versioned config).                                                                                      |
| Output              | Stance label from a fixed set, list of contributing reasons, disclaimer.                                                              |
| Business rules      | Rule-based and explainable; no "buy/sell" wording; mandatory disclaimer (LEG-01). Permissible wording `[UBD]` U-10 (SEBI, Part F D7). |
| Validation rules    | Output text checked against a banned-phrase list in tests (A4) `[TA]`.                                                                |
| Error cases         | Insufficient inputs -> "not enough data".                                                                                             |
| Dependencies        | ANA-01..05, LEG-01, U-10.                                                                                                             |
| Acceptance criteria | Each rule has a fixture; banned-phrase test passes.                                                                                   |
| Classification      | Confirmed requirement; wording `[UBD]`                                                                                                |

### ANA-07 Intraday OI snapshots / trend

| Field               | Detail                                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Description         | Save OI snapshots at a configurable interval and show OI trend over the day.                                               |
| Purpose             | See how positioning evolved.                                                                                               |
| User type           | Kite-connected user                                                                                                        |
| Trigger             | Timer during market hours.                                                                                                 |
| Input               | Chain OI.                                                                                                                  |
| Output              | IndexedDB snapshots (F4); trend series for charts.                                                                         |
| Business rules      | Stored only in the browser (A1); retention from config; snapshots only while the extension is running (gaps shown) `[TA]`. |
| Validation rules    | zod schema on stored snapshots; IndexedDB versioned migrations.                                                            |
| Error cases         | Storage quota exceeded -> prune oldest, warn.                                                                              |
| Dependencies        | MKT-05, MKT-07, UI-05.                                                                                                     |
| Acceptance criteria | Snapshot write/read/prune tests; gap rendering test.                                                                       |
| Classification      | Confirmed requirement                                                                                                      |

## 5. UI - Extension user interface (React 18 + Vite + TS strict)

Group rules: F5 (function components + hooks; chain must not re-render whole table
per tick), F6 (strict CSP, no remote code), A4 (educational wording), A3 (no order
placement).

### UI-01 Side panel app

| Field               | Detail                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Description         | Main app shell in the Chrome side panel: header (status, underlying), tabs (Chain, Analytics, Charts, AI, Settings). |
| Purpose             | Primary workspace next to any page.                                                                                  |
| User type           | All                                                                                                                  |
| Trigger             | Toolbar icon / keyboard shortcut.                                                                                    |
| Input               | KITE-08 state, user selections.                                                                                      |
| Output              | Rendered app.                                                                                                        |
| Business rules      | Side panel API details per EXTERNAL_FACTS (Chrome - pending Step 0.2). Popup used only as a launcher `[TA]`.         |
| Validation rules    | All messages from background validated (F3).                                                                         |
| Error cases         | Background unreachable -> retry + error state.                                                                       |
| Dependencies        | KITE-08, UI-08.                                                                                                      |
| Acceptance criteria | Opens, shows correct state for each KITE-08 state (component tests).                                                 |
| Classification      | Confirmed requirement                                                                                                |

### UI-02 Selectors

| Field               | Detail                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------ |
| Description         | Pick underlying, expiry, strike-window size.                                               |
| Purpose             | Navigate the chain.                                                                        |
| User type           | Kite-connected user                                                                        |
| Trigger             | User interaction.                                                                          |
| Input               | MKT-02 universe, expiries from data.                                                       |
| Output              | Selection broadcast; persisted as preference.                                              |
| Business rules      | Lists come from data only (A5); nearest expiry default `[TA]`; searchable underlying list. |
| Validation rules    | Selection must exist in current data.                                                      |
| Error cases         | Saved selection no longer exists (expired contract) -> fallback to default with notice.    |
| Dependencies        | MKT-02, ADV-05.                                                                            |
| Acceptance criteria | Keyboard-operable; stale saved selection falls back correctly.                             |
| Classification      | Confirmed requirement                                                                      |

### UI-03 Chain table

| Field               | Detail                                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| Description         | CE                                                                                                        | Strike | PE table with LTP, change, OI, OI change, volume, IV/Greeks when ADV-01 enabled; ATM and spot marked. |
| Purpose             | Core view.                                                                                                |
| User type           | Kite-connected user                                                                                       |
| Trigger             | Data updates.                                                                                             |
| Input               | MKT-04/05 data; ANA-04 labels.                                                                            |
| Output              | Table; Buy/Sell buttons opening Kite's own order window (UI-11).                                          |
| Business rules      | Per-tick updates re-render only affected cells (F5, proven by a render-count test). Columns configurable. |
| Validation rules    | -                                                                                                         |
| Error cases         | Missing values shown as "-", not 0.                                                                       |
| Dependencies        | MKT-04, MKT-05, ANA-04, UI-11.                                                                            |
| Acceptance criteria | Render-count test passes; ATM row highlighted; numbers formatted with tick size from data.                |
| Classification      | Confirmed requirement                                                                                     |

### UI-04 Analytics panel

| Field               | Detail                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| Description         | Cards for PCR, max pain, S/R levels, build-up summary, market stance, each with "what this means" explanation. |
| Purpose             | Learning-oriented analytics.                                                                                   |
| User type           | Kite-connected user                                                                                            |
| Trigger             | ANA outputs change.                                                                                            |
| Input               | ANA-01..07.                                                                                                    |
| Output              | Cards + disclaimer.                                                                                            |
| Business rules      | A4 disclaimer visible; values show their timestamp and scope.                                                  |
| Validation rules    | -                                                                                                              |
| Error cases         | n/a values explained.                                                                                          |
| Dependencies        | ANA-*, LEG-01.                                                                                                 |
| Acceptance criteria | Each card has an explanation and timestamp; banned-phrase test on static copy.                                 |
| Classification      | Confirmed requirement                                                                                          |

### UI-05 Charts

| Field               | Detail                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------- |
| Description         | OI by strike (CE vs PE), OI change by strike, intraday OI/PCR trend, max-pain curve.         |
| Purpose             | Visual understanding.                                                                        |
| User type           | Kite-connected user                                                                          |
| Trigger             | Tab open / data update (throttled).                                                          |
| Input               | ANA outputs, ANA-07 snapshots.                                                               |
| Output              | Charts.                                                                                      |
| Business rules      | Charting library chosen by ADR with W8 dependency record. Accessible colours in both themes. |
| Validation rules    | -                                                                                            |
| Error cases         | No snapshots yet -> empty state.                                                             |
| Dependencies        | ANA-*, UI-10.                                                                                |
| Acceptance criteria | Renders fixtures; snapshot gaps visible; data table alternative for screen readers (UI-09).  |
| Classification      | Confirmed requirement                                                                        |

### UI-06 Settings

| Field               | Detail                                                                                                                            |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Kite (vault, connect, forget), AI (key, caps, kill switch), display (theme, columns, window), account (ACC), privacy/legal links. |
| Purpose             | Central configuration.                                                                                                            |
| User type           | All                                                                                                                               |
| Trigger             | Settings tab / options page.                                                                                                      |
| Input               | User changes.                                                                                                                     |
| Output              | Persisted preferences (storage.local; optional sync ADV-05).                                                                      |
| Business rules      | Secrets never displayed in full after entry `[TA]`.                                                                               |
| Validation rules    | zod schemas for each settings section.                                                                                            |
| Error cases         | Invalid stored settings -> reset that section with notice.                                                                        |
| Dependencies        | KITE-_, AI-_, ACC-*, ADV-05.                                                                                                      |
| Acceptance criteria | Every setting round-trips; corrupted settings recover.                                                                            |
| Classification      | Confirmed requirement                                                                                                             |

### UI-07 Onboarding

| Field               | Detail                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Description         | First-run flow: what the product is/isn't (educational, no orders), disclaimer acceptance, optional account, Kite setup wizard. |
| Purpose             | Set expectations and compliance.                                                                                                |
| User type           | Visitor                                                                                                                         |
| Trigger             | First install.                                                                                                                  |
| Input               | Acceptances.                                                                                                                    |
| Output              | Onboarding completion flag; consent (ACC-17 when account used).                                                                 |
| Business rules      | Disclaimer (LEG-01) must be accepted before data screens; account step optional and skippable (ADR-003).                        |
| Validation rules    | -                                                                                                                               |
| Error cases         | Abandoned onboarding resumes where left.                                                                                        |
| Dependencies        | LEG-01, KITE-01, ACC-01, U-4.                                                                                                   |
| Acceptance criteria | Data screens unreachable until disclaimer accepted.                                                                             |
| Classification      | Confirmed requirement                                                                                                           |

### UI-08 State coverage

| Field               | Detail                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Description         | Every screen defines rendering for: loading, empty, error, expired, disconnected, stale, closed, pre-open, holiday, locked, offline. |
| Purpose             | No blank or misleading screens.                                                                                                      |
| User type           | All                                                                                                                                  |
| Trigger             | KITE-08, MKT-07, MKT-08, network status.                                                                                             |
| Input               | Combined state.                                                                                                                      |
| Output              | State-specific UI with a next action.                                                                                                |
| Business rules      | Precedence when several apply (e.g. offline > expired > stale) defined in one table `[TA]`.                                          |
| Validation rules    | -                                                                                                                                    |
| Error cases         | -                                                                                                                                    |
| Dependencies        | KITE-08, MKT-07, MKT-08.                                                                                                             |
| Acceptance criteria | Component test per state per screen (matrix).                                                                                        |
| Classification      | Confirmed requirement                                                                                                                |

### UI-09 Accessibility

| Field               | Detail                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Description         | Keyboard navigation, focus management, ARIA roles for table/tabs, sufficient contrast, screen-reader text for charts. |
| Purpose             | Usable by everyone.                                                                                                   |
| User type           | All                                                                                                                   |
| Trigger             | -                                                                                                                     |
| Input               | -                                                                                                                     |
| Output              | -                                                                                                                     |
| Business rules      | Target conformance level (e.g. WCAG 2.2 AA) `[TA]`.                                                                   |
| Validation rules    | Automated a11y checks in component tests (tool by ADR).                                                               |
| Error cases         | -                                                                                                                     |
| Dependencies        | All UI.                                                                                                               |
| Acceptance criteria | Automated a11y checks pass; manual keyboard walkthrough recorded.                                                     |
| Classification      | Confirmed requirement                                                                                                 |

### UI-10 Light and dark theme

| Field               | Detail                                                                 |
| ------------------- | ---------------------------------------------------------------------- |
| Description         | Light and dark themes; follow system by default `[TA]`; user override. |
| Purpose             | Comfort.                                                               |
| User type           | All                                                                    |
| Trigger             | System change / setting.                                               |
| Input               | Preference.                                                            |
| Output              | Theme tokens applied.                                                  |
| Business rules      | CE/PE and up/down colours meet contrast in both themes.                |
| Validation rules    | -                                                                      |
| Error cases         | -                                                                      |
| Dependencies        | UI-06, UI-09.                                                          |
| Acceptance criteria | Contrast checks pass in both themes.                                   |
| Classification      | Confirmed requirement                                                  |

### UI-11 Open Kite's own order window

> **Removed from scope 2026-11-29 by the owner (ADR-022).** Traceability row kept, marked Dropped.
>
> | Field               | Detail                                                                                                                                        |
> | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
> | Description         | Buy/Sell buttons open Kite's official order window pre-filled; the user confirms there.                                                       |
> | Purpose             | Convenience without placing orders (A3).                                                                                                      |
> | User type           | Kite-connected user                                                                                                                           |
> | Trigger             | Buy/Sell click.                                                                                                                               |
> | Input               | Instrument, side, quantity in lots (lot size from data).                                                                                      |
> | Output              | Kite order window opened.                                                                                                                     |
> | Business rules      | Product never places/modifies/cancels orders (A3). Official mechanism (Kite Publisher / basket) per EXTERNAL_FACTS - NOT VERIFIED (Step 0.2). |
> | Validation rules    | Quantity multiple of lot size from data.                                                                                                      |
> | Error cases         | Mechanism unavailable -> button hidden.                                                                                                       |
> | Dependencies        | MKT-01, EXTERNAL_FACTS.                                                                                                                       |
> | Acceptance criteria | No code path calls any order endpoint (static search test); window opens with correct parameters (mocked).                                    |
> | Classification      | Confirmed requirement (from CLAUDE.md A3)                                                                                                     |

## 6. AI - Gemini (extension only, user's own key)

Group rules: A1 (Gemini key and prompts with market data never touch our backend),
A4 (educational only), A5 (model id, endpoint, limits from config - EXTERNAL_FACTS:
Gemini API models). Whether the API is callable from an extension context (CORS)
is NOT VERIFIED (Step 0.2 blocked).

### AI-01 Own-key setup with free-tier training warning

| Field               | Detail                                                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Description         | User enters their own Gemini API key; key stored in the encrypted vault; free-tier data-usage warning shown and acknowledged.                                |
| Purpose             | Enable AI features without us holding keys.                                                                                                                  |
| User type           | Any                                                                                                                                                          |
| Trigger             | Settings > AI > Enable.                                                                                                                                      |
| Input               | API key, tier acknowledgement.                                                                                                                               |
| Output              | AI enabled; key encrypted (F4).                                                                                                                              |
| Business rules      | Warning text per EXTERNAL_FACTS (free tier may be used for training; paid not) must be shown BEFORE enabling. Key validated with a minimal test call `[TA]`. |
| Validation rules    | Non-empty key; acknowledgement checked.                                                                                                                      |
| Error cases         | Invalid key; quota exceeded; network/CORS failure.                                                                                                           |
| Dependencies        | KITE-02 vault, AI-08.                                                                                                                                        |
| Acceptance criteria | Cannot enable without acknowledgement; key never in plaintext storage or logs.                                                                               |
| Classification      | Confirmed requirement                                                                                                                                        |

### AI-02 Explain chain

| Field               | Detail                                                                           |
| ------------------- | -------------------------------------------------------------------------------- |
| Description         | Plain-language explanation of the current chain and analytics.                   |
| Purpose             | Learning.                                                                        |
| User type           | Kite-connected user with AI enabled                                              |
| Trigger             | "Explain" button.                                                                |
| Input               | Compact summary of chain + ANA outputs (not raw full chain) `[TA]`.              |
| Output              | Streamed text with disclaimer.                                                   |
| Business rules      | Guardrails (AI-06); caps (AI-07).                                                |
| Validation rules    | Prompt size limit from config.                                                   |
| Error cases         | API error, safety block, cap reached.                                            |
| Dependencies        | AI-06, AI-07, ANA-*.                                                             |
| Acceptance criteria | Mocked API: prompt contains only allowed fields; output passes guardrail filter. |
| Classification      | Confirmed requirement                                                            |

### AI-03 Explain metric

| Field               | Detail                                                      |
| ------------------- | ----------------------------------------------------------- |
| Description         | Explain one metric (e.g. PCR) in context of current values. |
| Purpose             | Learning.                                                   |
| User type           | as AI-02                                                    |
| Trigger             | "?" on a metric card.                                       |
| Input               | Metric name, value, definition.                             |
| Output              | Short explanation.                                          |
| Business rules      | Static explanation shown when AI is disabled `[TA]`.        |
| Validation rules    | Metric id from fixed list.                                  |
| Error cases         | as AI-02.                                                   |
| Dependencies        | AI-06, UI-04.                                               |
| Acceptance criteria | Works with AI on (mocked) and off (static text).            |
| Classification      | Confirmed requirement                                       |

### AI-04 What changed

| Field               | Detail                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------- |
| Description         | Summarise changes between two snapshots (e.g. last 30 minutes - interval configurable). |
| Purpose             | Quick catch-up.                                                                         |
| User type           | as AI-02                                                                                |
| Trigger             | Button.                                                                                 |
| Input               | Diff of ANA outputs between snapshots (ANA-07).                                         |
| Output              | Bullet summary.                                                                         |
| Business rules      | Diff computed locally; only the diff sent `[TA]`.                                       |
| Validation rules    | Both snapshots exist.                                                                   |
| Error cases         | No earlier snapshot.                                                                    |
| Dependencies        | ANA-07, AI-06.                                                                          |
| Acceptance criteria | Diff function unit-tested; prompt contains diff only.                                   |
| Classification      | Confirmed requirement                                                                   |

### AI-05 Q&A on current data

| Field               | Detail                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Description         | User asks a free-text question about the current chain/analytics.                                                                                |
| Purpose             | Interactive learning.                                                                                                                            |
| User type           | as AI-02                                                                                                                                         |
| Trigger             | Chat input.                                                                                                                                      |
| Input               | Question + current summary context.                                                                                                              |
| Output              | Answer grounded in provided data, with disclaimer.                                                                                               |
| Business rules      | Questions asking for buy/sell advice get an educational refusal (AI-06). Conversation history stored locally only, retention from config `[TA]`. |
| Validation rules    | Question length limit.                                                                                                                           |
| Error cases         | as AI-02.                                                                                                                                        |
| Dependencies        | AI-06, AI-07.                                                                                                                                    |
| Acceptance criteria | Advice-seeking test prompts yield refusal (mocked model + local filter).                                                                         |
| Classification      | Confirmed requirement                                                                                                                            |

### AI-06 Guardrails

| Field               | Detail                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Description         | System instructions + local pre/post filters enforcing A4.                                                                                                                     |
| Purpose             | Compliance (A4, U-10).                                                                                                                                                         |
| User type           | System                                                                                                                                                                         |
| Trigger             | Every AI call.                                                                                                                                                                 |
| Input               | Prompt, model output.                                                                                                                                                          |
| Output              | Allowed output, or replaced with safe message.                                                                                                                                 |
| Business rules      | No buy/sell recommendations, no price targets presented as predictions, mandatory disclaimer; Gemini safety settings per EXTERNAL_FACTS (pending). Exact rules depend on U-10. |
| Validation rules    | Banned-phrase / pattern list in versioned config.                                                                                                                              |
| Error cases         | Filter false positives -> safe generic message.                                                                                                                                |
| Dependencies        | LEG-01, U-10.                                                                                                                                                                  |
| Acceptance criteria | Test suite of adversarial prompts against the local filter.                                                                                                                    |
| Classification      | Confirmed requirement; exact rules `[UBD]` U-10                                                                                                                                |

### AI-07 Usage caps

| Field               | Detail                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------- |
| Description         | Per-day / per-minute request and token caps set by the user, shown with current usage. |
| Purpose             | Protect the user's quota and bill.                                                     |
| User type           | AI user                                                                                |
| Trigger             | Every AI call.                                                                         |
| Input               | Caps (config defaults, user override).                                                 |
| Output              | Usage counters; block when cap reached.                                                |
| Business rules      | Counted locally; defaults respect free-tier limits from EXTERNAL_FACTS (pending).      |
| Validation rules    | Positive integers.                                                                     |
| Error cases         | Cap reached -> clear message, no call made.                                            |
| Dependencies        | AI-01.                                                                                 |
| Acceptance criteria | Cap enforcement tests; counters reset on configured boundary.                          |
| Classification      | Confirmed requirement                                                                  |

### AI-08 Kill switch

| Field               | Detail                                                                                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | One control that disables all AI calls immediately; plus a remote-config flag shipped in extension updates `[TA]`.                                         |
| Purpose             | Stop AI quickly if behaviour or policy changes.                                                                                                            |
| User type           | AI user; Operator                                                                                                                                          |
| Trigger             | User toggle; config flag.                                                                                                                                  |
| Input               | Flag.                                                                                                                                                      |
| Output              | All AI UI disabled; no network calls.                                                                                                                      |
| Business rules      | MV3 forbids remote code (F6); a remotely fetched JSON flag would be data, not code - whether to fetch any remote config at all `[UBD]` U-12 (privacy, A1). |
| Validation rules    | -                                                                                                                                                          |
| Error cases         | -                                                                                                                                                          |
| Dependencies        | AI-01..07.                                                                                                                                                 |
| Acceptance criteria | With switch on, no request reaches the (mocked) API.                                                                                                       |
| Classification      | Confirmed requirement; remote flag `[UBD]` U-12                                                                                                            |

## 7. ADV - Advanced features

### ADV-01 Greeks and IV

| Field               | Detail                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------- |
| Description         | Implied volatility and Greeks (delta, gamma, theta, vega) per option.                                         |
| Purpose             | Deeper learning.                                                                                              |
| User type           | Kite-connected user                                                                                           |
| Trigger             | Chain update (Web Worker).                                                                                    |
| Input               | Option price, spot, strike, time to expiry, risk-free rate and dividend assumptions (config).                 |
| Output              | IV + Greeks per contract.                                                                                     |
| Business rules      | Model choice (e.g. Black-76 / Black-Scholes) by ADR `[TA]`; rate input from config with source and date (A5). |
| Validation rules    | Solver convergence limits; reject impossible prices.                                                          |
| Error cases         | No convergence -> n/a.                                                                                        |
| Dependencies        | MKT-04, packages/analytics.                                                                                   |
| Acceptance criteria | Matches reference values from a published source within tolerance.                                            |
| Classification      | Confirmed requirement                                                                                         |

### ADV-02 Payoff builder

| Field               | Detail                                                                      |
| ------------------- | --------------------------------------------------------------------------- |
| Description         | Build a hypothetical multi-leg position and see payoff at expiry and today. |
| Purpose             | Learning strategies.                                                        |
| User type           | Any (works with live or manual prices `[TA]`)                               |
| Trigger             | User adds legs.                                                             |
| Input               | Legs (strike, type, side, lots), prices.                                    |
| Output              | Payoff chart, breakevens, max profit/loss.                                  |
| Business rules      | Hypothetical only; no order (A3); lot size from data.                       |
| Validation rules    | Leg limits from config.                                                     |
| Error cases         | Unbounded payoff shown as "unlimited".                                      |
| Dependencies        | ADV-01, UI-05.                                                              |
| Acceptance criteria | Known strategy fixtures (straddle, spread) give correct breakevens.         |
| Classification      | Confirmed requirement                                                       |

### ADV-03 Alerts

| Field               | Detail                                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Description         | User-defined alerts (price, OI change, PCR threshold) shown as browser notifications.                                   |
| Purpose             | Awareness without watching.                                                                                             |
| User type           | Kite-connected user                                                                                                     |
| Trigger             | Condition met on live data.                                                                                             |
| Input               | Alert rules.                                                                                                            |
| Output              | Notification; alert log.                                                                                                |
| Business rules      | Evaluated in the browser only while connected (A1); no server push `[TA]`; notifications permission justified (LEG-05). |
| Validation rules    | Rule schema.                                                                                                            |
| Error cases         | Disconnected -> alerts paused, shown.                                                                                   |
| Dependencies        | MKT-05, ANA-*.                                                                                                          |
| Acceptance criteria | Rule evaluation tests; no duplicate firing.                                                                             |
| Classification      | Confirmed requirement                                                                                                   |

### ADV-04 Paper-trade journal

| Field               | Detail                                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Description         | Record hypothetical trades and notes; track P&L.                                                                        |
| Purpose             | Practice without risk.                                                                                                  |
| User type           | Any                                                                                                                     |
| Trigger             | User adds entry.                                                                                                        |
| Input               | Instrument, side, qty, price, notes.                                                                                    |
| Output              | Journal with P&L.                                                                                                       |
| Business rules      | Clearly labelled "paper". Stored only in the browser (ADR-006); no backend sync (A1). Local export/import file allowed. |
| Validation rules    | Schema.                                                                                                                 |
| Error cases         | -                                                                                                                       |
| Dependencies        | ADV-05, U-5.                                                                                                            |
| Acceptance criteria | CRUD + P&L tests; export/import locally `[TA]`.                                                                         |
| Classification      | Confirmed requirement (local only per ADR-006)                                                                          |

### ADV-05 Preferences sync

| Field               | Detail                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Sync non-sensitive preferences (theme, columns, watch-list of underlyings, alert definitions without values `[TA]`) to the backend account. |
| Purpose             | Same setup across browsers.                                                                                                                 |
| User type           | Account user                                                                                                                                |
| Trigger             | Preference change; login.                                                                                                                   |
| Input               | Preferences DTO.                                                                                                                            |
| Output              | Stored per user (MySQL); last-write-wins with version `[TA]`.                                                                               |
| Business rules      | Whitelisted fields only; MUST NOT include keys, tokens, market data (A1) - enforced by DTO schema on both sides and a backend test.         |
| Validation rules    | Bean validation on DTO; size limit.                                                                                                         |
| Error cases         | Conflict -> newest wins, user notified `[TA]`.                                                                                              |
| Dependencies        | ACC-03, ACC-16.                                                                                                                             |
| Acceptance criteria | Backend rejects unknown fields; contract test proves no secret field exists.                                                                |
| Classification      | Confirmed requirement                                                                                                                       |

### ADV-06 Index flow (breadth)

| Field               | Detail                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------- |
| Description         | For an index, show how many constituents are up/down and weighted contribution.               |
| Purpose             | Context for index options.                                                                    |
| User type           | Kite-connected user                                                                           |
| Trigger             | Index selected.                                                                               |
| Input               | Constituent list + weights (source NOT VERIFIED), constituent quotes.                         |
| Output              | Breadth figures and contribution chart.                                                       |
| Business rules      | Weights from published source with date, never hardcoded (A5); subscription limits respected. |
| Validation rules    | Weights sum check.                                                                            |
| Error cases         | Weights outdated -> warning with date.                                                        |
| Dependencies        | MKT-02, MKT-05.                                                                               |
| Acceptance criteria | Fixture calculations correct.                                                                 |
| Classification      | Confirmed requirement                                                                         |

### ADV-07 News sentiment (optional)

| Field               | Detail                                                                   |
| ------------------- | ------------------------------------------------------------------------ |
| Description         | Headlines for the selected underlying with an educational sentiment tag. |
| Purpose             | Context.                                                                 |
| User type           | Kite-connected user                                                      |
| Trigger             | Underlying selected.                                                     |
| Input               | News source (licensing and API not identified).                          |
| Output              | Headlines + tag.                                                         |
| Business rules      | Source, licence and whether AI tags sentiment `[UBD]` U-7.               |
| Validation rules    | -                                                                        |
| Error cases         | Source unavailable.                                                      |
| Dependencies        | U-7, AI-06.                                                              |
| Acceptance criteria | Defined once U-7 is answered.                                            |
| Classification      | Confirmed requirement (optional); scope `[UBD]`                          |

### ADV-08 Kite-page content-script helpers (optional, fragile)

| Field               | Detail                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Description         | Small helpers injected into kite.zerodha.com pages (e.g. show our analytics next to an instrument).                                                                |
| Purpose             | Convenience.                                                                                                                                                       |
| User type           | Kite-connected user                                                                                                                                                |
| Trigger             | User visits Kite web.                                                                                                                                              |
| Input               | Page DOM (read only for locating UI).                                                                                                                              |
| Output              | Overlay UI.                                                                                                                                                        |
| Business rules      | Must not read session cookies/enctoken or scrape market data (A2); breaks when Kite's page changes; host permission must be justified (LEG-05). Scope `[UBD]` U-7. |
| Validation rules    | -                                                                                                                                                                  |
| Error cases         | Page structure changed -> helper disables itself silently.                                                                                                         |
| Dependencies        | U-7, LEG-05.                                                                                                                                                       |
| Acceptance criteria | Defined once U-7 is answered.                                                                                                                                      |
| Classification      | Confirmed requirement (optional); scope `[UBD]`                                                                                                                    |

## 8. OPS - Operations

### OPS-01 Logging

| Field               | Detail                                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Backend: SLF4J/Logback JSON with redaction converter and request ids (B5). Extension: logger with secret redaction (F7).                                       |
| Purpose             | Diagnose issues without leaking secrets.                                                                                                                       |
| User type           | Operator                                                                                                                                                       |
| Trigger             | All code paths.                                                                                                                                                |
| Input               | Log events.                                                                                                                                                    |
| Output              | Structured logs.                                                                                                                                               |
| Business rules      | Redact password, token, secret, authorization, api_key, access_token fields; no market data in backend logs (none exists there, A1). No telemetry (CLAUDE.md). |
| Validation rules    | -                                                                                                                                                              |
| Error cases         | -                                                                                                                                                              |
| Dependencies        | All.                                                                                                                                                           |
| Acceptance criteria | Redaction unit tests on both sides.                                                                                                                            |
| Classification      | Confirmed requirement                                                                                                                                          |

### OPS-02 Error-handling standards

| Field               | Detail                                                                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Backend: problem+json (RFC 9457) via a global exception handler. Extension: typed error results across the message bus with user-facing message mapping. |
| Purpose             | Consistent, safe errors.                                                                                                                                 |
| User type           | All                                                                                                                                                      |
| Trigger             | Any error.                                                                                                                                               |
| Input               | Exceptions.                                                                                                                                              |
| Output              | Problem documents / UI messages.                                                                                                                         |
| Business rules      | No stack traces or internal ids in responses; correlation id included.                                                                                   |
| Validation rules    | -                                                                                                                                                        |
| Error cases         | -                                                                                                                                                        |
| Dependencies        | OPS-01.                                                                                                                                                  |
| Acceptance criteria | MockMvc tests for each error type; extension mapping tests.                                                                                              |
| Classification      | Confirmed requirement                                                                                                                                    |

### OPS-03 Backups

| Field               | Detail                                                              |
| ------------------- | ------------------------------------------------------------------- |
| Description         | Scheduled MySQL backups with tested restore.                        |
| Purpose             | Data safety.                                                        |
| User type           | Operator                                                            |
| Trigger             | Schedule (config).                                                  |
| Input               | Database.                                                           |
| Output              | Encrypted backup files; restore runbook.                            |
| Business rules      | Retention aligned with deletion policy (U-8); hosting `[UBD]` U-11. |
| Validation rules    | -                                                                   |
| Error cases         | Backup failure alerting.                                            |
| Dependencies        | U-8, U-11.                                                          |
| Acceptance criteria | Documented restore drill executed.                                  |
| Classification      | Confirmed requirement                                               |

### OPS-04 CI

| Field               | Detail                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Description         | Automated build + tests for both branches (backend: mvnw verify with Testcontainers; frontend: typecheck, lint, unit tests, build). |
| Purpose             | Prevent regressions.                                                                                                                |
| User type           | Operator                                                                                                                            |
| Trigger             | Push / PR.                                                                                                                          |
| Input               | Code.                                                                                                                               |
| Output              | Pass/fail.                                                                                                                          |
| Business rules      | CI provider by ADR (GitHub Actions likely `[TA]`); secrets scanning; lockfile enforced.                                             |
| Validation rules    | -                                                                                                                                   |
| Error cases         | -                                                                                                                                   |
| Dependencies        | All.                                                                                                                                |
| Acceptance criteria | Pipeline runs green on both branches.                                                                                               |
| Classification      | Confirmed requirement                                                                                                               |

### OPS-05 Deployment

| Field               | Detail                                                                         |
| ------------------- | ------------------------------------------------------------------------------ |
| Description         | Backend deployment (container image) and Chrome Web Store packaging.           |
| Purpose             | Release.                                                                       |
| User type           | Operator                                                                       |
| Trigger             | Owner approval only (CLAUDE.md).                                               |
| Input               | Built artifacts.                                                               |
| Output              | Running backend; store package.                                                |
| Business rules      | Never deploy or publish without explicit owner approval; hosting `[UBD]` U-11. |
| Validation rules    | -                                                                              |
| Error cases         | Rollback procedure.                                                            |
| Dependencies        | OPS-04, LEG-*.                                                                 |
| Acceptance criteria | Documented, rehearsed deploy + rollback.                                       |
| Classification      | Confirmed requirement                                                          |

## 9. LEG - Legal and policy

### LEG-01 Disclaimer

| Field               | Detail                                                                      |
| ------------------- | --------------------------------------------------------------------------- |
| Description         | Educational-use disclaimer shown at onboarding and on analytics/AI screens. |
| Purpose             | A4; regulatory caution (U-10).                                              |
| User type           | All                                                                         |
| Trigger             | Onboarding; persistent footer.                                              |
| Input               | Versioned text.                                                             |
| Output              | Displayed + acknowledged.                                                   |
| Business rules      | Final wording `[UBD]` U-10 (SEBI, Part F D7).                               |
| Validation rules    | -                                                                           |
| Error cases         | -                                                                           |
| Dependencies        | UI-07, U-10.                                                                |
| Acceptance criteria | Visible on every data screen.                                               |
| Classification      | Confirmed requirement                                                       |

### LEG-02 Privacy policy

| Field               | Detail                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| Description         | Policy covering what backend stores, what stays local, Gemini/Kite third parties, DPDP rights. |
| Purpose             | DPDP; Web Store requirement (pending verification).                                            |
| User type           | All                                                                                            |
| Trigger             | Linked from onboarding, settings, store listing.                                               |
| Input               | Versioned document.                                                                            |
| Output              | Published page; version used by ACC-17.                                                        |
| Business rules      | Must match actual data flows (A1).                                                             |
| Validation rules    | -                                                                                              |
| Error cases         | -                                                                                              |
| Dependencies        | ACC-17, docs/COMPLIANCE_ANALYSIS.md (to be created).                                           |
| Acceptance criteria | Every stored field in the backend appears in the policy.                                       |
| Classification      | Confirmed requirement                                                                          |

### LEG-03 Terms of use

| Field               | Detail                                                         |
| ------------------- | -------------------------------------------------------------- |
| Description         | Terms of service.                                              |
| Purpose             | Legal basis.                                                   |
| User type           | All                                                            |
| Trigger             | Registration / onboarding.                                     |
| Input               | Versioned document.                                            |
| Output              | Published; version used by ACC-17.                             |
| Business rules      | Legal review by owner (agent does not draw legal conclusions). |
| Validation rules    | -                                                              |
| Error cases         | -                                                              |
| Dependencies        | ACC-17.                                                        |
| Acceptance criteria | Owner-approved version published.                              |
| Classification      | Confirmed requirement                                          |

### LEG-04 Limited Use statement

| Field               | Detail                                                 |
| ------------------- | ------------------------------------------------------ |
| Description         | Chrome Web Store Limited Use disclosure for user data. |
| Purpose             | Store policy (details NOT VERIFIED, Step 0.2).         |
| User type           | All                                                    |
| Trigger             | Store listing; privacy policy.                         |
| Input               | Policy text.                                           |
| Output              | Statement published.                                   |
| Business rules      | Must match actual behaviour.                           |
| Validation rules    | -                                                      |
| Error cases         | -                                                      |
| Dependencies        | LEG-02, EXTERNAL_FACTS (Chrome - pending).             |
| Acceptance criteria | Statement present and consistent with privacy policy.  |
| Classification      | Confirmed requirement                                  |

### LEG-05 Permissions justification

| Field               | Detail                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| Description         | docs/PERMISSIONS_JUSTIFICATION.md lists each manifest permission and host permission with reason (F6). |
| Purpose             | Minimum permissions; store review.                                                                     |
| User type           | Operator / reviewer                                                                                    |
| Trigger             | Any manifest change.                                                                                   |
| Input               | manifest.json.                                                                                         |
| Output              | Justification document.                                                                                |
| Business rules      | No permission without a row; test compares manifest to document `[TA]`.                                |
| Validation rules    | -                                                                                                      |
| Error cases         | -                                                                                                      |
| Dependencies        | F6, ADV-03, ADV-08.                                                                                    |
| Acceptance criteria | Automated check: every manifest permission documented.                                                 |
| Classification      | Confirmed requirement                                                                                  |

## 10. Final traceability matrix - executed evidence only

This matrix is not based on planned test IDs or implementation presence. Evidence means an executed result:

- **Verified**: relevant test(s) in a passed suite executed successfully.
- **Partially verified**: only a subset of the requirement was executed.
- **Blocked**: Docker/Testcontainers or another required environment prevented execution.
- **Scope unresolved**: owner decision is still open.
- **Not executed**: no relevant executable test result was recorded.
- **Dropped**: explicitly removed.

Frontend: 666 fast or 669 full Vitest tests passed in recorded runs. Backend: 198 unit/web tests passed; 52 Docker/Testcontainers IT tests were blocked with Docker unavailable. The Playwright suite has tag selection only; no Playwright browser execution result is recorded in this matrix.

| Req     | Logic                                                            | UI                                          | Storage                              | API                                          | Test                                                                                                  | Status             |
| ------- | ---------------------------------------------------------------- | ------------------------------------------- | ------------------------------------ | -------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------ |
| ACC-01  | Verified: RegistrationServiceTest, AuthControllerTest            | Executed: account.test.tsx                  | Blocked: MySQL repository/IT         | Partially: web slice pass; Docker IT blocked | `AuthControllerTest`, `RegistrationServiceTest`, `account.test.tsx`                                   | Partially verified |
| ACC-02  | Verified: EmailVerificationServiceTest, PasswordResetServiceTest | Executed: account reset/verify tests        | Blocked: MySQL token IT              | Executed: AuthControllerTest web slice       | `EmailVerificationServiceTest`, `PasswordResetServiceTest`, `AuthControllerTest`, `account.test.tsx`  | Partially verified |
| ACC-03  | Verified: LoginServiceTest, LockoutServiceTest, JwtSecurityTest  | Executed: account login tests               | Blocked: MySQL session IT            | Executed: AuthControllerTest web slice       | `LoginServiceTest`, `LockoutServiceTest`, `JwtSecurityTest`, `AuthControllerTest`, `account.test.tsx` | Partially verified |
| ACC-04  | Verified: SessionServiceTest                                     | Executed: account sign-out                  | Blocked: MySQL IT                    | Executed: AccountControllerTest web slice    | `SessionServiceTest`, `AccountControllerTest`, `account.test.tsx`                                     | Partially verified |
| ACC-05  | Verified: SessionServiceTest refresh reuse/rotation              | Executed: account session UI                | Blocked: MySQL concurrency IT        | Executed: AuthControllerTest web slice       | `SessionServiceTest`, `AuthControllerTest`, `account.test.tsx`                                        | Partially verified |
| ACC-06  | Verified: EmailVerificationServiceTest, PasswordResetServiceTest | Executed: reset UI                          | Blocked: MySQL token IT              | Executed: AuthControllerTest web slice       | `EmailVerificationServiceTest`, `PasswordResetServiceTest`, `AuthControllerTest`                      | Partially verified |
| ACC-07  | Verified: AccountServiceTest, SessionServiceTest                 | Executed: session UI                        | Blocked: MySQL IT                    | Executed: AccountControllerTest web slice    | `AccountServiceTest`, `SessionServiceTest`, `AccountControllerTest`, `account.test.tsx`               | Partially verified |
| ACC-08  | Verified: AccountServiceTest                                     | Executed: change-password UI                | Blocked: MySQL IT                    | Executed: AccountControllerTest web slice    | `AccountServiceTest`, `AccountControllerTest`, `account.test.tsx`                                     | Partially verified |
| ACC-09  | Verified: AccountServiceTest                                     | Executed: email-change UI                   | Blocked: MySQL IT                    | Executed: AccountControllerTest web slice    | `AccountServiceTest`, `AccountControllerTest`, `account.test.tsx`                                     | Partially verified |
| ACC-10  | Not executed                                                     | Not executed                                | Not executed                         | Not executed                                 | No executed test                                                                                      | Scope unresolved   |
| ACC-11  | Not executed                                                     | Not executed                                | Not executed                         | Not executed                                 | No executed test                                                                                      | Scope unresolved   |
| ACC-12  | Verified: AccountControllerTest                                  | Executed: account screen                    | Blocked: MySQL IT                    | Executed: AccountControllerTest web slice    | `AccountControllerTest`, `account.test.tsx`                                                           | Partially verified |
| ACC-13  | Verified: SessionServiceTest, SecurityEventQueryServiceTest      | Executed: account session UI                | Blocked: MySQL IT                    | Executed: AccountControllerTest web slice    | `SessionServiceTest`, `SecurityEventQueryServiceTest`, `account.test.tsx`                             | Partially verified |
| ACC-14  | Verified: SecurityEventQueryServiceTest, A1GuardTest             | Executed: account UI                        | Blocked: MySQL IT                    | Executed: AccountControllerTest web slice    | `SecurityEventQueryServiceTest`, `A1GuardTest`, `AccountControllerTest`                               | Partially verified |
| ACC-15  | Verified: DeletionServiceTest                                    | Executed: delete UI                         | Blocked: MySQL cascade/delete IT     | Executed: AccountControllerTest web slice    | `DeletionServiceTest`, `AccountServiceTest`, `AccountControllerTest`, `account.test.tsx`              | Partially verified |
| ACC-16  | Verified: ExportServiceTest                                      | Executed: export UI                         | Blocked: MySQL IT                    | Executed: AccountControllerTest web slice    | `ExportServiceTest`, `AccountServiceTest`, `AccountControllerTest`, `account.test.tsx`                | Partially verified |
| ACC-17  | Verified: AccountServiceTest, DeletionServiceTest                | Executed: account UI                        | Blocked: MySQL IT                    | Executed: AccountControllerTest web slice    | `AccountServiceTest`, `DeletionServiceTest`, `AccountControllerTest`                                  | Partially verified |
| KITE-01 | Verified: setup/login tests                                      | Executed: kiteWizard.test.tsx               | Verified: vault/setup tests          | Mock Kite/REST only                          | `kiteSetup.test.ts`, `kiteWizard.test.tsx`, `kiteLogin.test.ts`                                       | Verified           |
| KITE-02 | Verified: vault core tests                                       | Executed: vault cards                       | Verified: vault tests                | Not executed: real Kite API                  | `core/vault.test.ts`, `vaultHardening.test.ts`, `sidepanel/vault.test.tsx`                            | Verified           |
| KITE-03 | Verified: login/connection tests                                 | Executed: kiteConnect.test.tsx              | Verified: vault unlock               | Mock Kite login only                         | `kiteLogin.test.ts`, `kiteConnection.test.ts`, `kiteConnect.test.tsx`                                 | Verified           |
| KITE-04 | Verified: REST checksum/allow-list tests                         | Executed: setup/connect UI                  | Verified: vault credential tests     | Mocked REST executed                         | `kiteRest.test.ts`, `reviewFixes.test.ts`, `kiteConnect.test.tsx`                                     | Verified           |
| KITE-05 | Verified: sessionExpiry.test.ts                                  | Executed: expiry UI                         | Verified: expiry logic               | Mock API only                                | `sessionExpiry.test.ts`, `kiteConnect.test.tsx`                                                       | Verified           |
| KITE-06 | Verified: Kite connection/disconnect tests                       | Executed: disconnect UI                     | Verified: vault behavior             | Mocked REST executed                         | `kiteConnection.test.ts`, `kiteConnect.test.tsx`                                                      | Verified           |
| KITE-07 | Verified: vault/wipe tests                                       | Executed: forget UI                         | Verified: wipe tests                 | Mocked Kite invalidate                       | `vaultHardening.test.ts`, `kiteConnect.test.tsx`                                                      | Verified           |
| KITE-08 | Verified: connection machine/WS manager                          | Executed: status bar/UI                     | Not executed: real persisted session | Mocked WS/REST executed                      | `connectionMachine.test.ts`, `kiteWebSocketManager.test.ts`, `kiteConnect.test.tsx`                   | Verified           |
| MKT-01  | Verified: instruments loader/job                                 | Executed: instruments card                  | Verified: instrument storage         | Mocked REST executed                         | `instrumentsLoader.test.ts`, `instrumentsJob.test.ts`, `instruments.test.tsx`                         | Verified           |
| MKT-02  | Verified: universe tests                                         | Executed: selector tests                    | Verified: supplied universe          | Not executed: real instruments               | `universe.test.ts`, `selector.test.tsx`                                                               | Verified           |
| MKT-03  | Verified: Kite REST quote tests                                  | Executed: instrument/chain UI               | Verified: quote storage              | Mocked REST executed                         | `kiteRest.test.ts`, `instruments.test.tsx`, `optionChain.test.ts`                                     | Verified           |
| MKT-04  | Verified: optionChain/window tests                               | Executed: live chain/selector               | Verified: quote merge                | Mocked WS/REST executed                      | `optionChain.test.ts`, `liveOptionChainTable.test.tsx`, `selector.test.tsx`                           | Verified           |
| MKT-05  | Verified: ticks/WS manager                                       | Executed: market/live chain UI              | Verified: tick freshness             | Mocked WS executed                           | `kiteTicks.test.ts`, `kiteWebSocketManager.test.ts`, `marketStatus.test.tsx`                          | Verified           |
| MKT-06  | Verified: optionChain diff tests                                 | Executed: live chain UI                     | Not executed: real storage           | Mocked WS executed                           | `optionChain.test.ts`, `liveOptionChainTable.test.tsx`                                                | Verified           |
| MKT-07  | Verified: marketStatus.test.ts                                   | Executed: market status panel               | Verified: snapshot state             | Not executed                                 | `marketStatus.test.ts`, `marketStatus.test.tsx`                                                       | Verified           |
| MKT-08  | Verified: optionChain/marketStatus                               | Executed: stale-state UI                    | Verified: stale timestamp merge      | Mocked WS/REST executed                      | `optionChain.test.ts`, `marketStatus.test.tsx`                                                        | Verified           |
| ANA-01  | Verified: pcr fixtures/property                                  | Executed: analytics panel                   | Not applicable                       | Not applicable                               | `pcr.test.ts`, `property.test.ts`, `analyticsPanel.test.tsx`                                          | Verified           |
| ANA-02  | Verified: maxPain fixtures/property                              | Executed: analytics panel                   | Not applicable                       | Not applicable                               | `maxPain.test.ts`, `property.test.ts`, `analyticsPanel.test.tsx`                                      | Verified           |
| ANA-03  | Verified: oiChange fixtures                                      | Executed: analytics panel                   | Not applicable                       | Not applicable                               | `oiChange.test.ts`, `analyticsPanel.test.tsx`                                                         | Verified           |
| ANA-04  | Verified: buildUp/buildUpSummary                                 | Executed: analytics panel                   | Not applicable                       | Not applicable                               | `buildUp.test.ts`, `buildUpSummary.test.ts`, `analyticsPanel.test.tsx`                                | Verified           |
| ANA-05  | Verified: supportResistance                                      | Executed: analytics panel                   | Not applicable                       | Not applicable                               | `supportResistance.test.ts`, `analyticsPanel.test.tsx`                                                | Verified           |
| ANA-06  | Verified: marketStance/property                                  | Executed: analytics panel                   | Not applicable                       | Not applicable                               | `marketStance.test.ts`, `property.test.ts`, `analyticsPanel.test.tsx`                                 | Verified           |
| ANA-07  | Verified: appDb/IDB tests                                        | Executed: analytics state                   | Verified: IDB tests                  | Not applicable                               | `idb.test.ts`, `analyticsPanel.test.tsx`                                                              | Partially verified |
| UI-01   | Verified: shell/bus tests                                        | Executed: shell/popup tests                 | Not executed: browser entrypoint     | Not applicable                               | `shell.test.tsx`, `popupReview.test.tsx`                                                              | Verified           |
| UI-02   | Verified: universe/optionChain                                   | Executed: selector.test.tsx                 | Verified: supplied data              | Not applicable                               | `selector.test.tsx`, `universe.test.ts`                                                               | Verified           |
| UI-03   | Verified: rerender logic                                         | Executed: live chain/axe                    | Verified: quote merge                | Not applicable                               | `liveOptionChainTable.test.tsx`                                                                       | Verified           |
| UI-04   | Verified: analytics summary                                      | Executed: analytics panel                   | Not applicable                       | Not applicable                               | `analyticsPanel.test.tsx`                                                                             | Verified           |
| UI-05   | Verified: analytics/table                                        | Executed: table alternatives                | Not applicable                       | Not applicable                               | `analyticsPanel.test.tsx`, `liveOptionChainTable.test.tsx`                                            | Verified           |
| UI-06   | Verified: settings/storage                                       | Executed: settings/AI UI                    | Verified: appSettingsStorage         | Not applicable                               | `settingsOnboarding.test.tsx`, `aiSettings.test.tsx`, `appSettingsStorage.test.ts`                    | Verified           |
| UI-07   | Verified: account/Kite state                                     | Executed: onboarding/Kite UI                | Verified: vault/settings             | Mocked bus                                   | `settingsOnboarding.test.tsx`, `kiteWizard.test.tsx`, `account.test.tsx`                              | Verified           |
| UI-08   | Verified: app-state/Kite state                                   | Executed: appState/shell/market             | Verified: relevant state             | Mocked bus                                   | `appState.test.ts`, `shell.test.tsx`, `kiteConnect.test.tsx`, `marketStatus.test.tsx`                 | Verified           |
| UI-09   | Verified: component axe/keyboard tests                           | Executed: shell/wizard/popup/vault/settings | Not applicable                       | Not applicable                               | Component suites; manual walkthrough not executed                                                     | Partially verified |
| UI-10   | Verified: theme/component tests                                  | Executed: shell/settings axe                | Not applicable                       | Not applicable                               | `shell.test.tsx`, `settingsOnboarding.test.tsx`                                                       | Verified           |
| UI-11   | Dropped                                                          | Dropped                                     | Dropped                              | Dropped                                      | ADR-022                                                                                               | Dropped            |
| AI-01   | Verified: setup/client tests                                     | Executed: AI settings                       | Verified: key/vault tests            | Mocked Gemini                                | `aiSetupHandlers.test.ts`, `geminiClient.test.ts`, `aiSettings.test.tsx`                              | Verified           |
| AI-02   | Verified: Gemini client                                          | Executed: AI settings/panel                 | Verified: key storage                | Mocked Gemini REST/SSE                       | `geminiClient.test.ts`, `aiSettings.test.tsx`, `aiPanel.test.tsx`                                     | Verified           |
| AI-03   | Verified: AI context tests                                       | Executed: Explain actions                   | Verified: context tests              | Mocked prompt flow                           | `aiContext.test.ts`, `analyticsPanel.test.tsx`, `aiPanel.test.tsx`                                    | Verified           |
| AI-04   | Verified: prompt templates                                       | Executed: AI panel                          | Not applicable                       | Mocked model                                 | `promptTemplates.test.ts`, `aiPanel.test.tsx`                                                         | Verified           |
| AI-05   | Verified: prompt/guard tests                                     | Executed: AI panel                          | Verified: chat/history               | Mocked model                                 | `promptTemplates.test.ts`, `aiPanel.test.tsx`                                                         | Verified           |
| AI-06   | Verified: guard/cooldown tests                                   | Executed: AI panel states                   | Verified: cooldown storage           | Mocked Gemini                                | `promptTemplates.test.ts`, `cooldown.test.ts`, `aiPanel.test.tsx`                                     | Verified           |
| AI-07   | Verified: usage/cooldown                                         | Executed: AI settings/panel                 | Verified: counters                   | Mocked Gemini                                | `usage.test.ts`, `cooldown.test.ts`, `aiSettings.test.tsx`, `aiPanel.test.tsx`                        | Verified           |
| AI-08   | Verified: setup/panel tests                                      | Executed: AI switch/panel                   | Verified: kill switch                | Mocked/no Google call                        | `aiSetupHandlers.test.ts`, `aiSettings.test.tsx`, `aiPanel.test.tsx`                                  | Verified           |
| ADV-01  | Not executed                                                     | Not executed                                | Not executed                         | Not executed                                 | No executed test                                                                                      | Not executed       |
| ADV-02  | Not executed                                                     | Not executed                                | Not executed                         | Not executed                                 | No executed test                                                                                      | Not executed       |
| ADV-03  | Not executed                                                     | Not executed                                | Not executed                         | Blocked: backend IT                          | No executed test                                                                                      | Not executed       |
| ADV-04  | Not executed                                                     | Not executed                                | Not executed                         | Not executed                                 | No executed test                                                                                      | Not executed       |
| ADV-05  | Not executed                                                     | Not executed                                | Not executed                         | Blocked: backend IT                          | No executed test                                                                                      | Not executed       |
| ADV-06  | Not executed                                                     | Not executed                                | Not executed                         | Not executed                                 | No executed test                                                                                      | Not executed       |
| ADV-07  | Not executed                                                     | Not executed                                | Not executed                         | Not executed                                 | No automated test planned or executed                                                                 | Scope unresolved   |
| ADV-08  | Not executed                                                     | Not executed                                | Not executed                         | Not executed                                 | No automated test planned or executed                                                                 | Deferred           |
| OPS-01  | Verified: redactor/security tests                                | Executed: security UI tests                 | Verified: secret scan tests          | No real secret API                           | `LogRedactorTest`, `JsonLogRedactionTest`, `securityReview.test.ts`, `vaultHardening.test.ts`         | Verified           |
| OPS-02  | Verified: AppError/logger                                        | Executed: component errors                  | Not applicable                       | Mocked API client                            | `appError.test.ts`, `apiClient.test.ts`                                                               | Verified           |
| OPS-03  | Not executed                                                     | Not executed                                | Restore drill not executed           | Not applicable                               | No executed restore test                                                                              | Not executed       |
| OPS-04  | Verified locally: suite split scripts                            | Scripts/tags verified locally               | Not applicable                       | Backend fast Maven pass                      | GitHub workflow itself not executed                                                                   | Partially verified |
| OPS-05  | Not executed                                                     | Not executed                                | Not executed                         | Not executed                                 | No release drill                                                                                      | Not executed       |
| LEG-01  | Verified: disclaimer UI tests                                    | Executed: settings/onboarding/AI UI         | Not applicable                       | Not applicable                               | Component suites; legal review not executed                                                           | Partially verified |
| LEG-02  | Not executed                                                     | Not executed                                | Not executed                         | Not executed                                 | No policy-diff review executed                                                                        | Not executed       |
| LEG-03  | Not executed                                                     | Owner/lawyer review not executed            | Not applicable                       | Not applicable                               | No executed review evidence                                                                           | Not executed       |
| LEG-04  | Not executed                                                     | Not executed                                | Not applicable                       | Not applicable                               | No executed review evidence                                                                           | Not executed       |
| LEG-05  | Verified: architecture/permission tests                          | Not applicable                              | Not applicable                       | Not applicable                               | `architecture.test.ts`, `securityReview.test.ts`                                                      | Partially verified |

## 11. Recommended extra features

**Benchmark gap:** Part A (the benchmark of the competing product, "Stockan" per
EXTERNAL_FACTS) has NOT been given to the agent, and the Chrome Web Store listing
could not be read (network blocked, Step 0.2). So the list below is NOT yet a
comparison against the benchmark. Once Part A is provided, each item will be
marked "benchmark has it / benchmark lacks it" and this section re-reviewed.

All items: classification **Proposed improvement**, not approved.
Effort: S = up to ~2 days, M = ~1 week, L = 2+ weeks (rough, agent estimate).

| ID     | Feature                                                                              | Why it helps learners                            | Constraints / risks                                                                 | Effort |
| ------ | ------------------------------------------------------------------------------------ | ------------------------------------------------ | ----------------------------------------------------------------------------------- | ------ |
| EXT-01 | Glossary + "learn mode" tooltips on every column and metric                          | Core to the educational positioning (A4)         | Static content, no AI needed                                                        | S      |
| EXT-02 | Expiry-day / day-to-expiry indicator with theta-decay explainer                      | Shows how time affects option prices             | Expiry dates from data only (A5)                                                    | S      |
| EXT-03 | Multi-expiry OI comparison (same strikes across expiries)                            | See where positioning concentrates over time     | More subscriptions; WebSocket limits NOT VERIFIED                                   | M      |
| EXT-04 | IV smile / skew chart per expiry                                                     | Visual intuition for volatility                  | Needs ADV-01                                                                        | M      |
| EXT-05 | Historical end-of-day OI replay (from local snapshots)                               | Review past sessions offline                     | Only data the user captured locally (A1)                                            | M      |
| EXT-06 | Export chain / analytics to CSV (local download)                                     | Own analysis in spreadsheets                     | Data stays on the user's machine; check Kite terms on redistribution (NOT VERIFIED) | S      |
| EXT-07 | Keyboard shortcuts and compact/dense table mode                                      | Faster use on small screens                      | -                                                                                   | S      |
| EXT-08 | Session health panel (token expiry countdown, WebSocket status, rate-limit headroom) | Transparency when things stop updating           | Expiry time from config (A5)                                                        | S      |
| EXT-09 | Strategy templates in payoff builder (straddle, strangle, spreads) with explanations | Structured learning                              | Educational labels only (A4)                                                        | S      |
| EXT-10 | Local vault backup/restore file (encrypted)                                          | Move to another browser without re-entering keys | File must remain encrypted; never via backend (A1)                                  | M      |
| EXT-11 | Data-freshness watermark on every number (age in seconds)                            | Avoid acting on stale data                       | Builds on MKT-08                                                                    | S      |
| EXT-12 | Hindi (and other Indian language) UI localisation                                    | Wider audience                                   | Translation of disclaimers needs legal review                                       | L      |
