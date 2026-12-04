package com.theuns.optionchain.repo;

import static org.assertj.core.api.Assertions.assertThat;

import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.support.MySqlTestcontainersConfig;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

/**
 * Repository integration tests on MySQL 8.4 (Testcontainers, CLAUDE.md B6 - never H2). Flyway
 * creates the schema; Hibernate validates the mappings; each test runs in a rolled-back
 * transaction. Needs Docker.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import(MySqlTestcontainersConfig.class)
@ActiveProfiles("test")
abstract class RepositoryITBase {

  /** Fixed, microsecond-precision instant (DATETIME(6)). */
  static final Instant NOW = Instant.parse("2026-11-29T10:00:00.123456Z");

  private static final AtomicInteger SEQ = new AtomicInteger();

  @Autowired EntityManager em;
  @Autowired JdbcTemplate jdbc;
  @Autowired UserRepository users;

  User newUser(String emailNormalized) {
    return users.saveAndFlush(
        User.register(UUID.randomUUID(), emailNormalized, emailNormalized, "$argon2id$x", NOW));
  }

  User newUser() {
    return newUser("user" + SEQ.incrementAndGet() + "@example.test");
  }

  /** A distinct 64-char lower-case hex "hash". */
  static String hash(String seed) {
    try {
      return HexFormat.of()
          .formatHex(
              java.security.MessageDigest.getInstance("SHA-256")
                  .digest(seed.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    } catch (java.security.NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  void flushAndClear() {
    em.flush();
    em.clear();
  }

  int count(String table) {
    Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Integer.class);
    return n == null ? 0 : n;
  }

  /** Index MySQL chooses for a query (EXPLAIN "key" column) - proves the lookup is index-backed. */
  String explainKey(String sql, Object... args) {
    em.flush();
    List<Map<String, Object>> plan = jdbc.queryForList("EXPLAIN " + sql, args);
    assertThat(plan).isNotEmpty();
    Object key = plan.get(0).get("key");
    return key == null ? null : key.toString();
  }

  static Instant plus(long amount, ChronoUnit unit) {
    return NOW.plus(amount, unit);
  }
}
