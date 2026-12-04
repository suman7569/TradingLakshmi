package com.theuns.optionchain.support;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.testcontainers.containers.MySQLContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * Real MySQL for integration tests (CLAUDE.md B6: never H2). {@code @ServiceConnection} points the
 * datasource at the container. Needs a running Docker daemon.
 */
@TestConfiguration(proxyBeanMethods = false)
public class MySqlTestcontainersConfig {

  /**
   * Same line as production (ADR-010, MySQL 8.4 LTS). 8.4.11 = newest 8.4 tag at least two weeks
   * old on 2026-11-29 (W8).
   */
  public static final String MYSQL_IMAGE = "mysql:8.4.11";

  @Bean
  @ServiceConnection
  MySQLContainer<?> mysql() {
    return new MySQLContainer<>(DockerImageName.parse(MYSQL_IMAGE))
        .withDatabaseName("optionchain")
        .withCommand("--character-set-server=utf8mb4", "--collation-server=utf8mb4_0900_ai_ci");
  }
}
