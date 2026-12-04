-- V3 (Step 3.1): consents - DATA_DESIGN 1.4. Append-only (no UPDATE in the application).
-- `document` uses ascii_bin so the CHECK is case-sensitive (same rule as users.status, ADR-032).
-- REVERSE (manual, DATA_DESIGN 2.4): DROP TABLE consents;
CREATE TABLE consents (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  document     VARCHAR(16)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version      VARCHAR(32)     NOT NULL,
  accepted_at  DATETIME(6)     NOT NULL,
  ip           VARBINARY(16)   NULL,
  user_agent   VARCHAR(255)    NULL,
  PRIMARY KEY (id),
  KEY ix_consents_user_doc (user_id, document, accepted_at),
  CONSTRAINT fk_consents_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_consents_document CHECK (document IN ('TERMS','PRIVACY'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
