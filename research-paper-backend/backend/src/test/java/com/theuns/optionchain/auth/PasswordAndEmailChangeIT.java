package com.theuns.optionchain.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.service.auth.OneTimeTokens;
import com.theuns.optionchain.support.MailpitClient;
import com.theuns.optionchain.support.MySqlTestcontainersConfig;
import java.time.Duration;
import java.time.Instant;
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
 * Step 3.4 over real HTTP, MySQL 8.4 and SMTP (Testcontainers; needs Docker): forgot/reset
 * password, change password, change email - every success and failure path incl. token replay. All
 * addresses are lower-case and unique per test (Mailpit matching, per-account lockout).
 */
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = {"app.auth.lockout.free-attempts=3"})
@Import(MySqlTestcontainersConfig.class)
@ActiveProfiles("test")
@Testcontainers
class PasswordAndEmailChangeIT {

  static final String PASSWORD = "correct horse battery staple";
  static final String NEW_PASSWORD = "a brand new long passphrase";
  static final String TYPE = "http://localhost:8080/problems/";
  static final String RESET_SUBJECT = "Reset your password";
  static final String CHANGED_SUBJECT = "Your password was changed";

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
  @Autowired JdbcTemplate jdbc;
  @Autowired OneTimeTokens tokens;
  @Autowired PasswordEncoder passwordEncoder;
  final ObjectMapper json = new ObjectMapper();

  // ---------------------------------------------------------------- helpers

  MailpitClient mailpit() {
    return new MailpitClient("http://" + MAILPIT.getHost() + ":" + MAILPIT.getMappedPort(8025));
  }

  static String uniqueEmail() {
    return "pw-" + UUID.randomUUID() + "@example.test";
  }

  ResponseEntity<String> send(HttpMethod method, String path, String body, String bearer) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.APPLICATION_JSON);
    if (bearer != null) {
      headers.setBearerAuth(bearer);
    }
    return http.exchange(path, method, new HttpEntity<>(body, headers), String.class);
  }

  ResponseEntity<String> post(String path, String body) {
    return send(HttpMethod.POST, path, body, null);
  }

  String newUser(boolean verified) {
    String email = uniqueEmail();
    ResponseEntity<String> r =
        post(
            "/api/v1/auth/register",
            "{\"email\":\""
                + email
                + "\",\"acceptedTermsVersion\":\"test-terms-v1\",\"acceptedPrivacyVersion\":\"test-privacy-v1\"}");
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
        "/api/v1/auth/login", "{\"email\":\"" + email + "\",\"password\":\"" + password + "\"}");
  }

  JsonNode session(String email, String password) throws Exception {
    ResponseEntity<String> r = login(email, password);
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
    return body(r);
  }

  ResponseEntity<String> refresh(String refreshToken) {
    return post("/api/v1/auth/refresh", "{\"refreshToken\":\"" + refreshToken + "\"}");
  }

  ResponseEntity<String> me(String bearer) {
    return send(HttpMethod.GET, "/api/v1/me", null, bearer);
  }

  ResponseEntity<String> forgot(String email) {
    return post("/api/v1/auth/forgot-password", "{\"email\":\"" + email + "\"}");
  }

  ResponseEntity<String> reset(String token, String newPassword) {
    return post(
        "/api/v1/auth/reset-password",
        "{\"token\":\"" + token + "\",\"newPassword\":\"" + newPassword + "\"}");
  }

  ResponseEntity<String> changePassword(String bearer, String current, String next) {
    return send(
        HttpMethod.PATCH,
        "/api/v1/account/password",
        "{\"currentPassword\":\"" + current + "\",\"newPassword\":\"" + next + "\"}",
        bearer);
  }

  ResponseEntity<String> changeEmail(String bearer, String newEmail, String current) {
    return send(
        HttpMethod.PATCH,
        "/api/v1/account/email",
        "{\"newEmail\":\"" + newEmail + "\",\"currentPassword\":\"" + current + "\"}",
        bearer);
  }

  ResponseEntity<String> confirmEmail(String token) {
    return post("/api/v1/account/email/confirm", "{\"token\":\"" + token + "\"}");
  }

  JsonNode body(ResponseEntity<String> r) throws Exception {
    return json.readTree(r.getBody());
  }

  void assertProblem(ResponseEntity<String> r, HttpStatus status, String type) throws Exception {
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(status);
    assertThat(r.getHeaders().getContentType()).isEqualTo(MediaType.APPLICATION_PROBLEM_JSON);
    assertThat(body(r).path("type").asText()).isEqualTo(TYPE + type);
  }

  List<MailpitClient.Mail> mails(String to, String subject, int count) {
    List<MailpitClient.Mail> all = mailpit().awaitMessagesTo(to, count, Duration.ofSeconds(15));
    return all.stream().filter(m -> m.subject().equals(subject)).toList();
  }

  /** Newest token in a mail with this subject (Mailpit lists newest first). */
  String tokenFromMail(String to, String subject, int expectedMailsTo) {
    List<MailpitClient.Mail> found =
        mailpit().awaitMessagesTo(to, expectedMailsTo, Duration.ofSeconds(15)).stream()
            .filter(m -> m.subject().equals(subject))
            .toList();
    assertThat(found).as("mail '" + subject + "' to " + to).isNotEmpty();
    return MailpitClient.tokenFrom(found.get(0)).orElseThrow();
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

  // ---------------------------------------------------------------- forgot / reset

  @Test
  void forgotAnswersTheSameForUnknownAndKnownEmailAndMailsOnlyTheRealAccount() throws Exception {
    String email = newUser(true);
    String unknown = uniqueEmail();
    ResponseEntity<String> a = forgot(email);
    ResponseEntity<String> b = forgot(unknown);
    assertThat(a.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
    assertThat(b.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
    assertThat(a.getBody()).isEqualTo(b.getBody()).isEqualTo("{\"status\":\"CHECK_EMAIL\"}");

    // verification mail (register) + reset mail
    List<MailpitClient.Mail> resetMails = mails(email, RESET_SUBJECT, 2);
    assertThat(resetMails).hasSize(1);
    assertThat(resetMails.get(0).text()).contains("/app/reset-password#token=");
    assertThat(mailpit().awaitMessagesTo(unknown, 1, Duration.ofSeconds(2))).isEmpty();
    assertThat(eventTypes(email)).contains(SecurityEventType.PASSWORD_RESET_REQUESTED);
  }

  @Test
  void resetChangesThePasswordKillsEverySessionAndTheTokenCannotBeReplayed() throws Exception {
    String email = newUser(true);
    JsonNode s1 = session(email, PASSWORD);
    JsonNode s2 = session(email, PASSWORD);
    forgot(email);
    String token = tokenFromMail(email, RESET_SUBJECT, 2);
    // token is stored only as a hash
    Integer raw =
        jdbc.queryForObject(
            "select count(*) from password_reset_tokens where token_hash = ?",
            Integer.class,
            token);
    assertThat(raw).isZero();

    ResponseEntity<String> r = reset(token, NEW_PASSWORD);
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.NO_CONTENT);

    for (JsonNode s : List.of(s1, s2)) {
      assertProblem(
          refresh(s.path("refreshToken").asText()),
          HttpStatus.UNAUTHORIZED,
          "refresh-token-invalid");
      assertProblem(me(s.path("accessToken").asText()), HttpStatus.UNAUTHORIZED, "unauthorized");
    }
    assertProblem(login(email, PASSWORD), HttpStatus.UNAUTHORIZED, "invalid-credentials");
    assertThat(login(email, NEW_PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(eventTypes(email)).contains(SecurityEventType.PASSWORD_RESET);
    assertThat(mails(email, CHANGED_SUBJECT, 3)).hasSize(1);

    // replay
    assertProblem(
        reset(token, "yet another long passphrase"), HttpStatus.BAD_REQUEST, "token-invalid");
    assertThat(login(email, NEW_PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
  }

  @Test
  void aNewerRequestSupersedesTheOlderLink() throws Exception {
    String email = newUser(true);
    forgot(email);
    String first = tokenFromMail(email, RESET_SUBJECT, 2);
    forgot(email);
    List<MailpitClient.Mail> resetMails = mails(email, RESET_SUBJECT, 3);
    assertThat(resetMails).hasSize(2);
    String second = MailpitClient.tokenFrom(resetMails.get(0)).orElseThrow();
    assertThat(second).isNotEqualTo(first);
    assertProblem(reset(first, NEW_PASSWORD), HttpStatus.BAD_REQUEST, "token-invalid");
    assertThat(reset(second, NEW_PASSWORD).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
  }

  @Test
  void weakPasswordIsRejectedAndTheLinkStillWorksAfterwards() throws Exception {
    String email = newUser(true);
    forgot(email);
    String token = tokenFromMail(email, RESET_SUBJECT, 2);
    ResponseEntity<String> weak = reset(token, "short");
    assertProblem(weak, HttpStatus.BAD_REQUEST, "validation-failed");
    assertThat(body(weak).path("errors").get(0).path("code").asText())
        .isEqualTo("PASSWORD_TOO_SHORT");
    assertThat(reset(token, NEW_PASSWORD).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
  }

  @Test
  void expiredUnknownAndMalformedTokensGiveOneTokenInvalid() throws Exception {
    String email = newUser(true);
    forgot(email);
    String token = tokenFromMail(email, RESET_SUBJECT, 2);
    jdbc.update(
        "update password_reset_tokens set expires_at = '2000-01-01 00:00:00' where token_hash = ?",
        tokens.hash(token));
    ResponseEntity<String> expired = reset(token, NEW_PASSWORD);
    ResponseEntity<String> unknown = reset(tokens.newToken(), NEW_PASSWORD);
    ResponseEntity<String> malformed = reset("not-a-token", NEW_PASSWORD);
    for (ResponseEntity<String> r : List.of(expired, unknown, malformed)) {
      assertProblem(r, HttpStatus.BAD_REQUEST, "token-invalid");
      assertThat(body(r).path("detail")).isEqualTo(body(expired).path("detail"));
    }
    assertThat(login(email, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
  }

  @Test
  void resetClearsALockoutAndVerifiesAnUnverifiedAccount() throws Exception {
    String email = newUser(false);
    for (int i = 0; i < 3; i++) {
      login(email, "wrong password " + i);
    }
    assertThat(login(email, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    forgot(email);
    // verification (register) + locked notice + reset
    String token = tokenFromMail(email, RESET_SUBJECT, 3);
    assertThat(reset(token, NEW_PASSWORD).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    ResponseEntity<String> r = login(email, NEW_PASSWORD);
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
    assertThat(body(r).path("user").path("emailVerified").asBoolean()).isTrue();
  }

  // ---------------------------------------------------------------- change password

  @Test
  void changePasswordFailurePaths() throws Exception {
    String email = newUser(true);
    String access = session(email, PASSWORD).path("accessToken").asText();
    assertProblem(
        changePassword(access, "not my password", NEW_PASSWORD),
        HttpStatus.UNAUTHORIZED,
        "invalid-credentials");
    ResponseEntity<String> weak = changePassword(access, PASSWORD, "short");
    assertProblem(weak, HttpStatus.BAD_REQUEST, "validation-failed");
    assertProblem(
        changePassword(null, PASSWORD, NEW_PASSWORD), HttpStatus.UNAUTHORIZED, "unauthorized");
    // nothing changed
    assertThat(login(email, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(me(access).getStatusCode()).isEqualTo(HttpStatus.OK);
  }

  @Test
  void changePasswordKeepsTheCurrentSessionAndRevokesTheOthers() throws Exception {
    String email = newUser(true);
    JsonNode current = session(email, PASSWORD);
    JsonNode other = session(email, PASSWORD);
    ResponseEntity<String> r =
        changePassword(current.path("accessToken").asText(), PASSWORD, NEW_PASSWORD);
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.NO_CONTENT);

    // access tokens carry the old ver -> refresh needed; the current family survives
    assertProblem(
        me(current.path("accessToken").asText()), HttpStatus.UNAUTHORIZED, "unauthorized");
    ResponseEntity<String> refreshed = refresh(current.path("refreshToken").asText());
    assertThat(refreshed.getStatusCode()).as(refreshed.getBody()).isEqualTo(HttpStatus.OK);
    assertThat(me(body(refreshed).path("accessToken").asText()).getStatusCode())
        .isEqualTo(HttpStatus.OK);
    assertProblem(
        refresh(other.path("refreshToken").asText()),
        HttpStatus.UNAUTHORIZED,
        "refresh-token-invalid");

    assertProblem(login(email, PASSWORD), HttpStatus.UNAUTHORIZED, "invalid-credentials");
    assertThat(login(email, NEW_PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(eventTypes(email)).contains(SecurityEventType.PASSWORD_CHANGED);
    assertThat(mails(email, CHANGED_SUBJECT, 2)).hasSize(1);
  }

  // ---------------------------------------------------------------- change email

  @Test
  void changeEmailFailurePaths() throws Exception {
    String email = newUser(true);
    String access = session(email, PASSWORD).path("accessToken").asText();
    assertProblem(
        changeEmail(access, uniqueEmail(), "not my password"),
        HttpStatus.UNAUTHORIZED,
        "invalid-credentials");
    assertProblem(
        changeEmail(access, email.toUpperCase(), PASSWORD),
        HttpStatus.BAD_REQUEST,
        "validation-failed");
    assertProblem(
        changeEmail(access, "not-an-email", PASSWORD), HttpStatus.BAD_REQUEST, "validation-failed");
    assertProblem(
        changeEmail(null, uniqueEmail(), PASSWORD), HttpStatus.UNAUTHORIZED, "unauthorized");
  }

  @Test
  void changeEmailVerifiesTheNewAddressFirstNotifiesTheOldOneAndCannotBeReplayed()
      throws Exception {
    String oldEmail = newUser(true);
    String newEmail = uniqueEmail();
    String access = session(oldEmail, PASSWORD).path("accessToken").asText();

    ResponseEntity<String> r = changeEmail(access, newEmail, PASSWORD);
    assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.ACCEPTED);
    assertThat(r.getBody()).isEqualTo("{\"status\":\"CHECK_EMAIL\"}");
    String token = tokenFromMail(newEmail, "Confirm your new email address", 1);
    assertThat(mails(oldEmail, "An email address change was requested", 2)).hasSize(1);

    // nothing changes before the confirm
    assertThat(body(me(access)).path("email").asText()).isEqualTo(oldEmail);
    assertThat(login(oldEmail, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);

    ResponseEntity<String> c = confirmEmail(token);
    assertThat(c.getStatusCode()).as(c.getBody()).isEqualTo(HttpStatus.OK);
    assertThat(c.getBody()).isEqualTo("{\"status\":\"EMAIL_CHANGED\"}");
    assertThat(body(me(access)).path("email").asText()).isEqualTo(newEmail);
    assertProblem(login(oldEmail, PASSWORD), HttpStatus.UNAUTHORIZED, "invalid-credentials");
    assertThat(login(newEmail, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(mails(oldEmail, "Your account email address was changed", 3)).hasSize(1);
    assertThat(eventTypes(newEmail))
        .contains(SecurityEventType.EMAIL_CHANGE_REQUESTED, SecurityEventType.EMAIL_CHANGED);

    // replay
    assertProblem(confirmEmail(token), HttpStatus.BAD_REQUEST, "token-invalid");
  }

  @Test
  void takenNewAddressLooksLikeSuccessToTheCallerAndOnlyItsOwnerIsTold() throws Exception {
    String email = newUser(true);
    String taken = newUser(true);
    String access = session(email, PASSWORD).path("accessToken").asText();

    ResponseEntity<String> r = changeEmail(access, taken, PASSWORD);
    assertThat(r.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
    assertThat(r.getBody()).isEqualTo("{\"status\":\"CHECK_EMAIL\"}"); // same as the free case

    // owner of the taken address: verification (register) + notice, never a confirm link
    List<MailpitClient.Mail> toTaken = mailpit().awaitMessagesTo(taken, 2, Duration.ofSeconds(15));
    assertThat(toTaken)
        .extracting(MailpitClient.Mail::subject)
        .contains("Someone tried to use your email address")
        .doesNotContain("Confirm your new email address");
    assertThat(
            toTaken.stream()
                .filter(m -> m.subject().startsWith("Someone tried"))
                .findFirst()
                .orElseThrow()
                .text())
        .doesNotContain("#token=");
    assertThat(mails(email, "An email address change was requested", 2)).hasSize(1);
    Integer pending =
        tx.execute(
            s ->
                jdbc.queryForObject(
                    "select count(*) from email_verification_tokens t join users u on u.id ="
                        + " t.user_id where u.email_normalized = ? and t.purpose = 'CHANGE_EMAIL'",
                    Integer.class,
                    email));
    assertThat(pending).isZero();
    assertThat(body(me(access)).path("email").asText()).isEqualTo(email);
  }

  @Test
  void addressTakenBetweenRequestAndConfirmGives409AndNothingChanges() throws Exception {
    String email = newUser(true);
    String wanted = uniqueEmail();
    String access = session(email, PASSWORD).path("accessToken").asText();
    changeEmail(access, wanted, PASSWORD);
    String token = tokenFromMail(wanted, "Confirm your new email address", 1);
    post(
        "/api/v1/auth/register",
        "{\"email\":\""
            + wanted
            + "\",\"acceptedTermsVersion\":\"test-terms-v1\",\"acceptedPrivacyVersion\":\"test-privacy-v1\"}");
    assertProblem(confirmEmail(token), HttpStatus.CONFLICT, "email-unavailable");
    assertThat(body(me(access)).path("email").asText()).isEqualTo(email);
  }

  @Test
  void expiredUnknownAndMalformedConfirmTokensGiveTokenInvalid() throws Exception {
    String email = newUser(true);
    String wanted = uniqueEmail();
    String access = session(email, PASSWORD).path("accessToken").asText();
    changeEmail(access, wanted, PASSWORD);
    String token = tokenFromMail(wanted, "Confirm your new email address", 1);
    jdbc.update(
        "update email_verification_tokens set expires_at = '2000-01-01 00:00:00' where token_hash ="
            + " ?",
        tokens.hash(token));
    assertProblem(confirmEmail(token), HttpStatus.BAD_REQUEST, "token-invalid");
    assertProblem(confirmEmail(tokens.newToken()), HttpStatus.BAD_REQUEST, "token-invalid");
    assertProblem(confirmEmail("short"), HttpStatus.BAD_REQUEST, "token-invalid");
    // a VERIFY_EMAIL token cannot be used to change the address
    String other = newUser(false);
    String verifyToken = tokenFromMail(other, "Confirm your email address", 1);
    assertProblem(confirmEmail(verifyToken), HttpStatus.BAD_REQUEST, "token-invalid");
    assertThat(body(me(access)).path("email").asText()).isEqualTo(email);
  }

  // ---------------------------------------------------------------- Step 3.9 security review

  /**
   * F-B1 (High): an attacker who once had the password requests an email change to their own
   * address. Every recovery action of the victim must kill that link.
   */
  @Test
  void securityReview_emailChangeLinkDiesWithResetPasswordChangeAndLogoutAll() throws Exception {
    for (String recovery : List.of("reset", "change-password", "logout-all")) {
      String victim = newUser(true);
      String attackerInbox = uniqueEmail();
      String attackerAccess = session(victim, PASSWORD).path("accessToken").asText();
      assertThat(changeEmail(attackerAccess, attackerInbox, PASSWORD).getStatusCode())
          .isEqualTo(HttpStatus.ACCEPTED);
      String link = tokenFromMail(attackerInbox, "Confirm your new email address", 1);

      switch (recovery) {
        case "reset" -> {
          forgot(victim);
          String resetToken = tokenFromMail(victim, RESET_SUBJECT, 3);
          assertThat(reset(resetToken, NEW_PASSWORD).getStatusCode())
              .isEqualTo(HttpStatus.NO_CONTENT);
        }
        case "change-password" -> {
          String victimAccess = session(victim, PASSWORD).path("accessToken").asText();
          assertThat(changePassword(victimAccess, PASSWORD, NEW_PASSWORD).getStatusCode())
              .isEqualTo(HttpStatus.NO_CONTENT);
        }
        default -> {
          String victimAccess = session(victim, PASSWORD).path("accessToken").asText();
          assertThat(
                  send(HttpMethod.POST, "/api/v1/auth/logout-all", "", victimAccess)
                      .getStatusCode())
              .isEqualTo(HttpStatus.NO_CONTENT);
        }
      }
      assertProblem(confirmEmail(link), HttpStatus.BAD_REQUEST, "token-invalid");
      assertThat(users.findByEmailNormalized(victim)).as(recovery).isPresent();
      assertThat(users.findByEmailNormalized(attackerInbox)).as(recovery).isEmpty();
    }
  }

  @Test
  void securityReview_passwordChangeKillsAnOpenResetLink() throws Exception {
    String email = newUser(true);
    forgot(email);
    String resetToken = tokenFromMail(email, RESET_SUBJECT, 2);
    String access = session(email, PASSWORD).path("accessToken").asText();
    assertThat(changePassword(access, PASSWORD, NEW_PASSWORD).getStatusCode())
        .isEqualTo(HttpStatus.NO_CONTENT);
    assertProblem(
        reset(resetToken, "yet another long passphrase"), HttpStatus.BAD_REQUEST, "token-invalid");
    assertThat(login(email, NEW_PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
  }
}
