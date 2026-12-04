-- V2 (Step 2.5): users table, exactly DATA_DESIGN 1.3. Created early because the owner's
-- Step 2.5 needs a local seed user (owner decision 2026-11-29). consents etc. follow later.
-- Step 2.7 review (before first merge): `status` uses ascii_bin so the CHECK is case-sensitive
-- ('active' is rejected, matching Java enum names exactly).
-- REVERSE (manual, DATA_DESIGN 2.4): DROP TABLE users;
CREATE TABLE users (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id          BINARY(16)      NOT NULL,
  email              VARCHAR(254)    NOT NULL,
  email_normalized   VARCHAR(254)    CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
  email_verified_at  DATETIME(6)     NULL,
  password_hash      VARCHAR(255)    CHARACTER SET ascii COLLATE ascii_bin NULL,
  display_name       VARCHAR(64)     NULL,
  status             VARCHAR(24)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  token_version      INT UNSIGNED    NOT NULL,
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
