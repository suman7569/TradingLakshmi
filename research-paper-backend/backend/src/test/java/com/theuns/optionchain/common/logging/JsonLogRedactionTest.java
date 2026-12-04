package com.theuns.optionchain.common.logging;

import static net.logstash.logback.argument.StructuredArguments.kv;
import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.boot.logging.LoggingInitializationContext;
import org.springframework.boot.logging.LoggingSystem;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mock.env.MockEnvironment;

/**
 * Proves the REAL logback-spring.xml (non-local profile) writes JSON and redacts secrets in the
 * message, MDC, structured arguments (nested too) and exception text (CLAUDE.md B5, OPS-01).
 */
@ExtendWith(OutputCaptureExtension.class)
class JsonLogRedactionTest {

  private static final List<String> SECRETS =
      List.of(
          "hunter2pw",
          "abc.def.ghi",
          "mdc-secret-1",
          "kv-secret-2",
          "nested-secret-3",
          "exc-secret-4",
          "auth-header-5",
          "pw-6");

  private final LoggingSystem loggingSystem =
      LoggingSystem.get(JsonLogRedactionTest.class.getClassLoader());

  @AfterEach
  void tearDown() {
    MDC.clear();
    loggingSystem.cleanUp();
  }

  @Test
  void jsonLogsCarryTheRequestIdAndNeverASecret(CapturedOutput output) throws Exception {
    MockEnvironment environment = new MockEnvironment();
    environment.setActiveProfiles("prod");
    loggingSystem.beforeInitialize();
    loggingSystem.initialize(
        new LoggingInitializationContext(environment), "classpath:logback-spring.xml", null);

    Logger log = LoggerFactory.getLogger("redaction-test");
    MDC.put("requestId", "req-12345678");
    MDC.put("accessToken", "mdc-secret-1");
    log.info(
        "login password=hunter2pw Authorization: Bearer abc.def.ghi",
        kv("apiKey", "kv-secret-2"),
        kv("request", Map.of("headers", Map.of("Authorization", "auth-header-5"), "ok", "visible")),
        kv("user", Map.of("refresh_token", "nested-secret-3", "password", "pw-6")));
    log.error("call failed", new IllegalStateException("upstream rejected secret=exc-secret-4"));

    String out = output.getOut();
    for (String secret : SECRETS) {
      assertThat(out).as("log output must not contain %s", secret).doesNotContain(secret);
    }
    List<String> lines = out.lines().filter(l -> l.contains("redaction-test")).toList();
    assertThat(lines).hasSize(2);
    ObjectMapper json = new ObjectMapper();
    JsonNode info = json.readTree(lines.get(0));
    assertThat(info.get("requestId").asText()).isEqualTo("req-12345678");
    assertThat(info.get("accessToken").asText()).isEqualTo("[REDACTED]");
    assertThat(info.get("apiKey").asText()).isEqualTo("[REDACTED]");
    assertThat(info.get("message").asText())
        .isEqualTo("login password=[REDACTED] Authorization: Bearer [REDACTED]");
    assertThat(info.at("/request/ok").asText()).isEqualTo("visible");
    assertThat(info.at("/request/headers/Authorization").asText()).isEqualTo("[REDACTED]");
    assertThat(info.at("/user/refresh_token").asText()).isEqualTo("[REDACTED]");
    JsonNode error = json.readTree(lines.get(1));
    assertThat(error.get("level").asText()).isEqualTo("ERROR");
    assertThat(error.get("stack_trace").asText()).contains("secret=[REDACTED]");
  }
}
