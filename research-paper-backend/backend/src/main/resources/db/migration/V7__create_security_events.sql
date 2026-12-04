-- V7 (Step 3.1): security_events - DATA_DESIGN 1.12. `type` validated by a Java enum (no CHECK,
-- new types need no migration). metadata: small allow-listed JSON, never secrets (ACC-14).
-- REVERSE (manual, DATA_DESIGN 2.4): DROP TABLE security_events;
CREATE TABLE security_events (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  type        VARCHAR(48)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  ip          VARBINARY(16)   NULL,
  user_agent  VARCHAR(255)    NULL,
  metadata    JSON            NULL,
  created_at  DATETIME(6)     NOT NULL,
  PRIMARY KEY (id),
  KEY ix_se_user_created (user_id, created_at, id),
  KEY ix_se_created (created_at),
  CONSTRAINT fk_se_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_se_metadata_size CHECK (metadata IS NULL OR JSON_LENGTH(metadata) <= 16)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
