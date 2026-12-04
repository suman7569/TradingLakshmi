-- V1 baseline (Step 2.4). Intentionally creates no tables: it proves the Flyway pipeline runs
-- and pins the conventions every later migration follows (DATA_DESIGN 1.1, 2):
--   * InnoDB, utf8mb4, collation per column as documented (email_normalized: utf8mb4_0900_bin)
--   * DATETIME(6) holding UTC only (application sets hibernate.jdbc.time_zone=UTC)
--   * explicit indexes and FK constraints; never edit a merged migration
SELECT 1;
