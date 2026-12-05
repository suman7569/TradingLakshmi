package com.theuns.optionchain.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.theuns.optionchain.domain.EmailVerificationToken;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.domain.UserStatus;
import com.theuns.optionchain.repo.ConsentRepository;
import com.theuns.optionchain.repo.EmailVerificationTokenRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.service.auth.OneTimeTokens;
import com.theuns.optionchain.support.MailpitClient;
import com.theuns.optionchain.support.MySqlTestcontainersConfig;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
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
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Register -> mail (Mailpit) -> verify, over real HTTP, MySQL 8.4 and SMTP (Testcontainers; needs
 * Docker). Rate limits are high in the test profile; RateLimitIT covers 429.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(MySqlTestcontainersConfig.class)
@ActiveProfiles("test")
@Testcontainers
class RegistrationFlowIT {

  static final String PASSWORD = "correct horse battery staple";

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
  @Autowired ConsentRepository consents;
  @Autowired EmailVerificationTokenRepository emailTokens;
  @Autowired OneTimeTokens tokens;
  @Autowired TransactionTemplate tx;
  final ObjectMapper json = new ObjectMapper();

  MailpitClient mailpit() {
    return new MailpitClient("http://" + MAILPIT.getHost() + ":" + MAILPIT.getMappedPort(8025));
  }

  static String uniqueEmail() {
    return "it-" + UUID.randomUUID() + "@example.test";
  }

  ResponseEntity<String> post(String path, String body) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.APPLICATION_JSON);
    return http.postForEntity(path, new HttpEntity<>(body, headers), String.class);
  }

  ResponseEntity<String> register(String email) {
    return post(
        "/api/v1/auth/register",
        "{\"email\":\""
            + email
            + "\",\"displayName\":\"IT\","
            + "\"acceptedTermsVersion\":\"test-terms-v1\",\"acceptedPrivacyVersion\":\"test-privacy-v1\"}");
  }

  ResponseEntity<String> verify(String token) {
    return post("/api/v1/auth/verify-email", "{\"token\":\"" + token + "\"}");
  }

  JsonNode body(ResponseEntity<String> r) throws Exception {
    return json.readTree(r.getBody());
  }

  @Test
  void registerSendsARealVerificationMailAndTheLinkVerifiesTheAccount() throws Exception {
    String email = uniqueEmail();
    ResponseEntity<String> r = register(email);
    assertThat(r.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
    assertThat(body(r).path("status").asText()).isEqualTo("CHECK_EMAIL");

    User user = users.findByEmailNormalized(email).orElseThrow();
    assertThat(user.getStatus()).isEqualTo(UserStatus.PENDING_VERIFICATION);
    assertThat(user.getPasswordHash()).isNull();
    assertThat(user.getDisplayName()).isEqualTo("IT");
    assertThat(consents.findAllForUser(user.getId())).hasSize(2);

    List<MailpitClient.Mail> mails = mailpit().awaitMessagesTo(email, 1, Duration.ofSeconds(15));
    assertThat(mails).as("verification mail delivered to Mailpit").hasSize(1);
    MailpitClient.Mail mail = mails.get(0);
    assertThat(mail.subject()).isEqualTo("Confirm your email address");
    assertThat(mail.text()).contains("http://localhost:8080/app/verify-email#token=");
    assertThat(mail.html()).contains("Confirm my email address");
    String token = MailpitClient.tokenFrom(mail).orElseThrow();
    // only the hash is stored - the raw token is nowhere in the database row
    assertThat(emailTokens.findByTokenHash(tokens.hash(token))).isPresent();

    ResponseEntity<String> v = verify(token);
    assertThat(v.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(body(v).path("status").asText()).isEqualTo("VERIFIED");
    User verified = users.findByEmailNormalized(email).orElseThrow();
    assertThat(verified.getStatus()).isEqualTo(UserStatus.ACTIVE);
    assertThat(verified.getPasswordHash()).isNull();

    ResponseEntity<String> oldPasswordLogin =
        post(
            "/api/v1/auth/login",
            "{\"email\":\"" + email + "\",\"password\":\"attacker-chosen-password\"}");
    assertThat(oldPasswordLogin.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);

    assertThat(
            post("/api/v1/auth/forgot-password", "{\"email\":\"" + email + "\"}").getStatusCode())
        .isEqualTo(HttpStatus.ACCEPTED);
    List<MailpitClient.Mail> resetMails =
        mailpit().awaitMessagesTo(email, 2, Duration.ofSeconds(15));
    MailpitClient.Mail resetMail =
        resetMails.stream()
            .filter(m -> m.subject().equals("Reset your password"))
            .findFirst()
            .orElseThrow();
    String resetToken = MailpitClient.tokenFrom(resetMail).orElseThrow();
    ResponseEntity<String> reset =
        post(
            "/api/v1/auth/reset-password",
            "{\"token\":\"" + resetToken + "\",\"newPassword\":\"" + PASSWORD + "\"}");
    assertThat(reset.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    assertThat(users.findByEmailNormalized(email).orElseThrow().getPasswordHash())
        .startsWith("$argon2id$v=19$m=19456,t=2,p=1$");

    ResponseEntity<String> again = verify(token);
    assertThat(again.getStatusCode()).as("reused token").isEqualTo(HttpStatus.BAD_REQUEST);
    assertThat(body(again).path("type").asText()).endsWith("/problems/token-invalid");
  }

  @Test
  void duplicateEmailGetsTheSameResponseShapeOnAllThreePaths() throws Exception {
    String email = uniqueEmail();
    ResponseEntity<String> fresh = register(email);
    ResponseEntity<String> unverified = register(email);
    String token = currentToken(mailpit().awaitMessagesTo(email, 2, Duration.ofSeconds(15)));
    assertThat(verify(token).getStatusCode()).isEqualTo(HttpStatus.OK);
    ResponseEntity<String> verified = register(email);

    for (ResponseEntity<String> r : List.of(unverified, verified)) {
      assertThat(r.getStatusCode()).isEqualTo(fresh.getStatusCode());
      assertThat(r.getBody()).isEqualTo(fresh.getBody());
      assertThat(headerNames(r)).isEqualTo(headerNames(fresh));
    }
    assertThat(users.count()).isPositive();
    assertThat(users.findByEmailNormalized(email)).isPresent(); // still exactly one account
    // the verified path sends a notice instead of a new link
    List<MailpitClient.Mail> mails = mailpit().awaitMessagesTo(email, 3, Duration.ofSeconds(15));
    assertThat(mails)
        .extracting(MailpitClient.Mail::subject)
        .contains("Someone tried to create an account with your email");
  }

  @Test
  void registrationRejectsLegacyPasswordField() throws Exception {
    String email = uniqueEmail();
    ResponseEntity<String> r =
        post(
            "/api/v1/auth/register",
            "{\"email\":\""
                + email
                + "\",\"password\":\"attacker-chosen-password\","
                + "\"acceptedTermsVersion\":\"test-terms-v1\",\"acceptedPrivacyVersion\":\"test-privacy-v1\"}");
    assertThat(r.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    assertThat(body(r).path("type").asText()).endsWith("/problems/validation-failed");
    assertThat(r.getBody()).doesNotContain("attacker-chosen-password");
    assertThat(users.findByEmailNormalized(email)).isEmpty();
  }

  @Test
  void expiredAndUnknownTokensAreRejected() throws Exception {
    String email = uniqueEmail();
    register(email);
    User user = users.findByEmailNormalized(email).orElseThrow();
    String expired = tokens.newToken();
    tx.executeWithoutResult(
        s ->
            emailTokens.save(
                EmailVerificationToken.verifyEmail(
                    users.findById(user.getId()).orElseThrow(), tokens.hash(expired),
                    Instant.now().minus(Duration.ofHours(30)),
                        Instant.now().minus(Duration.ofHours(6)))));
    for (String bad : List.of(expired, tokens.newToken())) {
      ResponseEntity<String> r = verify(bad);
      assertThat(r.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
      assertThat(body(r).path("type").asText()).endsWith("/problems/token-invalid");
    }
    assertThat(users.findById(user.getId()).orElseThrow().getEmailVerifiedAt()).isNull();
  }

  @Test
  void resendIsAlways202AndOnlyMailsUnverifiedAccounts() throws Exception {
    String email = uniqueEmail();
    register(email);
    String nobody = uniqueEmail();
    ResponseEntity<String> forUnknown =
        post("/api/v1/auth/resend-verification", "{\"email\":\"" + nobody + "\"}");
    ResponseEntity<String> forUnverified =
        post("/api/v1/auth/resend-verification", "{\"email\":\"" + email + "\"}");
    assertThat(forUnknown.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
    assertThat(forUnknown.getBody()).isEqualTo(forUnverified.getBody());
    List<MailpitClient.Mail> mails = mailpit().awaitMessagesTo(email, 2, Duration.ofSeconds(15));
    assertThat(mails).hasSize(2);
    // the older link was superseded: only the newest token verifies
    String first = MailpitClient.tokenFrom(mails.get(0)).orElseThrow();
    String second = MailpitClient.tokenFrom(mails.get(1)).orElseThrow();
    String older =
        emailTokens.findByTokenHash(tokens.hash(first)).orElseThrow().getUsedAt() != null
            ? first
            : second;
    String newer = older.equals(first) ? second : first;
    assertThat(verify(older).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    assertThat(verify(newer).getStatusCode()).isEqualTo(HttpStatus.OK);
    Thread.sleep(500);
    assertThat(mailpit().messagesTo(nobody)).isEmpty();
  }

  @Test
  void newAndExistingEmailTakeComparableTime() {
    // T-AUTH-01: every path runs one Argon2 hash and mails asynchronously. Generous bound - this
    // guards against a missing hash on one path (~10x difference), not micro-timing.
    String existing = uniqueEmail();
    register(existing);
    for (int i = 0; i < 4; i++) {
      register(uniqueEmail()); // warm-up
    }
    List<Long> fresh = new ArrayList<>();
    List<Long> known = new ArrayList<>();
    for (int i = 0; i < 12; i++) {
      fresh.add(timed(uniqueEmail()));
      known.add(timed(existing));
    }
    double ratio = (double) median(known) / median(fresh);
    System.out.printf(
        "[timing] median new=%d ms existing=%d ms ratio=%.2f%n",
        median(fresh), median(known), ratio);
    assertThat(ratio).isBetween(0.5, 2.0);
  }

  /**
   * The one mailed token that is still unused (Mailpit lists newest first; older ones are
   * superseded).
   */
  String currentToken(List<MailpitClient.Mail> mails) {
    return mails.stream()
        .map(m -> MailpitClient.tokenFrom(m).orElseThrow())
        .filter(t -> emailTokens.findByTokenHash(tokens.hash(t)).orElseThrow().getUsedAt() == null)
        .findFirst()
        .orElseThrow();
  }

  long timed(String email) {
    long start = System.nanoTime();
    ResponseEntity<String> r = register(email);
    long ms = Duration.ofNanos(System.nanoTime() - start).toMillis();
    assertThat(r.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
    return ms;
  }

  static long median(List<Long> values) {
    List<Long> sorted = values.stream().sorted().toList();
    return sorted.get(sorted.size() / 2);
  }

  static List<String> headerNames(ResponseEntity<String> r) {
    return r.getHeaders().keySet().stream()
        .map(String::toLowerCase)
        .filter(h -> !h.equals("date") && !h.equals("keep-alive") && !h.equals("connection"))
        .sorted()
        .toList();
  }
}
