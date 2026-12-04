package com.theuns.optionchain.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.theuns.optionchain.support.MySqlTestcontainersConfig;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.ActiveProfiles;

/** AUTH_DESIGN 12 over real HTTP with deliberately low limits (own context). */
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = {
      "app.auth.rate-limits.register-per-ip.capacity=2",
      "app.auth.rate-limits.resend-per-ip.capacity=2"
    })
@Import(MySqlTestcontainersConfig.class)
@ActiveProfiles("test")
class RateLimitIT {

  @Autowired TestRestTemplate http;

  ResponseEntity<String> post(String path, String body) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.APPLICATION_JSON);
    return http.postForEntity(path, new HttpEntity<>(body, headers), String.class);
  }

  String registerBody() {
    return "{\"email\":\"rl-"
        + UUID.randomUUID()
        + "@example.test\",\"password\":\"correct horse battery staple\","
        + "\"acceptedTermsVersion\":\"test-terms-v1\",\"acceptedPrivacyVersion\":\"test-privacy-v1\"}";
  }

  @Test
  void registerAndResendAreLimitedPerIpWith429AndRetryAfter() {
    assertThat(post("/api/v1/auth/register", registerBody()).getStatusCode())
        .isEqualTo(HttpStatus.ACCEPTED);
    assertThat(post("/api/v1/auth/register", registerBody()).getStatusCode())
        .isEqualTo(HttpStatus.ACCEPTED);
    ResponseEntity<String> limited = post("/api/v1/auth/register", registerBody());
    assertThat(limited.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    assertThat(limited.getHeaders().getFirst("Retry-After")).matches("\\d+");
    assertThat(limited.getBody()).contains("/problems/rate-limited");

    String resend = "{\"email\":\"someone@example.test\"}";
    post("/api/v1/auth/resend-verification", resend);
    post("/api/v1/auth/resend-verification", resend);
    assertThat(post("/api/v1/auth/resend-verification", resend).getStatusCode())
        .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
  }
}
