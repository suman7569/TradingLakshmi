# Runbook

Operational procedures. Step 3.3 - 2026-11-29. Same file on both branches.

## 1. Rules

- Secrets (`JWT_KEYS`, database and SMTP passwords) live in the secret store / environment only.
  Never commit them, paste them into chat, tickets or logs, or print them in CI.
- Every procedure below is logged in DEVELOPMENT_PROGRESS (decisions log) with date and who ran it
  (never the key material).

## 2. JWT signing keys (access tokens, AUTH_DESIGN 5.1-5.2, ADR-007, ADR-035)

Access tokens are ES256 JWTs (15 min, header `kid` + `typ: at+jwt`). Two settings:

| Setting | Env variable | Content |
|---|---|---|
| `app.auth.access-token.keys` | `JWT_KEYS` | JWK set `{"keys":[...]}`: EC P-256 keys, each with a unique `kid`. The active key includes its private part `d`; older keys may be public-only (verify-only). |
| `app.auth.access-token.active-kid` | `JWT_ACTIVE_KID` | The `kid` that signs new tokens. Must name a key in `JWT_KEYS` that has `d`. |

Startup fails (fail fast) if `JWT_KEYS` is empty outside the `local`/`test` profiles, is not a JWK
set, contains a non-P-256 key or a key without `kid`, or if `JWT_ACTIVE_KID` does not name a
private key. `local` and `test` generate a throw-away key when `JWT_KEYS` is empty
(`ephemeral-key-allowed: true`; tokens die on restart). Never enable that in production.

### 2.1 Generate a key

```bash
scripts/generate-jwt-key.sh at-20261129
```

Prints one private JWK (one line, `kty EC`, `crv P-256`, `alg ES256`, `use sig`, `kid`, `x`, `y`,
`d`) to stdout; writes nothing to disk. Needs `openssl` and `python3`. Pipe it straight into the
secret store; do not save it in a file in the repository. The public (verify-only) form is the same
JSON without `d`.

First deployment: `JWT_KEYS={"keys":[<private JWK>]}` and `JWT_ACTIVE_KID=<its kid>`.

### 2.2 Scheduled rotation (every 90 days `[TA]`)

Each step is one deployment. Logins and sessions continue throughout.

1. Generate a new key (2.1) with a new `kid`. Add it to `JWT_KEYS` (with `d`); keep
   `JWT_ACTIVE_KID` on the old key. Deploy. (With several instances, wait until all run this
   config: every instance can now verify both keys.)
2. Set `JWT_ACTIVE_KID` to the new `kid`. Deploy. New tokens are signed with the new key; tokens
   signed by the old key still validate. You may now drop `d` from the old key (verify-only).
3. Wait at least access-token TTL + clock skew (15 min + 30 s; use 20 min).
4. Remove the old key from `JWT_KEYS`. Deploy.

Check after each deploy: the startup log line
`JWT keys loaded: active kid <kid>, <n> key(s) for verification`; a login works and `GET /api/v1/me`
with the new access token returns 200.

### 2.3 Emergency: signing key leaked

1. Generate a new key; set `JWT_KEYS` to **only** the new key and `JWT_ACTIVE_KID` to it (the leaked
   key is removed, so every token it signed - genuine or forged - is rejected). Deploy.
2. Invalidate all access tokens in one statement (forces every client to refresh):

   ```sql
   UPDATE users SET token_version = token_version + 1, updated_at = UTC_TIMESTAMP(6);
   ```

   Refresh tokens are opaque (not JWTs) and stay valid, so users are not logged out; the next
   refresh issues a token with the new key and version. If refresh tokens may also be exposed,
   additionally revoke them all:
   `UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(6), revoke_reason = 'SESSION_REVOKED' WHERE revoked_at IS NULL;`
   (`revoke_reason` must be one of the values in the `ck_rt_reason` CHECK of `V6`).
3. Record the incident (time window, kid) and review logs for tokens with the leaked `kid`.

The `ver` check is cached for up to `app.auth.access-token.version-cache-ttl` (30 s), so step 2
takes effect within 30 s.

## 3. Account lockout and sessions (Step 3.3)

- Lockout state (failed-login counters) is **in memory** per instance (ADR-035): a restart clears
  it. A locked user waits (1, 5, 15, 60 min) or an operator restarts the service; there is no
  manual unlock endpoint yet.
- Refresh-token reuse revokes the whole family and mails the user ("We signed out a device for
  your safety"); look for `REFRESH_TOKEN_REUSE` rows in `security_events`.
- Force-logout one user: `UPDATE users SET token_version = token_version + 1 WHERE public_id = ...`
  plus revoking their `refresh_tokens` rows - the same effect as `POST /api/v1/auth/logout-all`.

## 4. Account deletion job (Step 3.5, ADR-037)

- Runs every `app.auth.deletion.job-delay` (5 min) when `app.auth.deletion.job-enabled=true`
  (default; off in tests). Each due `deletion_requests` row is claimed with
  `FOR UPDATE SKIP LOCKED`, so running more than one instance is safe without ShedLock.
- Log lines: `deletion job: N account(s) deleted`, `account deleted (request <public id>)`;
  failures log `deletion job failed; will retry on the next run` and the request stays PENDING.
- Pending requests: `SELECT public_id, effective_at FROM deletion_requests WHERE status = 'PENDING'`.
- Completed requests keep only mode, status and times (no user link, no IP) - U-8 default.
- Backups still contain deleted accounts until they rotate out; a restore must re-apply completed
  deletions (DATA_DESIGN 5.1) - procedure to be written with OPS-03.

## 5. Configuration updates

### 5.1 NIFTY constituents

File: `research-paper-frontend/extension/src/config/nifty50.v1.json`

- Update `version`, `lastUpdated`, and `sourceUrl`.
- Replace the `constituents` array with current official NSE/NIFTY symbols.
- Rebuild and scan the extension. Confirm no old symbol is hard-coded elsewhere
  before releasing.
- This file is currently version `1` and contains 50 configured symbols.

### 5.2 Market holidays and sessions

File: `research-paper-frontend/extension/src/config/market-calendar.v1.json`

- Update NSE/NFO `coveredYears`, `hours`, `holidays`, and `specialSessions`.
- Update `sourceUrl`/`checkedOn` source records. BSE/BFO entries remain
  incomplete unless exact official dates and timings are verified.
- Rebuild and run market-calendar unit/E2E tests.

### 5.3 Index list and analytics model id

- The current index config source is `nifty50.v1.json`; add a new index only
  after adding its validated config and instrument mapping.
- The analytics model id is `packages/analytics/config/analytics.v1.json`
  field `stance.rulesetVersion`. The current value is `stance-1.0`.
- For rule/model changes, create a new versioned ruleset id, update AI context
  schemas/tests, and run property tests. Never change a ruleset silently.

## 6. Backup and restore

Backups and automated restore tooling are not implemented in this checkout.
Do not claim a restore procedure as executed until a real production database
and encryption/key-management provider exist.

Before any restore drill:

1. Choose an isolated, disposable MySQL 8.4 database and stop application writes.
2. Export or snapshot account tables with MySQL's encrypted backup mechanism,
   store the key outside the backup location, and restrict access.
3. Restore the snapshot into the drill database.
4. Run Flyway `validate` and migration checks; start the app against the drill
   database with `test` or a non-production profile.
5. Re-apply completed deletion requests: delete or anonymize any account rows
   that are marked as hard-deleted by the backup timestamp.
6. Verify JWT, refresh-token, consent, and account-deletion invariants.
7. Record pass/fail, timestamp, backup id, restore duration, operator, and
   restore version in `DEVELOPMENT_PROGRESS.md`; never record key material.

Backups may contain deleted account data until the retention window expires.
Restoration must therefore reapply the deletion history.

## 7. Troubleshooting

| Symptom | Check |
|---|---|
| Backend refuses to start | Confirm `DB_URL`, `DB_USERNAME`, `DB_PASSWORD`, and the active profile |
| JWT startup failure | Validate `JWT_KEYS` as a P-256 JWK set and `JWT_ACTIVE_KID` as a private key |
| CORS failure | Confirm `EXTENSION_ORIGINS` exactly matches `chrome-extension://<id>` |
| Email verification failure | Check SMTP host/port and `MAIL_FROM`; inspect the local mail UI if used |
| Flyway checksum mismatch | Never edit an applied migration; add a new numbered migration |
| Extension points to wrong API | Rebuild with `OCL_API_BASE_URL=https://...` or `http://localhost:8080` |
| Market status wrong | Verify `market-calendar.v1.json`, timezone `Asia/Kolkata`, and build date |
| Analytics label unexpected | Inspect `analytics.v1.json` `stance.rulesetVersion` and band values |
| Testcontainers unavailable | Start Docker or explicitly run `-DskipITs`; do not report integration tests as passed |
