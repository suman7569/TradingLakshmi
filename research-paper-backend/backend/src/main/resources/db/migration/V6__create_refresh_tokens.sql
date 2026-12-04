-- V6 (Step 3.1): refresh_tokens - DATA_DESIGN 1.7. Session = token family (family_id, UUIDv7).
-- Rotation uses SELECT ... FOR UPDATE on uq_rt_token_hash (explicit SQL, CLAUDE.md B2).
-- `revoke_reason` ascii_bin (case-sensitive CHECK).
-- REVERSE (manual, DATA_DESIGN 2.4): DROP TABLE refresh_tokens;
CREATE TABLE refresh_tokens (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id           BIGINT UNSIGNED NOT NULL,
  family_id         BINARY(16)      NOT NULL,
  token_hash        CHAR(64)        CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  device_label      VARCHAR(80)     NULL,
  ip                VARBINARY(16)   NULL,
  user_agent        VARCHAR(255)    NULL,
  created_at        DATETIME(6)     NOT NULL,
  last_used_at      DATETIME(6)     NULL,
  expires_at        DATETIME(6)     NOT NULL,
  family_expires_at DATETIME(6)     NOT NULL,
  rotated_at        DATETIME(6)     NULL,
  revoked_at        DATETIME(6)     NULL,
  revoke_reason     VARCHAR(24)     CHARACTER SET ascii COLLATE ascii_bin NULL,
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
