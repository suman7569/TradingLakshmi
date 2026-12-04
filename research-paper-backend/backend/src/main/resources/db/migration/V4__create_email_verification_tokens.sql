-- V4 (Step 3.1): email_verification_tokens - DATA_DESIGN 1.5 (VERIFY_EMAIL and CHANGE_EMAIL).
-- Only the SHA-256 hex hash of a token is stored. `purpose` ascii_bin (case-sensitive CHECK).
-- REVERSE (manual, DATA_DESIGN 2.4): DROP TABLE email_verification_tokens;
CREATE TABLE email_verification_tokens (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  purpose     VARCHAR(16)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  token_hash  CHAR(64)        CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  new_email   VARCHAR(254)    NULL,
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
