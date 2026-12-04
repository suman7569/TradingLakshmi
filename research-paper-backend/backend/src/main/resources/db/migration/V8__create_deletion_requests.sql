-- V8 (Step 3.5): deletion_requests - DATA_DESIGN 1.15 (ACC-15, D4/U-8: GRACE_PERIOD 7 days).
-- user_id becomes NULL when the user row is deleted, so an anonymous trace remains (U-8 default).
-- MySQL has no partial unique index: pending_flag is 1 only for PENDING rows (NULL otherwise), so
-- uq_dr_one_pending allows at most one PENDING request per user. mode/status ascii_bin (CHECKs
-- case-sensitive, matching the Java enums).
-- REVERSE (manual, DATA_DESIGN 2.4): DROP TABLE deletion_requests;
CREATE TABLE deletion_requests (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id      BINARY(16)      NOT NULL,
  user_id        BIGINT UNSIGNED NULL,
  mode           VARCHAR(16)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status         VARCHAR(16)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  requested_at   DATETIME(6)     NOT NULL,
  effective_at   DATETIME(6)     NOT NULL,
  cancelled_at   DATETIME(6)     NULL,
  completed_at   DATETIME(6)     NULL,
  requested_ip   VARBINARY(16)   NULL,
  pending_flag   TINYINT UNSIGNED GENERATED ALWAYS AS (CASE WHEN status = 'PENDING' THEN 1 END) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dr_public_id (public_id),
  UNIQUE KEY uq_dr_one_pending (user_id, pending_flag),
  KEY ix_dr_status_effective (status, effective_at),
  CONSTRAINT fk_dr_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT ck_dr_mode CHECK (mode IN ('IMMEDIATE','GRACE_PERIOD')),
  CONSTRAINT ck_dr_status CHECK (status IN ('PENDING','CANCELLED','COMPLETED'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
