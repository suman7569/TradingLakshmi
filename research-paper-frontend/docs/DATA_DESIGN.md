# Data Design

Step 1.3 - 2026-11-29. Where every piece of data lives: MySQL (backend),
IndexedDB and chrome.storage (extension). Builds on AUTH_DESIGN.md (Step 1.2),
SYSTEM_DESIGN.md section 3 (data placement), ADR-001/002/003/006/014/016/019.

Tags: `[TA]` technical assumption, `[UBD]` unresolved business decision,
`[PI]` proposed improvement, `NOT VERIFIED` external fact not yet confirmed.
Every number marked "default" is a config value (A5), not a constant.

**This document supersedes the table list in AUTH_DESIGN.md section 1.** The
differences (renamed tables, `CHAR(64)` hex hashes, extra columns) are listed in
section 1.17 so nothing is changed silently.

## 0. Rule A1 in one table

| Data | Backend (MySQL) | Extension |
|---|---|---|
| Kite api_key, api_secret, access_token, request_token, Kite user id | **Never** | Vault (encrypted) / storage.session / memory |
| Gemini API key, prompts, AI answers | **Never** | Vault (encrypted) / IndexedDB |
| Instruments, quotes, ticks, OI, snapshots, prices, Greeks | **Never** | IndexedDB / memory |
| Paper-trade journal (contains prices) | **Never** (ADR-006) | IndexedDB |
| Account, consents, sessions, security events, preferences | Yes | Prefs cache, backend tokens |

**There is no MySQL table, column or JSON field for Kite keys, Kite tokens,
Gemini keys or market data. This is deliberate (A1), not an omission.** It is
enforced by the schema-review checklist (section 1.16) and an automated schema
guard test.

---

## 1. MySQL schema

### 1.1 Global conventions

| Item | Decision | Why |
|---|---|---|
| Server | MySQL 8.4 LTS, exact patch pinned in docker-compose (Step 1.5) (ADR-010) | B3 |
| Engine / charset | InnoDB; database default `utf8mb4` / `utf8mb4_0900_ai_ci` | B3. `ai_ci` = accent- and case-insensitive; fine for display text, **never** relied on for uniqueness |
| Token hashes | `CHAR(64) CHARACTER SET ascii COLLATE ascii_bin` - lower-case hex SHA-256 | Owner's spec. `ascii` = 1 byte/char (64 bytes, not 256); `ascii_bin` = exact byte compare |
| Primary keys | `BIGINT UNSIGNED AUTO_INCREMENT` internal; `public_id BINARY(16)` UUIDv7 only where an id leaves the API (ADR-016) | ADR-016 |
| Times | `DATETIME(6)`, UTC only. The application supplies every timestamp from an injected `java.time.Clock` (testable); **no `DEFAULT CURRENT_TIMESTAMP`**, because that value depends on the session time zone. JDBC: `connectionTimeZone=UTC`, `forceConnectionTimeZoneToSession=true`; Hibernate `jdbc.time_zone=UTC`; Java type `Instant` `[TA]` | B3 |
| Enumerations | `VARCHAR(n)` + `CHECK (col IN (...))` instead of MySQL `ENUM` | Changing an `ENUM` reorders/rewrites the column; a `CHECK` is changed by a readable Flyway migration. MySQL enforces `CHECK` since 8.0.16 |
| IP addresses | `VARBINARY(16)` via `InetAddress.getAddress()` (4 bytes IPv4, 16 bytes IPv6) | Compact, one column for both versions |
| User agent | `VARCHAR(255)`, truncated by the app; never parsed into a fingerprint | Owner asked for it; minimisation by truncation + retention (section 5) |
| JSON | `JSON` columns validated by the app (DTO allow-list) **and** a DB `CHECK (JSON_SCHEMA_VALID(...))` where the shape is fixed `[PI]` | Defence in depth for A1 (no unknown fields can be stored) |
| Foreign keys | Always declared; `ON UPDATE RESTRICT`; `ON DELETE` chosen per table below | B3 |
| Indexes | One per lookup path listed under each table. Every FK column is indexed (InnoDB requires it anyway) | B3, avoid full scans |
| Row format | `DYNAMIC` (default) - index prefix limit 3072 bytes; largest key here is `email_normalized` VARCHAR(254) x 4 = 1016 bytes | B3 |

The JPA side: entities map these tables; auth-critical statements (login
lookup, token lookup, rotation `SELECT ... FOR UPDATE`) are explicit SQL (B2).
`spring.jpa.hibernate.ddl-auto=validate` - Hibernate never creates tables;
Flyway does (section 2).

### 1.2 Entity overview

```mermaid
erDiagram
  users ||--o{ consents : "accepts"
  users ||--o{ email_verification_tokens : "has"
  users ||--o{ password_reset_tokens : "has"
  users ||--o{ refresh_tokens : "has sessions"
  users ||--o{ user_identities : "links"
  users ||--o| totp_secrets : "may have"
  users ||--o{ recovery_codes : "may have"
  users ||--o{ mfa_challenges : "gets"
  users ||--o{ security_events : "generates"
  users ||--o| user_preferences : "has"
  users ||--o{ alert_rules : "defines"
  users ||--o{ deletion_requests : "requests"
```

Every child table is deleted with the user (`ON DELETE CASCADE`) except
`deletion_requests`, whose `user_id` becomes `NULL` so an anonymous record of
"an account was deleted at time T" survives (section 1.15).

### 1.3 `users`

```sql
CREATE TABLE users (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id          BINARY(16)      NOT NULL,                 -- UUIDv7, the only id in the API
  email              VARCHAR(254)    NOT NULL,                 -- as typed (trimmed), for display and sending
  email_normalized   VARCHAR(254)    CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
  email_verified_at  DATETIME(6)     NULL,
  password_hash      VARCHAR(255)    CHARACTER SET ascii COLLATE ascii_bin NULL,  -- Argon2id PHC string; NULL = Google-only
  display_name       VARCHAR(64)     NULL,
  status             VARCHAR(24)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,  -- Step 2.7: case-sensitive CHECK
  token_version      INT UNSIGNED    NOT NULL,                 -- AUTH_DESIGN 5.1 'ver' claim
  mfa_enabled        BOOLEAN         NOT NULL,
  created_at         DATETIME(6)     NOT NULL,
  updated_at         DATETIME(6)     NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_public_id (public_id),
  UNIQUE KEY uq_users_email_normalized (email_normalized),
  KEY ix_users_status_created (status, created_at),
  CONSTRAINT ck_users_status CHECK (status IN ('PENDING_VERIFICATION','ACTIVE','DELETION_PENDING')),
  CONSTRAINT ck_users_verified CHECK (status = 'PENDING_VERIFICATION' OR email_verified_at IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

**Email collation decision (B3).**

| Option | Behaviour | Verdict |
|---|---|---|
| Unique index on `email` with the default `utf8mb4_0900_ai_ci` | `A@x.com`, `a@x.com` **and** `á@x.com` collide (accent-insensitive). Uniqueness depends on a collation nobody chose on purpose. | Rejected |
| `email` with `utf8mb4_0900_as_ci` | Case-insensitive, accent-sensitive. Still relies on MySQL's Unicode case rules matching Java's. | Rejected |
| **Separate `email_normalized` with `utf8mb4_0900_bin`**, value = `trim` + `toLowerCase(Locale.ROOT)` computed in Java | Uniqueness is exactly "same normalised bytes". Rule lives in one Java method with unit tests; the DB just compares bytes. `email` keeps the user's spelling. | **Chosen** |

Not normalised `[TA]`: dots and `+tags` in Gmail addresses (different strings
are different accounts), Unicode NFC of the local part (NFC applied before
lower-casing; IDN domains stored as typed). Lookups for login, register,
forgot-password and change-email always use `email_normalized`.

**Status values.** `DELETED` from AUTH_DESIGN is dropped: a deleted user has no
row (hard delete), so the state can never be observed `[TA]`.

| Lookup path | Index |
|---|---|
| Login / register / forgot / change-email by email | `uq_users_email_normalized` |
| JWT `sub` -> user | `uq_users_public_id` |
| Purge job: unverified accounts older than N days | `ix_users_status_created` |

Unverified accounts: deleted after a default of 7 days without verification
`[TA]` (section 5).

### 1.4 `consents` (ACC-17)

```sql
CREATE TABLE consents (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  document     VARCHAR(16)     NOT NULL,
  version      VARCHAR(32)     NOT NULL,
  accepted_at  DATETIME(6)     NOT NULL,
  ip           VARBINARY(16)   NULL,
  user_agent   VARCHAR(255)    NULL,
  PRIMARY KEY (id),
  KEY ix_consents_user_doc (user_id, document, accepted_at),
  CONSTRAINT fk_consents_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_consents_document CHECK (document IN ('TERMS','PRIVACY'))
) ENGINE=InnoDB;
```

Append-only: the application never issues `UPDATE` on this table (repository
has no update method; test asserts it). Lookup "latest accepted version per
document" uses `ix_consents_user_doc`. Renamed from `consent_records`.
`ON DELETE CASCADE` is the default until U-8 / D4 decide whether proof of
consent must outlive the account.

### 1.5 `email_verification_tokens` (ACC-02, ACC-09)

Holds both "verify my address" and "confirm my new address" tokens - both
prove control of an inbox.

```sql
CREATE TABLE email_verification_tokens (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  purpose     VARCHAR(16)     NOT NULL,
  token_hash  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  new_email   VARCHAR(254)    NULL,       -- only for CHANGE_EMAIL
  created_at  DATETIME(6)     NOT NULL,
  expires_at  DATETIME(6)     NOT NULL,
  used_at     DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_evt_token_hash (token_hash),
  KEY ix_evt_user_purpose (user_id, purpose, used_at),
  KEY ix_evt_expires (expires_at),
  CONSTRAINT fk_evt_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_evt_purpose CHECK (purpose IN ('VERIFY_EMAIL','CHANGE_EMAIL')),
  CONSTRAINT ck_evt_new_email CHECK ((purpose = 'CHANGE_EMAIL') = (new_email IS NOT NULL))
) ENGINE=InnoDB;
```

| Lookup path | Index |
|---|---|
| Landing page submits token -> `sha256(token)` | `uq_evt_token_hash` |
| "Only the latest token works": mark the user's older unused tokens as used | `ix_evt_user_purpose` |
| Purge expired/used rows | `ix_evt_expires` |

### 1.6 `password_reset_tokens` (ACC-06, ACC-07)

```sql
CREATE TABLE password_reset_tokens (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       BIGINT UNSIGNED NOT NULL,
  token_hash    CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at    DATETIME(6)     NOT NULL,
  expires_at    DATETIME(6)     NOT NULL,
  used_at       DATETIME(6)     NULL,
  requested_ip  VARBINARY(16)   NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_prt_token_hash (token_hash),
  KEY ix_prt_user_used (user_id, used_at),
  KEY ix_prt_expires (expires_at),
  CONSTRAINT fk_prt_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB;
```

Split from AUTH_DESIGN's single `email_tokens` table per the owner's list.
Lookups as in 1.5.

### 1.7 `refresh_tokens` (ACC-03, ACC-04, ACC-05, ACC-13)

```sql
CREATE TABLE refresh_tokens (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id        BIGINT UNSIGNED NOT NULL,
  family_id      BINARY(16)      NOT NULL,   -- UUIDv7; = the session id shown in the API
  token_hash     CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  device_label   VARCHAR(80)     NULL,
  ip             VARBINARY(16)   NULL,       -- IP at issue time
  user_agent     VARCHAR(255)    NULL,
  created_at     DATETIME(6)     NOT NULL,
  last_used_at   DATETIME(6)     NULL,
  expires_at     DATETIME(6)     NOT NULL,   -- min(family absolute end, now + idle timeout)
  family_expires_at DATETIME(6)  NOT NULL,   -- absolute lifetime of the family (copied on rotation)
  rotated_at     DATETIME(6)     NULL,
  revoked_at     DATETIME(6)     NULL,
  revoke_reason  VARCHAR(24)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_rt_token_hash (token_hash),
  KEY ix_rt_family (family_id, revoked_at),
  KEY ix_rt_user_active (user_id, revoked_at, expires_at),
  KEY ix_rt_expires (expires_at),
  CONSTRAINT fk_rt_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_rt_reason CHECK (revoke_reason IS NULL OR revoke_reason IN
    ('LOGOUT','LOGOUT_ALL','SESSION_REVOKED','REUSE','PASSWORD_CHANGED','PASSWORD_RESET',
     'MFA_DISABLED','FAMILY_LIMIT','ACCOUNT_DELETION'))
) ENGINE=InnoDB;
```

| Lookup path | Index |
|---|---|
| `/auth/refresh`: `SELECT ... WHERE token_hash = ? FOR UPDATE` | `uq_rt_token_hash` (unique lookup = one row lock, no gap lock) |
| Reuse detected / logout / revoke one session: `UPDATE ... WHERE family_id = ?` | `ix_rt_family` |
| Sessions list, logout-all, family limit per user | `ix_rt_user_active` |
| Purge job | `ix_rt_expires` |

Columns added to the owner's list: `family_expires_at` (absolute 30-day
lifetime must survive rotation), `rotated_at` and `revoke_reason` (reuse
detection and the security log need them). The owner's `ip` and `user_agent`
are new compared with AUTH_DESIGN; the API shows only `device_label` and a
masked IP (AUTH_DESIGN 13).

### 1.8 `user_identities` (ACC-10)

```sql
CREATE TABLE user_identities (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id        BIGINT UNSIGNED NOT NULL,
  provider       VARCHAR(16)     NOT NULL,
  subject        VARCHAR(255)    CHARACTER SET ascii COLLATE ascii_bin NOT NULL,  -- Google 'sub'
  email_at_link  VARCHAR(254)    NULL,
  linked_at      DATETIME(6)     NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ui_provider_subject (provider, subject),
  UNIQUE KEY uq_ui_user_provider (user_id, provider),
  CONSTRAINT fk_ui_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_ui_provider CHECK (provider IN ('GOOGLE'))
) ENGINE=InnoDB;
```

Sign-in lookup by `(provider, subject)`; "linked providers" for `/me` by
`user_id` (left-most column of `uq_ui_user_provider`, which also enforces one
Google account per user `[TA]`). `subject` uses `ascii_bin` because the
provider's id is case-sensitive opaque text. Renamed from `oauth_identities`.

### 1.9 `totp_secrets` (ACC-11)

```sql
CREATE TABLE totp_secrets (
  user_id            BIGINT UNSIGNED NOT NULL,
  key_id             VARCHAR(32)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  iv                 BINARY(12)      NOT NULL,
  secret_ciphertext  VARBINARY(64)   NOT NULL,   -- AES-256-GCM(20-byte secret) incl. 16-byte tag
  created_at         DATETIME(6)     NOT NULL,
  confirmed_at       DATETIME(6)     NULL,       -- NULL = setup started, not confirmed
  last_used_step     BIGINT          NULL,       -- replay protection
  PRIMARY KEY (user_id),
  KEY ix_totp_key_id (key_id),                   -- key rotation batch job
  CONSTRAINT fk_totp_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB;
```

One row per user (PK = FK). AAD for GCM = user `public_id` + `"totp-v1"`
(AUTH_DESIGN 9). Unconfirmed rows older than the setup TTL are purged.

### 1.10 `recovery_codes` (ACC-11)

```sql
CREATE TABLE recovery_codes (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  code_hash   CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at  DATETIME(6)     NOT NULL,
  used_at     DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_rc_user_code (user_id, code_hash),
  CONSTRAINT fk_rc_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB;
```

Verification loads the user's unused rows via `uq_rc_user_code` (left-most
`user_id`) and compares in constant time. Regenerating codes deletes all old rows.
`[PI]` Hash as HMAC-SHA-256 with a server-side key (pepper) instead of plain
SHA-256: codes carry ~50 bits, so a stolen database alone should not allow
offline guessing. Needs owner approval because AUTH_DESIGN 9 says SHA-256.

### 1.11 `mfa_challenges` (ACC-11) - not in the owner's list, required by AUTH_DESIGN 9

```sql
CREATE TABLE mfa_challenges (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  token_hash  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  device_label VARCHAR(80)    NULL,     -- carried to the refresh family created on success
  created_at  DATETIME(6)     NOT NULL,
  expires_at  DATETIME(6)     NOT NULL,
  attempts    TINYINT UNSIGNED NOT NULL,
  used_at     DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mc_token_hash (token_hash),
  KEY ix_mc_user (user_id),
  KEY ix_mc_expires (expires_at),
  CONSTRAINT fk_mc_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB;
```

### 1.12 `security_events` (ACC-14)

```sql
CREATE TABLE security_events (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  type        VARCHAR(48)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  ip          VARBINARY(16)   NULL,
  user_agent  VARCHAR(255)    NULL,
  metadata    JSON            NULL,     -- small, no secrets; e.g. {"familyId":"...","amr":["pwd","otp"]}
  created_at  DATETIME(6)     NOT NULL,
  PRIMARY KEY (id),
  KEY ix_se_user_created (user_id, created_at, id),
  KEY ix_se_created (created_at),
  CONSTRAINT fk_se_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_se_metadata_size CHECK (metadata IS NULL OR JSON_LENGTH(metadata) <= 16)
) ENGINE=InnoDB;
```

- `type` is validated by a Java enum (AUTH_DESIGN 13), not a `CHECK`, so a new
  event type does not need a migration `[TA]`.
- `metadata` keys come from a per-type allow-list in Java; the redaction test
  (ACC-14) asserts that no `password`, `token`, `secret`, `code`, `api_key`,
  `access_token` key can be written.
- Events are only written for existing users (AUTH_DESIGN 4), so `user_id` is
  `NOT NULL`. The anonymous deletion trace lives in `deletion_requests`.
- Renamed `occurred_at` -> `created_at` and `user_agent_summary` -> `user_agent`
  (owner's list).

| Lookup path | Index |
|---|---|
| `/account/security-events?cursor=` (newest first, keyset pagination on `(created_at, id)`) | `ix_se_user_created` |
| Retention purge | `ix_se_created` |

### 1.13 `user_preferences` (ADV-05, ACC-12, UI-06)

```sql
CREATE TABLE user_preferences (
  user_id     BIGINT UNSIGNED NOT NULL,
  prefs       JSON            NOT NULL,
  version     INT UNSIGNED    NOT NULL,      -- optimistic lock / last-write-wins (ADV-05)
  updated_at  DATETIME(6)     NOT NULL,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_up_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_up_prefs_size CHECK (JSON_STORAGE_SIZE(prefs) <= 16384)
) ENGINE=InnoDB;
```

Allowed `prefs` fields (allow-list; anything else -> `400`, ADV-05):
`schemaVersion`, `theme`, `chain.columns[]`, `chain.windowSize`,
`watchlist.underlyings[]` (names only, e.g. `"NIFTY"`), `ui.density`,
`ui.locale` `[TA]`. **Forbidden by schema:** any key, token, price, OI,
quote, journal or AI field. `[PI]` Add `CHECK (JSON_SCHEMA_VALID('<schema with
additionalProperties:false>', prefs))` so even a buggy service cannot store an
unknown field (MySQL 8.0.17+). Owner's `version` column added for ADV-05.

### 1.14 `alert_rules` (ADV-03 sync via ADV-05)

**Conflict to decide (U-31).** ADV-05 syncs "alert definitions *without
values* `[TA]`". A threshold such as "NIFTY spot above 24,500" is a price the
user typed; ADR-006 treated user-entered prices in the journal as market data
that must stay in the browser. Until the owner decides, the backend table holds
the **shape** of a rule only; thresholds stay in the browser.

```sql
CREATE TABLE alert_rules (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id     BINARY(16)      NOT NULL,     -- same UUID as the extension's local rule id
  user_id       BIGINT UNSIGNED NOT NULL,
  label         VARCHAR(80)     NULL,
  underlying    VARCHAR(40)     NOT NULL,     -- name only, e.g. 'NIFTY' (identifier, not data)
  metric        VARCHAR(24)     NOT NULL,
  comparator    VARCHAR(8)      NOT NULL,
  enabled       BOOLEAN         NOT NULL,
  version       INT UNSIGNED    NOT NULL,
  created_at    DATETIME(6)     NOT NULL,
  updated_at    DATETIME(6)     NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ar_public_id (public_id),
  KEY ix_ar_user (user_id, updated_at),
  CONSTRAINT fk_ar_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_ar_metric CHECK (metric IN ('SPOT_PRICE','OPTION_LTP','OI_CHANGE_PCT','PCR_OI','PCR_VOLUME')),
  CONSTRAINT ck_ar_comparator CHECK (comparator IN ('ABOVE','BELOW','CROSSES'))
) ENGINE=InnoDB;
```

No `threshold` column (U-31). Per-user limit (default 50 rules `[TA]`) enforced
in the service. Metric list is `[TA]` and follows ADV-03.

### 1.15 `deletion_requests` (ACC-15)

```sql
CREATE TABLE deletion_requests (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id      BINARY(16)      NOT NULL,
  user_id        BIGINT UNSIGNED NULL,       -- NULL after the user row is gone
  mode           VARCHAR(16)     NOT NULL,
  status         VARCHAR(16)     NOT NULL,
  requested_at   DATETIME(6)     NOT NULL,
  effective_at   DATETIME(6)     NOT NULL,   -- = requested_at in IMMEDIATE mode
  cancelled_at   DATETIME(6)     NULL,
  completed_at   DATETIME(6)     NULL,
  requested_ip   VARBINARY(16)   NULL,       -- set NULL on completion (anonymise)
  pending_flag   TINYINT UNSIGNED GENERATED ALWAYS AS (CASE WHEN status = 'PENDING' THEN 1 END) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dr_public_id (public_id),
  UNIQUE KEY uq_dr_one_pending (user_id, pending_flag),    -- at most one PENDING per user
  KEY ix_dr_status_effective (status, effective_at),       -- scheduler: due requests
  KEY ix_dr_user (user_id),
  CONSTRAINT fk_dr_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT ck_dr_mode CHECK (mode IN ('IMMEDIATE','GRACE_PERIOD')),
  CONSTRAINT ck_dr_status CHECK (status IN ('PENDING','CANCELLED','COMPLETED'))
) ENGINE=InnoDB;
```

- MySQL has no partial unique index. The stored generated column
  `pending_flag` is 1 only for PENDING rows and NULL otherwise; a unique index
  ignores rows containing NULL, so `(user_id, pending_flag)` allows many
  CANCELLED/COMPLETED rows but only one PENDING row per user. The generated
  column deliberately does **not** use `user_id`: MySQL does not allow
  `ON DELETE SET NULL` on a column that a stored generated column is based on
  (MySQL manual, generated-column restrictions - from memory, NOT VERIFIED here;
  proven by the Testcontainers migration test). Fallback if rejected: enforce in
  the service with `SELECT ... FOR UPDATE` on the user row.
- Completion (one transaction): revoke sessions -> `DELETE FROM users` (cascades
  to all other tables) -> FK sets `user_id = NULL` -> app sets
  `requested_ip = NULL`, `status = COMPLETED`, `completed_at`. What survives is
  `{public_id, mode, timestamps}` with no personal data - the anonymous audit
  row AUTH_DESIGN 10 asked for.
- Confirmation email is queued **before** the user row is deleted (address
  captured in memory only).

### 1.16 Tables that deliberately do NOT exist

| Not created | Reason |
|---|---|
| Any table/column for Kite api_key, api_secret, access_token, request_token, public_token, enctoken, Kite user id | A1 |
| Any table/column for Gemini keys, prompts, answers | A1, ADR-002 |
| Instruments, quotes, ticks, OI, snapshots, Greeks | A1 |
| **`journal_entries`** (in the owner's Step 1.3 list) | **Conflicts with ADR-006** (owner decision 2026-11-28: journal stays local only, no backend table or endpoints). Designed in IndexedDB instead (section 3.3). Reversing needs a new ADR **and** an A1 change - U-30. |
| Login-failure / lockout counters | Bucket4j in-process (ADR-018); lost on restart by design `[TA]` |
| Sessions table separate from tokens | Session = refresh-token family (AUTH_DESIGN 5.3) |

**Schema-review checklist (every Flyway migration PR; also in Step 1.6 CI):**

1. [ ] **A1: no new table, column, JSON field or comment stores Kite keys/tokens, Gemini keys or market data** (names like `api_key`, `api_secret`, `access_token`, `request_token`, `enctoken`, `kite_*`, `gemini_*`, `instrument*`, `ltp`, `oi`, `price`, `strike`, `quote`, `tick`, `journal`).
2. [ ] Automated guard: `SchemaA1GuardTest` (Testcontainers, runs after all migrations) queries `information_schema.COLUMNS` / `TABLES` for the forbidden name patterns and fails the build on a hit; allow-list exceptions need an ADR reference in the test.
3. [ ] Every time column is `DATETIME(6)` and written from the injected UTC `Clock`.
4. [ ] Every FK declared with an explicit `ON DELETE` rule; every lookup path has an index (`EXPLAIN` in the repository test for auth queries).
5. [ ] Secrets only as hashes (`CHAR(64)` hex) or AES-GCM ciphertext with `key_id`.
6. [ ] New personal-data column added to section 5 (retention) and to the export (ACC-16) or listed as excluded with a reason.
7. [ ] Migration is new (never an edit of a merged file) and passes the empty-DB and upgrade tests (section 2.4).
8. [ ] Collation stated for every column used in a unique key.

### 1.17 Differences from AUTH_DESIGN.md section 1

| AUTH_DESIGN (Step 1.2) | DATA_DESIGN (this step) | Reason |
|---|---|---|
| `email_tokens` (3 purposes) | `email_verification_tokens` (VERIFY_EMAIL, CHANGE_EMAIL) + `password_reset_tokens` | Owner's list |
| `token_hash BINARY(32)` | `CHAR(64)` ascii hex | Owner's list (`CHAR(64)`); applied to every hash column for consistency |
| `consent_records`, `oauth_identities`, `mfa_totp`, `mfa_recovery_codes` | `consents`, `user_identities`, `totp_secrets`, `recovery_codes` | Owner's names |
| ENUM columns | VARCHAR + CHECK | Easier, reviewable migrations |
| `users.status` incl. `DELETED` | No `DELETED` (row is removed) | Hard delete |
| `refresh_tokens.public_id` | `family_id` is the public session id | One id per session |
| no `ip`, `user_agent` on refresh tokens | added | Owner's list |
| `security_events.occurred_at`, `user_agent_summary` | `created_at`, `user_agent` | Owner's list |
| - | `user_preferences`, `alert_rules`, `deletion_requests` | New in owner's list |

The endpoints and flows in AUTH_DESIGN are unchanged; only storage names and types changed.

---

## 2. Flyway strategy

### 2.1 Naming and location

- Location `backend/src/main/resources/db/migration`.
- Versioned: `V{n}__{description}.sql`, `n` a plain integer incremented by 1
  (`V1__create_users.sql`, `V2__create_consents.sql`, ...). Description in
  `snake_case`, describes the change, not the ticket.
- One logical change per file; DDL and the data backfill for that change in the
  same file when small.
- Planned migrations (created in the steps that need them, not now):

| File | Tables | Roadmap step |
|---|---|---|
| `V1__baseline.sql` (created Step 2.4, owner's name; was planned as `V1__baseline_conventions.sql`) | none - conventions comment + `SELECT 1` | 2.4 (done) |
| `V2__create_users.sql` (created Step 2.5, owner decision: needed for the local seed user) | `users` (exact DDL of 1.3) | 2.5 (done) |
| **Actual (Step 3.1, one migration per table):** `V3__create_consents.sql`, `V4__create_email_verification_tokens.sql`, `V5__create_password_reset_tokens.sql`, `V6__create_refresh_tokens.sql`, `V7__create_security_events.sql`. Enum-like CHECK columns (`document`, `purpose`, `revoke_reason`) use `ascii_bin` like `users.status` (case-sensitive CHECK, ADR-032/ADR-033). MFA/Google tables not created (U-6: later). The planned rows below are superseded by these numbers. | 3.1 (done) |
| `V3__create_email_and_reset_tokens.sql` | `email_verification_tokens`, `password_reset_tokens` | 2.2 |
| `V4__create_refresh_tokens.sql` | `refresh_tokens` | 2.3 |
| `V5__create_security_events.sql` | `security_events` | 2.x / 3.x |
| `V6__create_mfa_tables.sql` | `totp_secrets`, `recovery_codes`, `mfa_challenges` | ACC-11 step |
| `V7__create_user_identities.sql` | `user_identities` | ACC-10 step |
| `V8__create_user_preferences.sql` | `user_preferences` | ADV-05 step |
| `V9__create_alert_rules.sql` | `alert_rules` (after U-31) | ADV-03 step |
| `V10__create_deletion_requests.sql` | `deletion_requests` | ACC-15 step |

Numbers are assigned when a migration is merged; if two branches pick the same
number, the later one renumbers before merge (it has not run anywhere shared yet).

### 2.2 Settings

| Setting | Value | Why |
|---|---|---|
| `spring.flyway.validate-on-migrate` | `true` | Checksum mismatch (edited file) stops startup |
| `spring.flyway.out-of-order` | `false` | Linear history |
| `spring.flyway.clean-disabled` | `true` everywhere except the Testcontainers test profile | `clean` drops everything |
| `spring.flyway.baseline-on-migrate` | `false` | No pre-existing schema to adopt |
| `spring.jpa.hibernate.ddl-auto` | `validate` | Hibernate checks, Flyway changes |
| DB user | The app user has DML rights only; migrations run as a separate migration user `[TA]` (decide with hosting, U-11) | Least privilege |

### 2.3 Repeatable scripts (`R__*.sql`)

Policy: **not used for tables or data.** Allowed only for objects that are
fully replaced on each change (`CREATE OR REPLACE VIEW`), and we have none
planned. A repeatable script must be idempotent and must not depend on data.
Reference data (e.g. consent document types) is in `CHECK` constraints or Java
enums, not in repeatable inserts.

### 2.4 Never edit merged migrations; rollback approach

- A merged `V*.sql` is frozen. A mistake is fixed by a **new** migration.
  CI check (Step 1.6): `git diff --name-status origin/backend... -- db/migration`
  must show only `A` (added) for `V*.sql`; Flyway `validate` catches the rest.
- **Flyway Community has no automatic undo** (`U*.sql` undo is a paid-edition
  feature - NOT VERIFIED for the current Flyway licence; recorded in
  EXTERNAL_FACTS). Our rollback approach does not rely on it:
  1. **Forward fix** by default: `V{n+1}` reverses or corrects `V{n}`.
  2. **Expand / contract** for breaking changes: add new column/table
     (expand) -> deploy code that writes both -> backfill -> switch reads ->
     drop old (contract) in a later release. Every step is backward-compatible
     with the previous app version, so the **app** can roll back without the DB.
  3. **Backup before every production migration** (OPS-03) and a tested
     restore is the last-resort rollback.
  4. Each migration PR states its manual reverse SQL in a comment block at the
     top (`-- REVERSE: ...`) for reviewers; it is not executed automatically.
- **Tests (Testcontainers MySQL 8.4, never H2 - B6):**

| Test | What it proves |
|---|---|
| `MigrationsApplyOnEmptyDatabaseTest` | `V1..Vn` run on an empty DB; Hibernate `validate` passes |
| `MigrationUpgradeTest` | Start at the previous release's schema version with seeded rows, migrate to latest, assert data intact |
| `ReverseScriptTest` (per risky migration) | Apply `V{n}`, run its `-- REVERSE` block, then `V{n}` again - proves the manual reverse is correct |
| `SchemaA1GuardTest` | Section 1.16 forbidden names absent |
| `CascadeDeleteTest` | Deleting a user removes every child row; `deletion_requests.user_id` becomes NULL |
| `EmailUniquenessTest` | `A@x.com` vs `a@x.com` collide; `á@x.com` vs `a@x.com` do not |

---

## 3. IndexedDB (extension)

Library `idb` (ADR-014). One database per extension profile, name
`optionchain` `[TA]`. Opened by the offscreen document and its Web Workers
(writers) and by UI pages (readers). Every value read is parsed with zod (F1,
T-STO-03); a value that fails validation is discarded and reloaded from source
(market caches) or reported to the user (journal).

### 3.1 Instruments storage - owner's layout vs recommended

Owner's spec: one object store per day, `instruments_{yyyy-mm-dd}`.

**Problem (IndexedDB rule):** object stores can only be created or deleted
inside a *version change* (`upgrade`). A new store every day means bumping the
database version every day. That (a) mixes daily data loads into the schema
version, so F4's "versioned migrations" stop meaning "schema change", and
(b) needs every open connection (offscreen document, workers, side panel) to
close before the upgrade can run - otherwise the upgrade is **blocked**. This
is like running a Flyway migration to create `instruments_2026_11_29` every
morning while the app is serving traffic.

**Recommended `[PI]` (U-32): one `instruments` store partitioned by a
`tradingDate` key part.** Same behaviour the owner asked for - one logical set
per day, atomic switch, two-day retention - without daily schema changes.

| Concern | Owner's per-day stores | Recommended single store |
|---|---|---|
| Daily load | `upgrade` to create store -> blocks while other contexts are open | Ordinary write transaction |
| Atomic replace | Swap active store name in `meta` | Write all rows for the new date, then set `meta.instruments.activeDate` (old date remains readable until then) |
| Delete old day | `deleteObjectStore` in another `upgrade` | `delete(IDBKeyRange.bound([d], [d, []]))` in a normal transaction |
| Schema version | Increments daily | Increments only on real schema change |

The rest of this section uses the recommended layout. If the owner keeps
per-day stores, the same record shape, indexes and `meta` pointer apply per
store, and the loader must handle `blocked`/`versionchange` (close and reopen).

### 3.2 Database version 1 - stores

| Store | keyPath | Indexes | Value (zod-validated) |
|---|---|---|---|
| `instruments` | `['tradingDate','exchange','tradingsymbol']` (EXTERNAL_FACTS: key on exchange + tradingsymbol, **not** instrument_token, because tokens can be reused after expiry) | `by_token` `['tradingDate','instrumentToken']` unique (tick decoding); `by_chain` `['tradingDate','name','expiry','instrumentType']` (build chain for underlying + expiry, CE/PE); `by_segment` `['tradingDate','segment']` | `{tradingDate:'YYYY-MM-DD', exchange, tradingsymbol, instrumentToken:number, exchangeToken:number, name, expiry:'YYYY-MM-DD'|null, strike:number, tickSize:number, lotSize:number, instrumentType:'EQ'|'FUT'|'CE'|'PE'|..., segment}` (columns per EXTERNAL_FACTS A). `last_price` from the dump is **not stored** (not real-time, misleading). |
| `oi_snapshots` | `['underlying','expiry','ts']` | `by_ts` `ts` (retention purge) | Compact numeric arrays, see 3.4 |
| `meta` | `key` | - | Key/value records, see 3.5 |
| `journal` (ADR-006, ADV-04) | `id` (UUIDv7 string) | `by_createdAt` `createdAt` | `{v:1, id, createdAt, updatedAt, underlying, tradingsymbol, side:'BUY'|'SELL', qty, entryPrice, exitPrice?, entryAt, exitAt?, notes}` - labelled "paper" in UI |
| `alert_log` (ADV-03) | `id` (auto-increment) | `by_firedAt` `firedAt`; `by_rule_window` `['ruleId','windowKey']` unique (no duplicate firing) | `{ruleId, firedAt, windowKey, observedValue, message}` |
| `ai_history` (AI-05) | `id` (auto-increment) | `by_createdAt` | `{conversationId, role:'user'|'model', text, createdAt}` - never contains keys |

`journal`, `alert_log` and `ai_history` are not in the owner's list; they are
needed because ADR-006 (journal), ADV-03 (alert log) and AI-05 (local history)
already put that data in the browser and IndexedDB is the only store large
enough. The owner's three stores are unchanged.

Underlying key format `[TA]`: the instruments `name` plus derivative segment,
e.g. `NFO:NIFTY`, `BFO:SENSEX` - unambiguous across NSE/BSE.

### 3.3 Migrations (F4)

```ts
// Sketch only - implemented in the storage step, not now.
openDB<OptionChainDB>('optionchain', DB_VERSION, {
  upgrade(db, oldVersion, _newVersion, tx) {
    // Falls through on purpose: a user on v0 runs every step in order, like Flyway V1..Vn.
    switch (oldVersion) {
      case 0: migrateV0toV1(db);        // create instruments, oi_snapshots, meta, journal, alert_log, ai_history
      // case 1: migrateV1toV2(db, tx);  // future
    }
  },
  blocked() { /* another context holds an old version open: tell it to close (message bus) */ },
  blocking() { db.close(); /* reopen after the other context upgrades */ },
});
```

- Each `migrateVxtoVy` is a pure function in `storage/idb/migrations/`, unit
  tested in Node with an in-memory IndexedDB implementation (test-only
  dependency chosen under W8 in the implementing step, e.g. `fake-indexeddb`).
- **Cache stores** (`instruments`, `oi_snapshots`) may be cleared and rebuilt
  in a migration instead of transformed - they can be reloaded from Kite.
- **User-data stores** (`journal`) must be transformed record by record, never
  dropped; migration test seeds old-shape journal rows and asserts they survive.
- Never decrement the version; a downgraded extension that sees a newer DB
  shows "please update" instead of opening it.

### 3.4 `oi_snapshots` record (ANA-07)

```ts
{
  v: 1,
  underlying: 'NFO:NIFTY',
  expiry: '2026-12-01',
  ts: 1764405000000,            // epoch ms UTC of the snapshot
  spot: 24512.35,
  strikes: Float64Array,        // length N, ascending
  ceOi: Float64Array, peOi: Float64Array,
  ceVol: Float64Array, peVol: Float64Array,
  ceLtp: Float64Array, peLtp: Float64Array,
  missing: Uint8Array           // bit flags per strike: 1 = CE missing, 2 = PE missing
}
```

Typed arrays are stored by IndexedDB's structured clone as compact binary (8
bytes per number) instead of an object per strike. `Float64Array` because OI
and volume in units can exceed the 32-bit integer range; float64 holds integers
exactly up to 2^53. zod checks: every array has length N, strikes ascending.

### 3.5 `meta` records

| key | value |
|---|---|
| `instruments.activeDate` | `'YYYY-MM-DD'` the chain builder reads |
| `instruments.load.<date>` | `{startedAt, completedAt \| null, exchanges: {<EX>: {rows, badRows, skipped: {reason: count}, completedAt, offMainThread}}}` - built Step 5.1; an exchange present here is DONE and skipped when a failed run resumes |
| `cleanup.lastRunAt` | epoch ms |
| `quota.lastEstimate` | `{usage, quota, at}` |

### 3.6 Quota estimate

| Item | Formula | Default-based estimate |
|---|---|---|
| Instruments per day | rows x ~250 B (record + 3 index entries) `[TA]` | Rows in scope (NSE/BSE optionable indices + Nifty 50 stock options + underlyings) **NOT VERIFIED** - order of 20k-60k rows if the loader keeps only in-scope rows (`[PI]` filter at parse time) -> about 5-15 MB/day; ~2-3x more if the whole dump is stored |
| Instruments total | x retained days (default 2) | ~10-30 MB |
| One OI snapshot | 7 arrays x N strikes x 8 B + ~300 B | N = 41 (ATM +/- 20 `[TA]`) -> ~2.6 KB |
| Snapshots per day | (market minutes / interval) x tracked chains | 375 min / 1 min x 3 chains -> ~1,125 snapshots -> ~3 MB/day |
| Snapshots total | x retention days (default 5 `[TA]`) | ~15 MB |
| Journal, alert log, AI history | small | < 5 MB |
| **Total typical** | | **~30-50 MB** |

Quota facts (all NOT VERIFIED, recorded in EXTERNAL_FACTS D): how much an
extension origin may store in IndexedDB without the `unlimitedStorage`
permission, and whether that permission lifts the IndexedDB limit. Plan:
measure with `navigator.storage.estimate()` in the instruments step; do **not**
request `unlimitedStorage` unless measurement shows we need it (F6 - minimum
permissions; it would also need a row in PERMISSIONS_JUSTIFICATION.md).

### 3.7 Retention and cleanup job

| Store | Default retention (config) | Rule |
|---|---|---|
| `instruments` | 2 trading days (`storage.instruments.keepDays`) | Keep `activeDate` and the previous loaded date (fallback for MKT-08 when today's load fails); older dates deleted |
| `oi_snapshots` | 5 days (`storage.snapshots.keepDays`) `[TA]` | Delete `ts < now - keepDays` via `by_ts` |
| `alert_log` | 30 days `[TA]` | Delete by `by_firedAt` |
| `ai_history` | 7 days `[TA]` (AI-05 "retention from config") | Delete by `by_createdAt` |
| `journal` | Until the user deletes entries | User data - never auto-pruned |
| `meta` | Load records older than instruments retention | - |

**Cleanup job** (runs in the offscreen document; *superseded in part by ADR-027: the `alarms`
permission now exists, so scheduled runs may use chrome.alarms*):
1. after each successful instruments load;
2. on offscreen-document start (covers browser restarts);
3. on quota pressure: before writing a snapshot, if the last estimate shows
   `usage / quota > storage.quota.pruneThreshold` (default 0.8) or a write fails
   with `QuotaExceededError` -> delete oldest snapshots in batches until below
   the threshold, retry once, warn the user (ANA-07, T-STO-04).
Deletes run in batches (default 500 keys per transaction) so the UI never waits
on one huge transaction. `cleanup.lastRunAt` makes it idempotent.

---

## 4. chrome.storage map

All values are zod-validated objects with a `v` field (schema version) so a
changed shape can be migrated on read.

### 4.1 `chrome.storage.session` (memory only, cleared on browser restart / extension reload; access level stays TRUSTED_CONTEXTS - T-STO-02)

| Key | Value | Written by | Cleared when |
|---|---|---|---|
| `vault.unlocked` | `{v, keyB64, unlockedAt, autoLockAt}` - 256-bit AES key derived at unlock `[TA]` | Vault unlock (KITE-02) | Lock, auto-lock, forget, restart |
| `kite.session` | `{v, accessToken, apiKey, kiteUserId, loginAt}` | Token exchange (KITE-04) | Disconnect, expiry, forget, restart |
| `instruments.status` | `{status: InstrumentsStatus, job: {id, loginAt, lastProgressAt} \| null}` - loader progress for the UI (Step 5.1) | Instruments loader (SW) | Restart (re-derived from IndexedDB meta) |
| `kite.status` | `{v, state, since, error?}` (KITE-08 state machine snapshot, rebuilt by the service worker on wake) | Status machine | Restart |
| `auth.access` | `{v, accessToken, expiresAt}` (backend JWT, ADR-019) | Login/refresh | Logout, restart |
| `ai.cooldown` | `{v, failures:[timestamps], until, level}` (rolling AI failure cooldown, AI_DESIGN 8.3) | AI client | Expiry, restart |
| `kite.loginState` | `{v, state, createdAt}` (Kite login CSRF state, KITE_INTEGRATION_DESIGN 3.3; added Step 1.4) | Login prepare | Login complete, TTL, restart |

`vault.unlocked` note: chrome.storage only stores JSON, so a `CryptoKey`
object cannot be kept there. To let a restarted service worker decrypt without
asking for the passphrase again, the derived key bytes are kept in
storage.session (memory-only). Code holding the key re-imports it as a
**non-extractable** `CryptoKey`. The trade-off against T-VLT-05 is decided in
the vault step (4.1); alternative: keep the key only in offscreen-document memory.

### 4.2 `chrome.storage.local` (on disk, not encrypted by Chrome)

| Key | Value | Encrypted? |
|---|---|---|
| `vault.meta` | `{v, kdf:{alg:'PBKDF2-SHA-256', iterations, salt}, check:{iv, ct}, createdAt}` - KDF parameters of the vault + an encrypted constant that proves the passphrase (added Step 2.3, ADR-028) | Check value AES-GCM; AAD `"vault.check:v1"` |
| `vault.kite` | `{v, kdf:{alg:'PBKDF2-SHA-256', iterations, salt}, iv, ct}` - plaintext inside = `{apiKey, apiSecret}`; `kdf` must equal `vault.meta.kdf` | **Yes** AES-GCM; AAD = `"vault.kite:v1"` |
| `vault.gemini` | same shape - plaintext `{apiKey}` (separate blob so AI can be forgotten without touching Kite) | **Yes** |
| `auth.refresh` | `{v, refreshToken, expiresAt, userPublicId}` (ADR-019) | No - residual risk in AUTH_DESIGN 6 |
| `prefs` | `{v, data:<same allow-list as 1.13>, version, updatedAt, syncedVersion}` | No (non-sensitive) |
| `alerts.rules` | `[{id, underlying, metric, comparator, threshold, enabled}]` (full rules incl. thresholds - local copy) | No |
| `onboarding` | `{v, disclaimerVersion, disclaimerAcceptedAt, completedAt}` (UI-07, LEG-01; Visitors' acceptance per ADR-003) | No |
| `ai.settings` | `{v, enabled, killSwitch, caps:{perMinute, perDay, tokensPerDay}, freeTierWarningAckAt, excludeRawPrices}` | No |
| `ai.usage` | `{v, day:'YYYY-MM-DD', requests, tokensActual, tokensEstimated, minuteWindow}` (AI-07; day uses configured Asia/Kolkata midnight) | No |
| `vault.attempts` | `{v, failures, lastFailureAt, waitUntil}` (wrong-passphrase limit, KITE_INTEGRATION_DESIGN 2.4; added Step 1.4) | No |
| `vault.settings` | `{v, idleMinutes}` - the user's auto-lock idle choice (one of the config's `idleChoicesMinutes`); removed by wipe-all (added Step 4.5, ADR-043) | No (no secret) |

The owner's blob shape `{v, salt, iv, ct}` is kept, with `iterations` and the
algorithm name added inside `kdf` (KITE-02 requires the iteration count stored
with the blob so it can be raised later). Total stays well under 1 MB; the
`storage.local` quota without `unlimitedStorage` is NOT VERIFIED (EXTERNAL_FACTS).

### 4.3 `chrome.storage.sync` - nothing

| Reason |
|---|
| Data written there is copied to the user's Google account and other devices - it leaves the browser, which A1 forbids for keys, tokens and market data. |
| Small quotas (NOT VERIFIED - EXTERNAL_FACTS) make it unsuitable for anything large. |
| Preference sync already has an explicit, consented path (ADV-05 via our backend), so a second hidden sync channel is not wanted. |

A unit test asserts no code path calls `chrome.storage.sync` (static check on
the bundle). `chrome.storage.managed` is also unused.

---

## 5. Retention and deletion rules (input for the privacy policy, LEG-02)

All periods are config defaults `[TA]`, final values per U-8 / D4 and the
privacy policy. "Purge" = nightly backend job (`@Scheduled`, batches of 1,000
rows by the `expires_at`/`created_at` index).

### 5.1 Backend (MySQL)

| Table | Personal data | Retention while account exists | On account deletion |
|---|---|---|---|
| `users` | email, display name, password hash | Life of account; **unverified accounts purged after 7 days** | Row deleted |
| `consents` | version, time, IP, user agent | Life of account (proof of consent) | Deleted by cascade `[UBD]` U-8 (may need to be kept) |
| `email_verification_tokens` | hash, new email | Purged 7 days after `expires_at` or `used_at` | Cascade |
| `password_reset_tokens` | hash, IP | Purged 7 days after `expires_at` or `used_at` | Cascade |
| `refresh_tokens` | device label, IP, user agent | Purged 30 days after `expires_at` or `revoked_at` (keeps recent sessions visible) | Cascade |
| `user_identities` | Google subject, email at link | Until unlinked | Cascade |
| `totp_secrets` | encrypted secret | Until 2FA disabled; unconfirmed purged after 1 day | Cascade |
| `recovery_codes` | hashes | Until regenerated / 2FA disabled | Cascade |
| `mfa_challenges` | hash | Purged 1 day after `expires_at` | Cascade |
| `security_events` | type, IP, user agent | **365 days** then purged `[UBD]` U-8 | Cascade `[UBD]` U-8 |
| `user_preferences` | UI preferences | Life of account; deleted when sync is turned off | Cascade |
| `alert_rules` | rule shape | Life of account; deleted when sync is turned off | Cascade |
| `deletion_requests` | IP until completion | CANCELLED rows purged after 90 days | `user_id` and IP nulled; anonymous row kept **3 years** `[UBD]` |
| Backups (OPS-03) | copy of all of the above | Rotation period (U-11) | Deleted data remains in backups until they expire - privacy policy must say so; restore procedure re-applies completed deletions |
| Backend logs (OPS-01) | IP, request id (redacted otherwise) | 30 days `[TA]` | Expire naturally |

### 5.2 Extension (user's device - we never receive it)

| Store | Retention | Removed by |
|---|---|---|
| `vault.kite`, `vault.gemini` | Until the user forgets them | KITE-07 / AI settings "forget"; uninstalling the extension |
| `vault.unlocked`, `kite.session`, `kite.status`, `auth.access` | Browser session | Lock, disconnect, logout, browser restart |
| `auth.refresh` | 7 days idle / 30 days absolute | Logout, logout-all, rejection by server |
| `prefs`, `onboarding`, `ai.settings`, `ai.usage`, `alerts.rules` | Until changed | "Clear local data" in settings; uninstall |
| IndexedDB `instruments`, `oi_snapshots`, `alert_log`, `ai_history` | Section 3.7 | Cleanup job; KITE-07 also clears market stores `[TA]`; uninstall |
| IndexedDB `journal` | Until the user deletes it | User; "Clear local data"; uninstall. Offer export first. |

On backend account deletion (ACC-15) the extension asks separately whether to
clear its local data (AUTH_DESIGN 10); account deletion alone does not touch
the vault or the journal.

**Privacy-policy statements this section supports:** what the backend stores
(5.1 only); that Kite/Gemini keys, tokens, market data and the journal stay
on the device and are never sent to us; retention periods; deletion and backup
behaviour; no telemetry.

---

## 6. Requirement -> storage map (Step 0.3, 77 requirements)

"Memory" = computed or held in RAM only, never persisted. "Config" = versioned
config file bundled with the extension or backend (A5) - read-only, not user data.

| Req | Storage location |
|---|---|
| ACC-01 Register | MySQL `users`, `consents`, `email_verification_tokens`, `security_events` |
| ACC-02 Email verification | MySQL `email_verification_tokens` (VERIFY_EMAIL), `users.email_verified_at`, `users.status` |
| ACC-03 Login | MySQL `users`, `refresh_tokens`, `mfa_challenges`, `security_events`; lockout counters in memory (Bucket4j); ext `storage.session auth.access`, `storage.local auth.refresh` |
| ACC-04 Logout | MySQL `refresh_tokens.revoked_at`; ext removes `auth.*` |
| ACC-05 Token refresh | MySQL `refresh_tokens`; ext `auth.access`, `auth.refresh` |
| ACC-06 Forgot password | MySQL `password_reset_tokens` |
| ACC-07 Reset password | MySQL `password_reset_tokens`, `users.password_hash`, `users.token_version`, `refresh_tokens` |
| ACC-08 Change password | MySQL `users.password_hash`, `users.token_version`, `refresh_tokens` |
| ACC-09 Change email | MySQL `email_verification_tokens` (CHANGE_EMAIL, `new_email`), `users.email`, `users.email_normalized` |
| ACC-10 Google sign-in | MySQL `user_identities`; nonce in memory |
| ACC-11 TOTP 2FA | MySQL `totp_secrets`, `recovery_codes`, `mfa_challenges`, `users.mfa_enabled` |
| ACC-12 Profile | MySQL `users.display_name`; `user_preferences` |
| ACC-13 Active sessions | MySQL `refresh_tokens` (family = session) |
| ACC-14 Security-event log | MySQL `security_events` |
| ACC-15 Delete account | MySQL `deletion_requests` + cascades; ext local clear (5.2) |
| ACC-16 Export | Reads all section 5.1 tables; generated on request, **not stored** |
| ACC-17 Consent records | MySQL `consents` |
| KITE-01 Setup wizard | ext `storage.local vault.kite` |
| KITE-02 Encrypted vault | ext `storage.local vault.kite`, `vault.gemini`; `storage.session vault.unlocked` |
| KITE-03 Connect / login | Memory only (`request_token` never persisted) |
| KITE-04 Token exchange | ext `storage.session kite.session` |
| KITE-05 Daily expiry | ext `storage.session kite.session`, `kite.status` |
| KITE-06 Disconnect | ext removes `kite.session`; `kite.status` |
| KITE-07 Forget credentials | ext removes `vault.*`, `vault.unlocked`, `kite.session`, IndexedDB market stores |
| KITE-08 Connection status | ext `storage.session kite.status` |
| MKT-01 Instruments loader | IndexedDB `instruments`, `meta` |
| MKT-02 Universe filter | IndexedDB `instruments` (derived) + config (index list source/date) |
| MKT-03 Spot quotes | Memory (offscreen); latest spot copied into each `oi_snapshots` record |
| MKT-04 Chain window | Memory; reads IndexedDB `instruments` (`by_chain`); window size in `prefs` |
| MKT-05 WebSocket ticks | Memory only |
| MKT-06 Re-centering | Memory; window pin in memory (`[TA]` not persisted) |
| MKT-07 Market calendar | Config (holidays, timings with source + date) |
| MKT-08 Stale detection | Memory; `meta instruments.load.*` for data age |
| ANA-01 PCR | Memory (worker) |
| ANA-02 Max pain | Memory (worker) |
| ANA-03 OI change | Memory; intraday baseline from IndexedDB `oi_snapshots` |
| ANA-04 OI build-up | Memory (worker) |
| ANA-05 Support/resistance | Memory (worker) |
| ANA-06 Market stance | Memory; wording/banned phrases in config |
| ANA-07 OI snapshots | IndexedDB `oi_snapshots` |
| UI-01 Side panel | None (stateless shell) |
| UI-02 Selectors | ext `storage.local prefs` (last selection) |
| UI-03 Chain table | ext `prefs` (columns) |
| UI-04 Analytics panel | None (renders ANA memory values) |
| UI-05 Charts | Reads IndexedDB `oi_snapshots`; no own storage |
| UI-06 Settings | ext `prefs`, `ai.settings`, `vault.*`; backend `user_preferences` when signed in |
| UI-07 Onboarding | ext `storage.local onboarding` |
| UI-08 State coverage | Reads `kite.status`; no own storage |
| UI-09 Accessibility | `prefs` (density) `[TA]`; otherwise none |
| UI-10 Theme | `prefs.theme` (local + `user_preferences`) |
| UI-11 Kite order window | None (A3 - nothing about orders stored) |
| AI-01 Own key | ext `storage.local vault.gemini`, `ai.settings.freeTierWarningAckAt` |
| AI-02 Explain chain | Memory (transient prompt/response) |
| AI-03 Explain metric | Memory |
| AI-04 What changed | Reads IndexedDB `oi_snapshots` (diff in memory) |
| AI-05 Q&A | IndexedDB `ai_history` |
| AI-06 Guardrails | Config (rules, banned phrases) |
| AI-07 Usage caps | ext `storage.local ai.usage`, `ai.settings.caps` |
| AI-08 Kill switch | ext `storage.local ai.settings.killSwitch`; remote flag none (U-12) |
| ADV-01 Greeks/IV | Memory; rate input in config |
| ADV-02 Payoff builder | Memory (`[TA]` hypothetical positions not saved; saving would use IndexedDB, never backend) |
| ADV-03 Alerts | ext `storage.local alerts.rules`, IndexedDB `alert_log`; backend `alert_rules` (shape only, U-31) |
| ADV-04 Journal | IndexedDB `journal` (ADR-006; **not** MySQL) |
| ADV-05 Preferences sync | MySQL `user_preferences` (+ `alert_rules`); ext `prefs` |
| ADV-06 Index flow | Memory; constituent weights in config |
| ADV-07 News sentiment | None designed - scope open (U-7) |
| ADV-08 Kite-page helpers | None - deferred (ADR-008) |
| OPS-01 Logging | Backend log files (hosting U-11, 30 days); extension: none persisted |
| OPS-02 Error handling | None |
| OPS-03 Backups | Encrypted MySQL backups (U-11) |
| OPS-04 CI | None (CI artefacts only) |
| OPS-05 Deployment | None |
| LEG-01 Disclaimer | ext `storage.local onboarding.disclaimerVersion` |
| LEG-02 Privacy policy | Version in backend config; acceptance in MySQL `consents`; content from section 5 |
| LEG-03 Terms | Version in config; acceptance in MySQL `consents` |
| LEG-04 Limited Use | None (document); content from sections 0 and 5 |
| LEG-05 Permissions | None; note: `unlimitedStorage` only if 3.6 measurement needs it |

77 of 77 requirements mapped (17 ACC, 8 KITE, 8 MKT, 7 ANA, 11 UI, 8 AI, 8 ADV, 5 OPS, 5 LEG).

## 7. Open points from this step

| ID | Question |
|---|---|
| U-30 | Owner's Step 1.3 lists `journal_entries` in MySQL; ADR-006 (owner, 2026-11-28) keeps the journal browser-only and A1 unchanged. Not created. Confirm ADR-006 stands (recommended) or write a new ADR + A1 change. |
| U-31 | `alert_rules` on the backend: may a user-typed threshold (a price level, or a PCR/OI-% value) be synced? Default: no threshold column (shape only). |
| U-32 | IndexedDB instruments: owner's per-day stores `instruments_{yyyy-mm-dd}` vs recommended single `instruments` store keyed by `tradingDate` (section 3.1). |
| U-33 | Recovery-code hashing: plain SHA-256 (AUTH_DESIGN) or HMAC-SHA-256 with a server key (1.10)? |
| U-8 / D4 | Retention after deletion for `consents`, `security_events`, `deletion_requests`; security-event retention period; backup rotation. |
