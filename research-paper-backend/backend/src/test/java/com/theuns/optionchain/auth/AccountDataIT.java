package com.theuns.optionchain.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.theuns.optionchain.config.AppProperties;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.jwt.JwtKeys;
import com.theuns.optionchain.security.jwt.JwtService;
import com.theuns.optionchain.service.account.DeletionService;
import com.theuns.optionchain.support.MailpitClient;
import com.theuns.optionchain.support.MySqlTestcontainersConfig;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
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
 * Step 3.5 over real HTTP, MySQL 8.4 and SMTP (Testcontainers; needs Docker): sessions, security
 * events, deletion (GRACE_PERIOD + job), export - with explicit "user A cannot touch user B" tests.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(MySqlTestcontainersConfig.class)
@ActiveProfiles("test")
@Testcontainers
class AccountDataIT {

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
  @Autowired TransactionTemplate tx;
  @Autowired JdbcTemplate jdbc;
  @Autowired DeletionService deletions;
  @Autowired JwtKeys keys;
  @Autowired AuthProperties auth;
  @Autowired AppProperties app;
  @Autowired PasswordEncoder passwordEncoder;
  final ObjectMapper json = new ObjectMapper();

  // ---------------------------------------------------------------- helpers

  MailpitClient mailpit() {
    return new MailpitClient("http://" + MAILPIT.getHost() + ":" + MAILPIT.getMappedPort(8025));
  }

  static String uniqueEmail() {
    return "acct-" + UUID.randomUUID() + "@example.test";
  }

  ResponseEntity<String> send(HttpMethod method, String path, String body, String bearer) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.APPLICATION_JSON);
    if (bearer != null) {
      headers.setBearerAuth(bearer);
    }
    return http.exchange(path, method, new HttpEntity<>(body, headers), String.class);
  }

  ResponseEntity<String> get(String path, String bearer) {
    return send(HttpMethod.GET, path, null, bearer);
  }

  String newUser() {
    String email = uniqueEmail();
    ResponseEntity<String> r =
        send(
            HttpMethod.POST,
            "/api/v1/auth/register",
            "{\"email\":\""
                + email
                + "\",\"acceptedTermsVersion\":\"test-terms-v1\",\"acceptedPrivacyVersion\":\"test-privacy-v1\"}",
            null);
    assertThat(r.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
    tx.executeWithoutResult(
        s -> {
          User user = users.findByEmailNormalized(email).orElseThrow();
          user.verifyEmail(Instant.now());
          user.changePasswordHash(passwordEncoder.encode(PASSWORD), Instant.now());
        });
    return email;
  }

  ResponseEntity<String> login(String email, String password, String device) {
    return send(
        HttpMethod.POST,
        "/api/v1/auth/login",
        "{\"email\":\""
            + email
            + "\",\"password\":\""
            + password
            + "\",\"deviceLabel\":\""
            + device
            + "\"}",
        null);
  }

  JsonNode session(String email, String device) throws Exception {
    ResponseEntity<String> r = login(email, PASSWORD, device);
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
    return body(r);
  }

  ResponseEntity<String> refresh(String refreshToken) {
    return send(
        HttpMethod.POST,
        "/api/v1/auth/refresh",
        "{\"refreshToken\":\"" + refreshToken + "\"}",
        null);
  }

  JsonNode body(ResponseEntity<String> r) throws Exception {
    return json.readTree(r.getBody());
  }

  void assertProblem(ResponseEntity<String> r, HttpStatus status, String type) throws Exception {
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(status);
    assertThat(r.getHeaders().getContentType()).isEqualTo(MediaType.APPLICATION_PROBLEM_JSON);
    assertThat(body(r).path("type").asText()).isEqualTo(TYPE + type);
  }

  static JsonNode claims(String jwt) throws Exception {
    String payload = jwt.split("\\.")[1];
    return new ObjectMapper()
        .readTree(new String(Base64.getUrlDecoder().decode(payload), StandardCharsets.UTF_8));
  }

  Long userId(String email) {
    return users.findByEmailNormalized(email).orElseThrow().getId();
  }

  // ---------------------------------------------------------------- sessions

  @Test
  void sessionListShowsOwnSessionsWithTheCurrentFlag() throws Exception {
    String a = newUser();
    JsonNode s1 = session(a, "Chrome on Linux");
    JsonNode s2 = session(a, "Edge on Windows");
    ResponseEntity<String> r = get("/api/v1/account/sessions", s1.path("accessToken").asText());
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
    JsonNode list = body(r);
    assertThat(list).hasSize(2);
    String sid1 = claims(s1.path("accessToken").asText()).path("sid").asText();
    for (JsonNode s : list) {
      assertThat(s.path("current").asBoolean()).isEqualTo(s.path("id").asText().equals(sid1));
      assertThat(s.has("createdAt") && s.has("lastUsedAt") && s.has("expiresAt")).isTrue();
    }
    assertThat(list.findValuesAsText("deviceLabel"))
        .containsExactlyInAnyOrder("Chrome on Linux", "Edge on Windows");
    // no token material in the list
    assertThat(r.getBody())
        .doesNotContain(s1.path("refreshToken").asText(), s2.path("refreshToken").asText());
  }

  @Test
  void userACannotSeeOrRevokeUserBsSessions_IDOR() throws Exception {
    String a = newUser();
    String b = newUser();
    JsonNode sa = session(a, "A device");
    JsonNode sb = session(b, "B device");
    String bSession = claims(sb.path("accessToken").asText()).path("sid").asText();

    // A's list never contains B's session
    JsonNode aList = body(get("/api/v1/account/sessions", sa.path("accessToken").asText()));
    assertThat(aList.findValuesAsText("id")).doesNotContain(bSession);
    assertThat(aList.findValuesAsText("deviceLabel")).doesNotContain("B device");

    // A tries to revoke B's session: 404, exactly like an unknown id
    ResponseEntity<String> foreign =
        send(
            HttpMethod.DELETE,
            "/api/v1/account/sessions/" + bSession,
            null,
            sa.path("accessToken").asText());
    ResponseEntity<String> unknown =
        send(
            HttpMethod.DELETE,
            "/api/v1/account/sessions/" + UUID.randomUUID(),
            null,
            sa.path("accessToken").asText());
    assertProblem(foreign, HttpStatus.NOT_FOUND, "not-found");
    assertProblem(unknown, HttpStatus.NOT_FOUND, "not-found");
    assertThat(body(foreign).path("detail")).isEqualTo(body(unknown).path("detail"));

    // B's session still works
    assertThat(refresh(sb.path("refreshToken").asText()).getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(
            jdbc.queryForObject(
                "select count(*) from refresh_tokens where user_id = ? and revoked_at is not null",
                Integer.class,
                userId(b)))
        .isZero();
    // malformed id
    assertThat(
            send(
                    HttpMethod.DELETE,
                    "/api/v1/account/sessions/not-a-uuid",
                    null,
                    sa.path("accessToken").asText())
                .getStatusCode())
        .isEqualTo(HttpStatus.BAD_REQUEST);
    assertProblem(get("/api/v1/account/sessions", null), HttpStatus.UNAUTHORIZED, "unauthorized");
  }

  @Test
  void revokingOwnOtherSessionKillsOnlyThatSessionAndWritesAnEvent() throws Exception {
    String a = newUser();
    JsonNode current = session(a, "Current");
    JsonNode other = session(a, "Other");
    String otherSid = claims(other.path("accessToken").asText()).path("sid").asText();
    ResponseEntity<String> r =
        send(
            HttpMethod.DELETE,
            "/api/v1/account/sessions/" + otherSid,
            null,
            current.path("accessToken").asText());
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.NO_CONTENT);
    assertProblem(
        refresh(other.path("refreshToken").asText()),
        HttpStatus.UNAUTHORIZED,
        "refresh-token-invalid");
    assertThat(refresh(current.path("refreshToken").asText()).getStatusCode())
        .isEqualTo(HttpStatus.OK);
    // second revoke of the same id: already gone -> 404
    assertProblem(
        send(
            HttpMethod.DELETE,
            "/api/v1/account/sessions/" + otherSid,
            null,
            current.path("accessToken").asText()),
        HttpStatus.NOT_FOUND,
        "not-found");
    JsonNode events =
        body(get("/api/v1/account/security-events", current.path("accessToken").asText()));
    assertThat(events.path("items").get(0).path("type").asText()).isEqualTo("SESSION_REVOKED");
  }

  // ---------------------------------------------------------------- security events

  @Test
  void securityEventsArePagedNewestFirstAndOnlyTheCallersOwn() throws Exception {
    String a = newUser();
    String b = newUser();
    for (int i = 0; i < 4; i++) {
      login(a, "wrong password " + i, "x"); // LOGIN_FAILED x4 (below the lockout of 5)
    }
    String access = session(a, "A").path("accessToken").asText(); // LOGIN_SUCCESS
    session(b, "B");
    login(b, "wrong password b", "x");

    List<JsonNode> all = new ArrayList<>();
    String cursor = null;
    int pages = 0;
    do {
      String path =
          "/api/v1/account/security-events?limit=2" + (cursor == null ? "" : "&cursor=" + cursor);
      ResponseEntity<String> r = get(path, access);
      assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
      JsonNode page = body(r);
      assertThat(page.path("items").size()).isLessThanOrEqualTo(2);
      page.path("items").forEach(all::add);
      cursor = page.path("nextCursor").isNull() ? null : page.path("nextCursor").asText();
      pages++;
    } while (cursor != null && pages < 10);

    // A has exactly: REGISTERED, (email verified directly in the DB: no event), 4 x
    // LOGIN_FAILED, LOGIN_SUCCESS
    List<String> types = all.stream().map(e -> e.path("type").asText()).toList();
    assertThat(types)
        .containsExactly(
            "LOGIN_SUCCESS",
            "LOGIN_FAILED",
            "LOGIN_FAILED",
            "LOGIN_FAILED",
            "LOGIN_FAILED",
            "REGISTERED");
    assertThat(pages).isEqualTo(3);
    for (int i = 1; i < all.size(); i++) {
      assertThat(Instant.parse(all.get(i - 1).path("occurredAt").asText()))
          .isAfterOrEqualTo(Instant.parse(all.get(i).path("occurredAt").asText()));
    }
    // masked IPs only
    all.forEach(
        e ->
            assertThat(e.path("ipMasked").asText())
                .matches("(\\d+\\.\\d+\\.\\d+\\.x|[0-9a-f:]+::x|null|)"));
    // B's events count is independent of A's view
    Integer bEvents =
        jdbc.queryForObject(
            "select count(*) from security_events where user_id = ?", Integer.class, userId(b));
    assertThat(bEvents).isEqualTo(3); // REGISTERED, LOGIN_SUCCESS, LOGIN_FAILED

    assertProblem(
        get("/api/v1/account/security-events?cursor=garbage!", access),
        HttpStatus.BAD_REQUEST,
        "validation-failed");
    assertProblem(
        get("/api/v1/account/security-events?limit=0", access),
        HttpStatus.BAD_REQUEST,
        "validation-failed");
    assertProblem(
        get("/api/v1/account/security-events?limit=101", access),
        HttpStatus.BAD_REQUEST,
        "validation-failed");
  }

  // ---------------------------------------------------------------- export

  @Test
  void exportContainsAllOfTheCallersRowsNothingOfOtherUsersAndNoSecrets() throws Exception {
    String a = newUser();
    String b = newUser();
    session(b, "B device");
    String access = session(a, "A device").path("accessToken").asText();
    ResponseEntity<String> r = get("/api/v1/account/export", access);
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
    assertThat(r.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION))
        .startsWith("attachment; filename=\"account-export-");
    assertThat(r.getHeaders().getCacheControl()).contains("no-store");
    JsonNode export = body(r);
    assertThat(export.path("schemaVersion").asInt()).isEqualTo(1);
    assertThat(export.path("account").path("email").asText()).isEqualTo(a);
    assertThat(export.path("consents")).hasSize(2);
    assertThat(export.path("sessions")).hasSize(1);
    assertThat(export.path("sessions").get(0).path("deviceLabel").asText()).isEqualTo("A device");
    assertThat(export.path("securityEvents").findValuesAsText("type"))
        .contains("REGISTERED", "LOGIN_SUCCESS");
    assertThat(export.path("emailVerifications")).hasSize(1);
    assertThat(export.has("passwordResetRequests") && export.has("deletionRequests")).isTrue();

    String text = r.getBody();
    assertThat(text).doesNotContain(b, "B device", "argon2", "passwordHash", "tokenHash");
    for (Map<String, Object> row :
        jdbc.queryForList("select token_hash from refresh_tokens where user_id = ?", userId(a))) {
      assertThat(text).doesNotContain(String.valueOf(row.get("token_hash")));
    }
    for (Map<String, Object> row :
        jdbc.queryForList(
            "select token_hash from email_verification_tokens where user_id = ?", userId(a))) {
      assertThat(text).doesNotContain(String.valueOf(row.get("token_hash")));
    }
    assertThat(
            jdbc.queryForObject(
                "select count(*) from security_events where user_id = ? and type = 'DATA_EXPORTED'",
                Integer.class,
                userId(a)))
        .isEqualTo(1);
  }

  @Test
  void exportNeedsARecentPasswordSignInAndRefreshDoesNotCountAsOne() throws Exception {
    String a = newUser();
    JsonNode s = session(a, "A");
    long loginAuthTime = claims(s.path("accessToken").asText()).path("auth_time").asLong();
    // a refresh keeps auth_time = the login time (Step 3.4 gap fixed)
    Thread.sleep(1100);
    JsonNode refreshed = body(refresh(s.path("refreshToken").asText()));
    assertThat(claims(refreshed.path("accessToken").asText()).path("auth_time").asLong())
        .isEqualTo(loginAuthTime);

    // an access token whose password sign-in was 10 minutes ago (same key, same session)
    User user = users.findByEmailNormalized(a).orElseThrow();
    String sid = claims(s.path("accessToken").asText()).path("sid").asText();
    Instant tenMinAgo = Instant.now().minus(Duration.ofMinutes(10));
    String stale =
        new JwtService(keys, auth, app, Clock.systemUTC())
            .issue(user, tenMinAgo, UUID.fromString(sid))
            .value();
    assertProblem(
        get("/api/v1/account/export", stale), HttpStatus.FORBIDDEN, "recent-auth-required");

    // reauth: wrong password -> 401; right password -> new access token for the same session
    assertProblem(
        send(
            HttpMethod.POST,
            "/api/v1/auth/reauth",
            "{\"currentPassword\":\"nope nope nope\"}",
            stale),
        HttpStatus.UNAUTHORIZED,
        "invalid-credentials");
    ResponseEntity<String> re =
        send(
            HttpMethod.POST,
            "/api/v1/auth/reauth",
            "{\"currentPassword\":\"" + PASSWORD + "\"}",
            stale);
    assertThat(re.getStatusCode()).as(re.getBody()).isEqualTo(HttpStatus.OK);
    String fresh = body(re).path("accessToken").asText();
    assertThat(claims(fresh).path("sid").asText()).isEqualTo(sid);
    assertThat(get("/api/v1/account/export", fresh).getStatusCode()).isEqualTo(HttpStatus.OK);
  }

  // ---------------------------------------------------------------- deletion

  @Test
  void deleteFailurePaths() throws Exception {
    String a = newUser();
    String access = session(a, "A").path("accessToken").asText();
    assertProblem(
        send(
            HttpMethod.POST,
            "/api/v1/account/delete",
            "{\"currentPassword\":\"wrong wrong wrong\",\"confirm\":\"DELETE\"}",
            access),
        HttpStatus.UNAUTHORIZED,
        "invalid-credentials");
    assertProblem(
        send(
            HttpMethod.POST,
            "/api/v1/account/delete",
            "{\"currentPassword\":\"" + PASSWORD + "\",\"confirm\":\"yes\"}",
            access),
        HttpStatus.BAD_REQUEST,
        "validation-failed");
    assertProblem(
        send(
            HttpMethod.POST,
            "/api/v1/account/delete",
            "{\"currentPassword\":\"" + PASSWORD + "\",\"confirm\":\"DELETE\"}",
            null),
        HttpStatus.UNAUTHORIZED,
        "unauthorized");
    assertThat(get("/api/v1/me", access).getStatusCode()).isEqualTo(HttpStatus.OK); // still active
  }

  @Test
  void gracePeriodDeletionLocksTheAccountUntilCancelledAndLeavesUserBAlone() throws Exception {
    String a = newUser();
    String b = newUser();
    JsonNode sa = session(a, "A");
    JsonNode sb = session(b, "B");
    ResponseEntity<String> r =
        send(
            HttpMethod.POST,
            "/api/v1/account/delete",
            "{\"currentPassword\":\"" + PASSWORD + "\",\"confirm\":\"DELETE\"}",
            sa.path("accessToken").asText());
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.ACCEPTED);
    assertThat(body(r).path("status").asText()).isEqualTo("DELETION_SCHEDULED");
    Instant effective = Instant.parse(body(r).path("effectiveAt").asText());
    assertThat(effective)
        .isBetween(
            Instant.now().plus(Duration.ofDays(7)).minusSeconds(120),
            Instant.now().plus(Duration.ofDays(7)).plusSeconds(5));

    // A is locked out: tokens dead, login 403 deletion-pending
    assertProblem(
        get("/api/v1/me", sa.path("accessToken").asText()),
        HttpStatus.UNAUTHORIZED,
        "unauthorized");
    assertProblem(
        refresh(sa.path("refreshToken").asText()),
        HttpStatus.UNAUTHORIZED,
        "refresh-token-invalid");
    assertProblem(login(a, PASSWORD, "A"), HttpStatus.FORBIDDEN, "account-deletion-pending");
    assertProblem(login(a, "wrong password!", "A"), HttpStatus.UNAUTHORIZED, "invalid-credentials");
    assertThat(mailpit().awaitMessagesTo(a, 2, Duration.ofSeconds(15)))
        .extracting(MailpitClient.Mail::subject)
        .contains("Your account will be deleted");

    // B untouched
    assertThat(get("/api/v1/me", sb.path("accessToken").asText()).getStatusCode())
        .isEqualTo(HttpStatus.OK);
    assertThat(refresh(sb.path("refreshToken").asText()).getStatusCode()).isEqualTo(HttpStatus.OK);

    // cancel: wrong password 401; B (nothing pending) 409; A with the right password 200
    String cancel = "{\"email\":\"%s\",\"password\":\"%s\"}";
    assertProblem(
        send(
            HttpMethod.POST,
            "/api/v1/auth/cancel-deletion",
            cancel.formatted(a, "wrong password!"),
            null),
        HttpStatus.UNAUTHORIZED,
        "invalid-credentials");
    assertProblem(
        send(HttpMethod.POST, "/api/v1/auth/cancel-deletion", cancel.formatted(b, PASSWORD), null),
        HttpStatus.CONFLICT,
        "deletion-not-pending");
    ResponseEntity<String> c =
        send(HttpMethod.POST, "/api/v1/auth/cancel-deletion", cancel.formatted(a, PASSWORD), null);
    assertThat(c.getStatusCode()).as(c.getBody()).isEqualTo(HttpStatus.OK);
    assertThat(c.getBody()).isEqualTo("{\"status\":\"DELETION_CANCELLED\"}");
    assertThat(login(a, PASSWORD, "A").getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(
            jdbc.queryForObject(
                "select status from deletion_requests where user_id = ?", String.class, userId(a)))
        .isEqualTo("CANCELLED");
    // cancelling again: nothing pending
    assertProblem(
        send(HttpMethod.POST, "/api/v1/auth/cancel-deletion", cancel.formatted(a, PASSWORD), null),
        HttpStatus.CONFLICT,
        "deletion-not-pending");
  }

  @Test
  void theJobDeletesDueAccountsCompletelyKeepsAnAnonymousRecordAndNothingOfUserB()
      throws Exception {
    String a = newUser();
    String b = newUser();
    session(b, "B");
    JsonNode sa = session(a, "A");
    Long aId = userId(a);
    Long bId = userId(b);
    send(
        HttpMethod.POST,
        "/api/v1/account/delete",
        "{\"currentPassword\":\"" + PASSWORD + "\",\"confirm\":\"DELETE\"}",
        sa.path("accessToken").asText());
    while (deletions.processOneDue()) {
      // drain anything due from other tests (none expected)
    }
    assertThat(users.findByEmailNormalized(a)).isPresent(); // not due yet

    jdbc.update(
        "update deletion_requests set effective_at = '2000-01-01 00:00:00' where user_id = ?", aId);
    assertThat(deletions.processOneDue()).isTrue();
    assertThat(deletions.processOneDue()).isFalse();

    assertThat(users.findByEmailNormalized(a)).isEmpty();
    for (String table :
        List.of(
            "consents",
            "email_verification_tokens",
            "password_reset_tokens",
            "refresh_tokens",
            "security_events")) {
      assertThat(
              jdbc.queryForObject(
                  "select count(*) from " + table + " where user_id = ?", Integer.class, aId))
          .as(table)
          .isZero();
    }
    // user B keeps everything (B never asked for a password reset, so that table is skipped)
    for (String table :
        List.of("consents", "email_verification_tokens", "refresh_tokens", "security_events")) {
      assertThat(
              jdbc.queryForObject(
                  "select count(*) from " + table + " where user_id = ?", Integer.class, bId))
          .as("user B " + table)
          .isPositive();
    }
    Map<String, Object> trace =
        jdbc.queryForMap(
            "select user_id, requested_ip, status, completed_at from deletion_requests where status"
                + " = 'COMPLETED' order by id desc limit 1");
    assertThat(trace.get("user_id")).isNull();
    assertThat(trace.get("requested_ip")).isNull();
    assertThat(trace.get("completed_at")).isNotNull();
    assertThat(mailpit().awaitMessagesTo(a, 3, Duration.ofSeconds(15)))
        .extracting(MailpitClient.Mail::subject)
        .contains("Your account was deleted");
    assertProblem(login(a, PASSWORD, "A"), HttpStatus.UNAUTHORIZED, "invalid-credentials");
    assertThat(login(b, PASSWORD, "B").getStatusCode()).isEqualTo(HttpStatus.OK);
  }

  // ---------------------------------------------------------------- Step 3.9 security review

  /** F-B5: a wrong password on cancel-deletion is audited (it used to be rolled back). */
  @Test
  void securityReview_wrongPasswordOnCancelDeletionIsRecorded() throws Exception {
    String a = newUser();
    JsonNode sa = session(a, "A");
    send(
        HttpMethod.POST,
        "/api/v1/account/delete",
        "{\"currentPassword\":\"" + PASSWORD + "\",\"confirm\":\"DELETE\"}",
        sa.path("accessToken").asText());
    assertProblem(
        send(
            HttpMethod.POST,
            "/api/v1/auth/cancel-deletion",
            "{\"email\":\"" + a + "\",\"password\":\"not the password!\"}",
            null),
        HttpStatus.UNAUTHORIZED,
        "invalid-credentials");
    assertThat(
            jdbc.queryForObject(
                "select count(*) from security_events where user_id = ? and type = 'LOGIN_FAILED'",
                Integer.class,
                userId(a)))
        .isEqualTo(1);
  }

  /** F-B1: a deletion request also kills an open email-change link. */
  @Test
  void securityReview_deletionRequestKillsAnOpenEmailChangeLink() throws Exception {
    String a = newUser();
    String newInbox = uniqueEmail();
    String access = session(a, "A").path("accessToken").asText();
    send(
        HttpMethod.PATCH,
        "/api/v1/account/email",
        "{\"newEmail\":\"" + newInbox + "\",\"currentPassword\":\"" + PASSWORD + "\"}",
        access);
    List<MailpitClient.Mail> mails = mailpit().awaitMessagesTo(newInbox, 1, Duration.ofSeconds(15));
    String link = MailpitClient.tokenFrom(mails.get(0)).orElseThrow();
    send(
        HttpMethod.POST,
        "/api/v1/account/delete",
        "{\"currentPassword\":\"" + PASSWORD + "\",\"confirm\":\"DELETE\"}",
        access);
    assertProblem(
        send(
            HttpMethod.POST, "/api/v1/account/email/confirm", "{\"token\":\"" + link + "\"}", null),
        HttpStatus.BAD_REQUEST,
        "token-invalid");
  }
}
