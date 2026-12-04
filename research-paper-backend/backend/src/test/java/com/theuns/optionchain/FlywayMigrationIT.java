package com.theuns.optionchain;

import static org.assertj.core.api.Assertions.assertThat;

import com.theuns.optionchain.support.MySqlTestcontainersConfig;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationInfo;
import org.flywaydb.core.api.MigrationState;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

/** Flyway runs every migration on an empty MySQL 8.4 at startup (DATA_DESIGN 2). */
@SpringBootTest
@Import(MySqlTestcontainersConfig.class)
@ActiveProfiles("test")
class FlywayMigrationIT {

  @Autowired Flyway flyway;
  @Autowired JdbcTemplate jdbc;

  @Test
  void allMigrationsWereAppliedOnMySql() {
    MigrationInfo[] applied = flyway.info().applied();
    assertThat(applied).hasSize(8); // V1 baseline, V2 users (2.5), V3-V7 auth (3.1), V8 (3.5)
    assertThat(applied[0].getVersion().getVersion()).isEqualTo("1");
    assertThat(applied[0].getDescription()).isEqualTo("baseline");
    assertThat(applied[0].getState()).isEqualTo(MigrationState.SUCCESS);
    assertThat(applied).allMatch(m -> m.getState() == MigrationState.SUCCESS);
    assertThat(flyway.info().pending()).isEmpty();

    List<Map<String, Object>> history =
        jdbc.queryForList(
            "SELECT version, script, success FROM flyway_schema_history ORDER BY installed_rank");
    assertThat(history).hasSize(8);
    assertThat(history.get(0)).containsEntry("script", "V1__baseline.sql");
    assertThat(history.get(1)).containsEntry("script", "V2__create_users.sql");
    assertThat(history.get(6)).containsEntry("script", "V7__create_security_events.sql");
    assertThat(history.get(7)).containsEntry("script", "V8__create_deletion_requests.sql");
    assertThat(String.valueOf(history.get(0).get("success"))).isIn("1", "true");
  }

  @Test
  void schemaMigrationsDoNotInsertDevelopmentAccounts() {
    assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM users", Integer.class)).isZero();
  }

  @Test
  void itReallyIsMySql84() {
    String version = jdbc.queryForObject("SELECT VERSION()", String.class);
    assertThat(version).startsWith("8.4.");
  }

  @Test
  void validateFindsNoDrift() {
    flyway.validate(); // throws if a migration was edited after it ran
  }
}
