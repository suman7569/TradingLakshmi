-- V5 (Step 3.1): password_reset_tokens - DATA_DESIGN 1.6. Only SHA-256 hex hashes are stored.
-- REVERSE (manual, DATA_DESIGN 2.4): DROP TABLE password_reset_tokens;
CREATE TABLE password_reset_tokens (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       BIGINT UNSIGNED NOT NULL,
  token_hash    CHAR(64)        CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
