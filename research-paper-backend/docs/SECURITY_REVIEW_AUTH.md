# Security Review - Authentication (Phase 3)

Step 3.9 - 2026-11-29. Same file on both branches. No features added; fixes and tests only.

## 1. Scope and method

- **Code:** backend (branch `backend`): register, verify-email, resend, login + lockout, JWT,
  refresh rotation, logout / logout-all, forgot / reset / change password, change email, sessions,
  security events, deletion + job, export + reauth, SecurityConfig (CORS, chains, headers), DTOs,
  problem+json, logging / redaction, rate limits, client IP. Extension (branch `frontend`, Step 3.8):
  service-worker API client, token store, account bus messages, side-panel screens, manifest / CSP,
  backend landing pages.
- **Standards:** OWASP ASVS 4.0.3 Level 2 - V2 Authentication, V3 Session Management, V4 Access
  Control; OWASP API Security Top 10 2023 (API1 BOLA, API2 Broken Authentication, API3 BOPLA / mass
  assignment, API4 Resource Consumption, API5 BFLA, API8 Misconfiguration).
- **How:** two independent read-only reviews (one backend, one extension; reviewers were given the
  code and the checklist, not my conclusions) plus my own checks. Every finding below was verified
  against the code before it was rated; severity = impact x likelihood for this product (account
  data only - no Kite/Gemini data ever reaches the backend, rule A1).
- **Limits:** no dynamic testing against a deployed system; integration tests run in CI (no Docker
  in this session); production infrastructure (TLS proxy, backups) does not exist yet.

## 2. Result

**No open Critical or High.** Two High findings were fixed with tests (F-B1, F-B9). Mediums and Lows
that were cheap and safe were fixed too; the rest are listed in section 5 with owner/next step.

| Severity | Found | Fixed in 3.9 | Open |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 2 | 2 | 0 |
| Medium | 7 | 4 | 3 |
| Low | 11 | 5 | 6 |

## 3. Fixed findings (with tests)

| Id | Severity | Finding | Fix | Tests |
|---|---|---|---|---|
| F-B1 | **High** (ASVS 2.5, 3.3.3; API2) | An open **email-change link survived** password reset, password change, logout-all and deletion. Attacker with the password once: request change to own address -> victim resets password -> attacker confirms the still-valid link -> owns the account (then resets the password). Also: a password change left open reset links valid. | New `PendingLinks.invalidateAll`: CHANGE_EMAIL and reset links superseded on reset, change password, logout-all, deletion request. | `PasswordAndEmailChangeIT.securityReview_emailChangeLinkDiesWithResetPasswordChangeAndLogoutAll` (3 recovery paths), `..._passwordChangeKillsAnOpenResetLink`, `AccountDataIT.securityReview_deletionRequestKillsAnOpenEmailChangeLink`; unit: PasswordResetServiceTest, AccountServiceTest, DeletionServiceTest verify the supersede calls |
| F-B9 | **High** (raised from the reviewer's Low; ASVS 3.3; availability) | The 30 s `ver` cache rejected the **new** access token issued right after a version bump (password change -> refresh): the extension's single retry then failed and the user was **signed out after every password change** in production (tests use cache TTL 0, so no test saw it). Also old tokens stayed valid up to 30 s (documented, kept). | `TokenVersionValidator`: a token newer than the cached version reloads the entry instead of failing; a forged future version still fails. | `TokenVersionValidatorTest` (2, production TTL 30 s) |
| F-B5 | Medium (ASVS 7.2.1, 2.2.3) | A wrong password on public `/auth/cancel-deletion` threw inside the transaction, so the LOGIN_FAILED / lock events were **rolled back** and the lock notice mail never sent (no audit trail for guessing). | `@Transactional(noRollbackFor = ApiException, RateLimitExceededException)`. | `AccountDataIT.securityReview_wrongPasswordOnCancelDeletionIsRecorded` |
| F-B4 | Medium (ASVS 2.2.1; API4) | Per-IP limits keyed by the full IPv6 address: one /64 = 2^64 buckets (unlimited spraying / register / forgot). | `ClientIpResolver.rateLimitKey`: IPv6 by /64 for every `*-ip` limit. | `ClientIpResolverTest.rateLimitKeysGroupIpv6By64` |
| F-E1 | Medium (ASVS 3.3.4) | Extension "Sign out all devices" cleared local tokens and said "signed out on every device" **even when the server call failed** - the panic button could silently not work. | Tokens cleared only on success (or when the session is already over); the UI shows "Could not sign out other devices" and allows a retry. Plain logout still clears locally (AUTH_DESIGN 6 mitigation 6). | `securityReview.test.ts` (F1, 3 tests), `account.test.tsx` "sign out everywhere: a failure stays on the screen" |
| F-E2 | Medium (session-state integrity) | Bus timeout (20 s) shorter than the worker's worst case (refresh + request + retry, 15 s each): UI could report failure for a delete/password change the server then completed. | Account bus timeout 65 s (> 4 x 15 s). | `securityReview.test.ts` F2 |
| F-B7 | Low | Lockout counter update not atomic (parallel failures lost). | `Cache.asMap().compute`. | `LockoutServiceTest.parallelFailuresAreAllCounted` (16 threads) |
| F-E3 | Low (ASVS 3.5) | Token save wrote the access token before the rotated refresh token: a worker killed between the writes kept the OLD refresh token -> next refresh = reuse alarm, session revoked. | Refresh token + user written first. | `securityReview.test.ts` F3 |
| F-E4 | Low | A refresh in flight during logout could write tokens back. | Token-store generation counter; a refresh started before `clear()` does not save. | `securityReview.test.ts` F4 |
| F-E6 | Low (ASVS 3.1.1) | Reset token stayed in the side panel's URL hash / history. | `history.replaceState` after reading the deep link. | covered by the deep-link component test (behaviour unchanged) |
| F-E7 | Low | Redactor had no pattern for our `rt_` refresh tokens (none are logged today). | Value pattern added. | `securityReview.test.ts` F7 |

## 4. Checklist results (no finding)

| Area | Result | Evidence |
|---|---|---|
| Enumeration - register | Same 202 body for new / unverified / verified; exactly one Argon2 hash per path; mail async after commit (timing IT median ratio 0.80 in CI) | RegistrationService, RegistrationFlowIT |
| Enumeration - login | Dummy-hash Argon2 for unknown emails, one uniform 401; "not verified" / "deletion pending" only after the right password | LoginService, LoginServiceTest |
| Enumeration - forgot / resend / change-email / cancel-deletion | Same answer either way; taken new address = same 202 + notice to its owner; 409 only to a valid token holder | PasswordResetService, AccountService, PasswordAndEmailChangeIT |
| Brute force | Login: per-IP limit + per-account progressive lockout (also for unknown emails); reset/verify/confirm per IP; reauth/change/delete per user; refresh per IP + per family | LockoutService, RateLimiter, RateLimitIT, LoginSessionIT |
| Token entropy / storage (server) | 256-bit SecureRandom, only SHA-256 hashes stored, shape checked before lookup, single use under row lock (reset, email change, refresh) | OneTimeTokens, RefreshTokens, repositories |
| JWT | ES256 only, `kid`, `typ at+jwt`, iss/aud/exp required, 30 s skew, P-256 keys, prod fails without keys, unknown subject invalid, no email in claims | JwtSecurityTest (alg none, HS256, foreign key, typ, iss, aud, exp, ver) |
| Token storage (extension) | Access token: worker memory + storage.session (TRUSTED_CONTEXTS); refresh token: storage.local (AUTH_DESIGN 6 residual risk accepted); tokens never cross the bus | tokenStore, apiClient.test.ts |
| Leaks - logs | DTO `toString` redacted; backend maskers (JWT, Bearer, key=value); extension logs method/path/status only; bus never logs sensitive payloads; password never reaches console/DOM (component test) | logback maskers, logger.test.ts, account.test.tsx |
| Leaks - URLs | Tokens only in URL **fragments** (never sent to servers / Referer); landing pages post on explicit action and clear the fragment; no tokens in query strings; cursors kept out of logs | MailEventListener, landing JS |
| Refresh race | Rotation under `SELECT ... FOR UPDATE`; a second concurrent refresh with the same token is treated as reuse (family revoked) - by design, the extension refreshes single-flight (race test: 5 concurrent 401s -> 1 refresh) | SessionService, RefreshTokenLockingIT, apiClient.test.ts |
| IDOR / BOLA | Sessions list/revoke, events, export, delete, me, reauth all scoped by JWT `sub`; foreign session id = same 404 as unknown; forged cursor stays within own events | AccountDataIT (explicit user A vs user B tests) |
| Mass assignment | Request records only (never entities), `fail-on-unknown-properties: true`, zod strict objects on the bus | application.yml, AuthDtos, AccountDtos |
| CORS / CSRF | Exact extension origin(s) only, `/api/**` only, no credentials; bearer tokens, stateless, no cookies -> CSRF not applicable | SecurityConfig, WebLayerTest |
| Headers | API: CORP, Permissions-Policy, no-store on export; landing pages: strict CSP, frame DENY, no-referrer | SecurityConfig, AuthControllerTest |
| Errors | problem+json with fixed text; no stack traces; extension shows its own catalogue text, never the server's `detail` | GlobalExceptionHandler, problem.ts |
| A1 | No Kite/Gemini data, keys or tokens in any backend endpoint, table or the extension's API client | A1GuardTest |

## 5. Open Medium / Low (accepted for now, with next step)

| Id | Severity | Finding | Why not fixed now / next step |
|---|---|---|---|
| F-B2 | Medium (ASVS 2.5) | **Account pre-hijacking:** an attacker registers the victim's email with their own password; if the victim later registers and clicks the link, the account activates with the attacker's password. Limit: the victim cannot sign in and must reset, which ends the attacker's access; no victim data exists in the account before that. | Proper fix needs the pending password hash bound to the verification token (migration + flow change). Proposed for the next backend step; owner decision. |
| F-B3 | Medium (ASVS 2.2.1; API4) | **Lockout as denial of service:** knowing only an email, one bad login per lock period keeps the account locked (also blocks cancel-deletion). A reset clears it. | Trade-off between brute-force protection and availability. Options: let a correct password through from a known device/IP, or CAPTCHA after the lock. Owner decision. |
| F-B12 | Medium (API4) | The shared per-email bucket (register/resend/forgot, 3/h) can be drained by anyone to block a user's password reset. | Same trade-off as F-B3; count per email+IP or only when mail is actually sent. Next backend step. |
| F-B6 | Low | Password re-checks (reauth, change password/email, delete) have per-user limits but no lockout and no failure event. | Add REAUTH_FAILED events + lockout routing with F-B3. |
| F-B8 | Low (ASVS 3.3.1) | Revoking one session does not cut its access token (up to 15 min); reauth does not check that the `sid` family is still active. | Add a cached "family active" check to the JWT validator and reauth. |
| F-B10 | Low (unverified) | Refresh/login racing logout-all/reset might leave one fresh refresh token (bulk UPDATE without a user-row lock). | Lock the user row in those paths; needs a concurrency IT. |
| F-B11 | Low | Millisecond timing differences (extra inserts on real-account paths) vs ~50 ms+ Argon2. | Move writes after commit or add a minimum response time if measurable. |
| F-B13 | Low (ASVS 14.4) | HSTS is only written when the request is secure; behind a TLS-terminating proxy without `forward-headers-strategy` it is never sent. | Deployment requirement: `server.forward-headers-strategy: native` + `TRUSTED_PROXIES`, or HSTS at the proxy (RUNBOOK when deployment exists). |
| F-E5 | Low (dev only) | Dev builds (CRXJS) expose all extension pages to every website (`web_accessible_resources <all_urls>`). Production build has none (checked). | Use dev builds with test accounts only (LOCAL_SETUP note). |
| F-E8 | Info | Account bus messages reach every extension context (only the worker answers). | A `runtime.connect` port would be stricter; not exploitable without code execution in the extension. |
| F-E9 | Info | storage.local (refresh token) is readable by content scripts. | Accepted in AUTH_DESIGN 6; revisit before any content script is enabled (ADR-008). |
| F-B-info | Info | Second deletion request in the 30 s window and a cancel racing the job end in 500 instead of a clean problem; `refresh-token-reused` (not `invalid`) for a rotated token of an already revoked family; events cursor carries the row id (ADR-037). | Robustness clean-ups for a later step. |

## 6. Test evidence

Local runs on 2026-11-29 (integration tests run in CI - no Docker here):

- Backend `./mvnw -B verify -DskipITs`: `Tests run: 196, Failures: 0, Errors: 0, Skipped: 0`,
  BUILD SUCCESS (new: TokenVersionValidatorTest 2, LockoutServiceTest +1, ClientIpResolverTest +1;
  updated PasswordResetServiceTest, AccountServiceTest, DeletionServiceTest).
- Frontend `pnpm test`: `Tests 162 passed` in 10 files (new: securityReview.test.ts 7, account.test.tsx +1).
- New ITs (compile OK, run in CI): PasswordAndEmailChangeIT +2, AccountDataIT +2.
