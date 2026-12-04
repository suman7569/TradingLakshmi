package com.theuns.optionchain;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.theuns.optionchain.common.web.RequestIdFilter;
import com.theuns.optionchain.config.AppProperties;
import com.theuns.optionchain.support.MySqlTestcontainersConfig;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.actuate.health.CompositeHealth;
import org.springframework.boot.actuate.health.HealthComponent;
import org.springframework.boot.actuate.health.HealthEndpoint;
import org.springframework.boot.actuate.health.Status;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.ActiveProfiles;

/** Full application on a random port against MySQL 8.4 in Testcontainers. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(MySqlTestcontainersConfig.class)
@ActiveProfiles("test")
class ApplicationIT {

  @Autowired TestRestTemplate http;
  @Autowired AppProperties properties;
  @Autowired HealthEndpoint healthEndpoint;
  private final ObjectMapper json = new ObjectMapper();

  @Test
  void contextLoadsWithValidatedProperties() {
    assertThat(properties.cors().allowedOrigins())
        .containsExactly("chrome-extension://meifdjhfogjajeieamkoadpeigcaglpp");
  }

  @Test
  void healthIsUpAndShowsNoDetails() throws Exception {
    // Step 2.7 review: with probes enabled the root response also lists "groups", so the body is
    // parsed instead of compared as a string.
    for (String path :
        new String[] {
          "/actuator/health", "/actuator/health/liveness", "/actuator/health/readiness"
        }) {
      ResponseEntity<String> response = http.getForEntity(path, String.class);
      assertThat(response.getStatusCode()).as(path).isEqualTo(HttpStatus.OK);
      JsonNode body = json.readTree(response.getBody());
      assertThat(body.path("status").asText()).as(path).isEqualTo("UP");
      assertThat(body.has("components")).as(path + " components hidden").isFalse();
      assertThat(body.has("details")).as(path + " details hidden").isFalse();
    }
  }

  @Test
  void readinessIncludesTheDatabaseCheck() {
    HealthComponent readiness = healthEndpoint.healthForPath("readiness");
    assertThat(readiness).isInstanceOf(CompositeHealth.class);
    CompositeHealth composite = (CompositeHealth) readiness;
    assertThat(composite.getComponents()).containsKeys("db", "readinessState");
    assertThat(composite.getComponents().get("db").getStatus()).isEqualTo(Status.UP);
  }

  @Test
  void deniedRouteAnswersProblemJsonOverRealHttp() {
    ResponseEntity<String> response = http.getForEntity("/api/v1/account", String.class);
    assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    assertThat(response.getHeaders().getContentType())
        .isEqualTo(MediaType.APPLICATION_PROBLEM_JSON);
    String requestId = response.getHeaders().getFirst(RequestIdFilter.HEADER);
    assertThat(requestId).isNotBlank();
    assertThat(response.getBody())
        .contains("/problems/unauthorized")
        .contains("\"correlationId\":\"" + requestId + "\"");
  }

  @Test
  void nonPublicAuthPathNeedsAuthentication() {
    // Step 3.2: only register / verify-email / resend-verification are public (no wildcard).
    ResponseEntity<String> response = http.getForEntity("/api/v1/auth/nothing-here", String.class);
    assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    assertThat(response.getBody()).contains("/problems/unauthorized");
  }

  @Test
  void verificationLandingPageIsServedWithItsCsp() {
    ResponseEntity<String> page = http.getForEntity("/app/verify-email", String.class);
    assertThat(page.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(page.getBody()).contains("Confirm my email address");
    assertThat(page.getHeaders().getFirst("Content-Security-Policy"))
        .isEqualTo(com.theuns.optionchain.security.SecurityConfig.PAGE_CSP);
  }
}
