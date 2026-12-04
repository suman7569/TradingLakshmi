package com.theuns.optionchain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.theuns.optionchain.support.MySqlTestcontainersConfig;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.MySQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** User schema migration and MySQL constraints on real MySQL 8.4 (needs Docker for tests). */
@Testcontainers
class UserSchemaIT {

  @Container
  static final MySQLContainer<?> MYSQL =
      new MySQLContainer<>(DockerImageName.parse(MySqlTestcontainersConfig.MYSQL_IMAGE));

  static JdbcTemplate jdbc;
  static Flyway flyway;

  @BeforeAll
  static void migrate() {
    flyway =
        Flyway.configure()
            .dataSource(MYSQL.getJdbcUrl(), MYSQL.getUsername(), MYSQL.getPassword())
            .locations("classpath:db/migration")
            .load();
    flyway.migrate();
    jdbc =
        new JdbcTemplate(
            new DriverManagerDataSource(
                MYSQL.getJdbcUrl(), MYSQL.getUsername(), MYSQL.getPassword()));
  }

  @Test
  void migrationsAreApplied() {
    assertThat(flyway.info().applied())
        .extracting(i -> i.getVersion().getVersion())
        .containsExactly("1", "2", "3", "4", "5", "6", "7", "8");
  }

  @Test
  void statusCheckIsCaseSensitive() {
    assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO users (public_id, email, email_normalized, email_verified_at,"
                        + " status, token_version, mfa_enabled, created_at, updated_at) VALUES"
                        + " (UNHEX(REPLACE(UUID(),'-','')), 'y@t.test', 'y@t.test',"
                        + " UTC_TIMESTAMP(6), 'active', 0, FALSE, UTC_TIMESTAMP(6),"
                        + " UTC_TIMESTAMP(6))"))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("ck_users_status");
  }

  @Test
  void verifiedStatusRequiresVerificationTimestamp() {
    assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO users (public_id, email, email_normalized, status, token_version,"
                        + " mfa_enabled, created_at, updated_at) VALUES"
                        + " (UNHEX(REPLACE(UUID(),'-','')), 'x@t.test', 'x@t.test', 'ACTIVE', 0,"
                        + " FALSE, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))"))
        .as("ACTIVE without email_verified_at violates ck_users_verified")
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("ck_users_verified");
  }
}
