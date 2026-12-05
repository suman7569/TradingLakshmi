package com.theuns.optionchain.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.theuns.optionchain.config.AppProperties;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.jwt.JwtKeys;
import com.theuns.optionchain.security.jwt.JwtService;
import com.theuns.optionchain.support.MailpitClient;
import com.theuns.optionchain.support.MySqlTestcontainersConfig;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.Limit;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Step 3.3 over real HTTP, MySQL 8.4 and SMTP (Testcontainers; needs Docker): login, lockout,
 * refresh rotation, reuse detection, expired access token, logout, logout-all, GET /me. Lockout is
 * lowered to 3 free attempts here; every test uses its own email (lockout state is per account).
 */
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = {"app.auth.lockout.free-attempts=3"})
@Import(MySqlTestcontainersConfig.class)
@ActiveProfiles("test")
@Testcontainers
class LoginSessionIT {

  static final String PASSWORD = "correct horse battery staple";
  static final String TYPE = "http://localhost:8080/problems/";

  @Container
  static final GenericContainer<?> MAILPIT =
      new GenericContainer<>("axllent/mailpit:v1.33.1")
          .withExposedPorts(1025, 8025)
          .waitingFor(Wait.forHttp("/readyz").forPort(8025));

  @DynamicPropertySource
  static void mail(DynamicPropertyRegistry registry) {
    registry.add("spring.mail.host", MAILPIT::getHost);
    registry.add("spring.mail.port", () -> MAILPIT.getMappedPort(1025));
  }

  @Autowired TestRestTemplate http;
  @Autowired UserRepository users;
  @Autowired SecurityEventRepository events;
  @Autowired TransactionTemplate tx;
  @Autowired JwtKeys keys;
  @Autowired AuthProperties auth;
  @Autowired AppProperties app;
  @Autowired PasswordEncoder passwordEncoder;
  final ObjectMapper json = new ObjectMapper();

  MailpitClient mailpit() {
    return new MailpitClient("http://" + MAILPIT.getHost() + ":" + MAILPIT.getMappedPort(8025));
  }

  static String uniqueEmail() {
    return "login-" + UUID.randomUUID() + "@example.test";
  }

  ResponseEntity<String> post(String path, String body, String bearer) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.APPLICATION_JSON);
    if (bearer != null) {
      headers.setBearerAuth(bearer);
    }
    return http.postForEntity(path, new HttpEntity<>(body, headers), String.class);
  }

  ResponseEntity<String> me(String bearer) {
    HttpHeaders headers = new HttpHeaders();
    headers.setBearerAuth(bearer);
    return http.exchange("/api/v1/me", HttpMethod.GET, new HttpEntity<>(headers), String.class);
  }

  /** Registers over HTTP; verified = the email is then confirmed directly in the database. */
  String newUser(boolean verified) {
    String email = uniqueEmail();
    ResponseEntity<String> r =
        post(
            "/api/v1/auth/register",
            "{\"email\":\""
                + email
                + "\",\"displayName\":\"IT\","
                + "\"acceptedTermsVersion\":\"test-terms-v1\",\"acceptedPrivacyVersion\":\"test-privacy-v1\"}",
            null);
    assertThat(r.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
    tx.executeWithoutResult(
        s -> {
          User user = users.findByEmailNormalized(email).orElseThrow();
          if (verified) user.verifyEmail(Instant.now());
          user.changePasswordHash(passwordEncoder.encode(PASSWORD), Instant.now());
        });
    return email;
  }

  ResponseEntity<String> login(String email, String password) {
    return post(
        "/api/v1/auth/login",
        "{\"email\":\"" + email + "\",\"password\":\"" + password + "\",\"deviceLabel\":\"IT\"}",
        null);
  }

  ResponseEntity<String> refresh(String refreshToken) {
    return post("/api/v1/auth/refresh", "{\"refreshToken\":\"" + refreshToken + "\"}", null);
  }

  JsonNode body(ResponseEntity<String> r) throws Exception {
    return json.readTree(r.getBody());
  }

  void assertProblem(ResponseEntity<String> r, HttpStatus status, String type) throws Exception {
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(status);
    assertThat(r.getHeaders().getContentType()).isEqualTo(MediaType.APPLICATION_PROBLEM_JSON);
    assertThat(body(r).path("type").asText()).isEqualTo(TYPE + type);
  }

  List<SecurityEventType> eventTypes(String email) {
    return tx.execute(
        s -> {
          User u = users.findByEmailNormalized(email).orElseThrow();
          return events.findFirstPage(u.getId(), Limit.of(100)).stream()
              .map(SecurityEvent::getType)
              .toList();
        });
  }

  @Test
  void loginReturnsTokensAndTheAccessTokenOpensMe() throws Exception {
    String email = newUser(true);
    ResponseEntity<String> r = login(email, PASSWORD);
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
    JsonNode b = body(r);
    assertThat(b.path("tokenType").asText()).isEqualTo("Bearer");
    assertThat(b.path("refreshToken").asText()).matches("^rt_[A-Za-z0-9_-]{43}$");
    assertThat(b.path("accessToken").asText().split("\\.")).hasSize(3);
    assertThat(r.getHeaders().getCacheControl()).contains("no-store");

    ResponseEntity<String> m = me(b.path("accessToken").asText());
    assertThat(m.getStatusCode()).as(m.getBody()).isEqualTo(HttpStatus.OK);
    assertThat(body(m).path("email").asText()).isEqualTo(email);
    assertThat(body(m).path("id").asText()).isEqualTo(b.path("user").path("id").asText());
    assertThat(eventTypes(email)).contains(SecurityEventType.LOGIN_SUCCESS);
  }

  @Test
  void wrongPasswordAndUnknownEmailGiveTheSameProblem() throws Exception {
    String email = newUser(true);
    ResponseEntity<String> wrong = login(email, "not the password at all");
    ResponseEntity<String> unknown = login(uniqueEmail(), "not the password at all");
    assertProblem(wrong, HttpStatus.UNAUTHORIZED, "invalid-credentials");
    assertProblem(unknown, HttpStatus.UNAUTHORIZED, "invalid-credentials");
    JsonNode a = body(wrong);
    JsonNode c = body(unknown);
    assertThat(a.path("title")).isEqualTo(c.path("title"));
    assertThat(a.path("detail")).isEqualTo(c.path("detail"));
    assertThat(eventTypes(email)).contains(SecurityEventType.LOGIN_FAILED);
  }

  @Test
  void unverifiedAccountWithTheRightPasswordIs403() throws Exception {
    String email = newUser(false);
    assertProblem(login(email, PASSWORD), HttpStatus.FORBIDDEN, "email-not-verified");
    assertProblem(
        login(email, "wrong password here"), HttpStatus.UNAUTHORIZED, "invalid-credentials");
  }

  @Test
  void lockedAccountRefusesEvenTheRightPasswordWritesAnEventAndMailsANotice() throws Exception {
    String email = newUser(true);
    for (int i = 0; i < 3; i++) {
      assertProblem(
          login(email, "wrong password " + i), HttpStatus.UNAUTHORIZED, "invalid-credentials");
    }
    ResponseEntity<String> locked = login(email, PASSWORD);
    assertThat(locked.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    assertThat(locked.getHeaders().getContentType()).isEqualTo(MediaType.APPLICATION_PROBLEM_JSON);
    assertThat(Long.parseLong(locked.getHeaders().getFirst("Retry-After"))).isBetween(1L, 60L);
    assertThat(eventTypes(email))
        .containsOnlyOnce(SecurityEventType.ACCOUNT_LOCKED_TEMPORARILY)
        .doesNotContain(SecurityEventType.LOGIN_SUCCESS);
    List<MailpitClient.Mail> mails = mailpit().awaitMessagesTo(email, 2, Duration.ofSeconds(15));
    assertThat(mails)
        .extracting(MailpitClient.Mail::subject)
        .contains("Several failed sign-in attempts");
  }

  @Test
  void rotationChainOfThreeThenReuseOfAnOldTokenKillsTheFamily() throws Exception {
    String email = newUser(true);
    String t0 = body(login(email, PASSWORD)).path("refreshToken").asText();
    String t1 = body(refresh(t0)).path("refreshToken").asText();
    String t2 = body(refresh(t1)).path("refreshToken").asText();
    ResponseEntity<String> r3 = refresh(t2);
    assertThat(r3.getStatusCode()).as(r3.getBody()).isEqualTo(HttpStatus.OK);
    String t3 = body(r3).path("refreshToken").asText();
    assertThat(List.of(t0, t1, t2, t3)).doesNotHaveDuplicates().allMatch(t -> t.startsWith("rt_"));
    assertThat(me(body(r3).path("accessToken").asText()).getStatusCode()).isEqualTo(HttpStatus.OK);

    // t1 was already rotated: presenting it again is reuse -> the whole family dies.
    assertProblem(refresh(t1), HttpStatus.UNAUTHORIZED, "refresh-token-reused");
    assertProblem(refresh(t3), HttpStatus.UNAUTHORIZED, "refresh-token-invalid");
    assertThat(eventTypes(email)).containsOnlyOnce(SecurityEventType.REFRESH_TOKEN_REUSE);
    List<MailpitClient.Mail> mails = mailpit().awaitMessagesTo(email, 2, Duration.ofSeconds(15));
    assertThat(mails)
        .extracting(MailpitClient.Mail::subject)
        .contains("We signed out a device for your safety");
  }

  @Test
  void expiredAccessTokenIs401ProblemJson() throws Exception {
    String email = newUser(true);
    User user = users.findByEmailNormalized(email).orElseThrow();
    // Same signing key, issued an hour ago: only exp is wrong.
    Clock past = Clock.fixed(Instant.now().minus(Duration.ofHours(1)), ZoneOffset.UTC);
    String expired = new JwtService(keys, auth, app, past).issue(user, past.instant()).value();
    ResponseEntity<String> r = me(expired);
    assertProblem(r, HttpStatus.UNAUTHORIZED, "unauthorized");
    // A fresh token from the same key works, so the 401 is about expiry only.
    String fresh =
        new JwtService(keys, auth, app, Clock.systemUTC()).issue(user, Instant.now()).value();
    assertThat(me(fresh).getStatusCode()).isEqualTo(HttpStatus.OK);
    assertProblem(me("not-a-jwt"), HttpStatus.UNAUTHORIZED, "unauthorized");
  }

  @Test
  void logoutRevokesOnlyThatSession() throws Exception {
    String email = newUser(true);
    JsonNode a = body(login(email, PASSWORD));
    JsonNode b = body(login(email, PASSWORD));
    ResponseEntity<String> out =
        post(
            "/api/v1/auth/logout",
            "{\"refreshToken\":\"" + a.path("refreshToken").asText() + "\"}",
            a.path("accessToken").asText());
    assertThat(out.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    assertProblem(
        refresh(a.path("refreshToken").asText()), HttpStatus.UNAUTHORIZED, "refresh-token-invalid");
    assertThat(refresh(b.path("refreshToken").asText()).getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(eventTypes(email)).contains(SecurityEventType.LOGOUT);
  }

  @Test
  void logoutAllKillsEverySessionAndEveryAccessToken() throws Exception {
    String email = newUser(true);
    JsonNode a = body(login(email, PASSWORD));
    JsonNode b = body(login(email, PASSWORD));
    JsonNode c = body(login(email, PASSWORD));
    assertThat(me(b.path("accessToken").asText()).getStatusCode()).isEqualTo(HttpStatus.OK);

    ResponseEntity<String> out =
        post("/api/v1/auth/logout-all", "", a.path("accessToken").asText());
    assertThat(out.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);

    for (JsonNode s : List.of(a, b, c)) {
      assertProblem(
          refresh(s.path("refreshToken").asText()),
          HttpStatus.UNAUTHORIZED,
          "refresh-token-invalid");
      assertProblem(me(s.path("accessToken").asText()), HttpStatus.UNAUTHORIZED, "unauthorized");
    }
    assertThat(eventTypes(email)).contains(SecurityEventType.LOGOUT_ALL);
    // A new login after logout-all works (new token_version).
    ResponseEntity<String> again = login(email, PASSWORD);
    assertThat(me(body(again).path("accessToken").asText()).getStatusCode())
        .isEqualTo(HttpStatus.OK);
  }
}
