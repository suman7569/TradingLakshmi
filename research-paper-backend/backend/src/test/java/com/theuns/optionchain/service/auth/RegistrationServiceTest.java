package com.theuns.optionchain.service.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.theuns.optionchain.config.AppProperties;
import com.theuns.optionchain.domain.Consent;
import com.theuns.optionchain.domain.EmailVerificationToken;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.email.MailEvents;
import com.theuns.optionchain.repo.ConsentRepository;
import com.theuns.optionchain.repo.EmailVerificationTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimitExceededException;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.support.TestAuthProperties;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemType;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;

/** Register paths (AUTH_DESIGN 2) with mocked persistence - no database. */
class RegistrationServiceTest {

  static final Instant NOW = Instant.parse("2026-11-29T10:00:00Z");

  UserRepository users = mock(UserRepository.class);
  ConsentRepository consents = mock(ConsentRepository.class);
  EmailVerificationTokenRepository emailTokens = mock(EmailVerificationTokenRepository.class);
  SecurityEventRepository events = mock(SecurityEventRepository.class);
  PasswordEncoder encoder = mock(PasswordEncoder.class);
  ApplicationEventPublisher publisher = mock(ApplicationEventPublisher.class);
  RateLimiter limiter = new RateLimiter();
  RegistrationService service;

  @BeforeEach
  void setUp() {
    AppProperties app =
        new AppProperties(
            URI.create("https://api.example.test"),
            false,
            new AppProperties.Cors(
                List.of("chrome-extension://meifdjhfogjajeieamkoadpeigcaglpp"),
                Duration.ofMinutes(10)),
            new AppProperties.Mail("no-reply@example.test"),
            new AppProperties.Legal("terms-v1", "privacy-v1"));
    service =
        new RegistrationService(
            users,
            consents,
            emailTokens,
            events,
            encoder,
            new OneTimeTokens(),
            limiter,
            publisher,
            app,
            TestAuthProperties.withLimits(100, 100),
            Clock.fixed(NOW, ZoneOffset.UTC));
    when(encoder.encode(anyString())).thenReturn("$argon2id$hash");
    when(users.save(any(User.class))).thenAnswer(inv -> inv.getArgument(0));
  }

  RegisterCommand cmd(String email) {
    return new RegisterCommand(email, "Asha", "terms-v1", "privacy-v1", "203.0.113.7", "UA");
  }

  User existing(boolean verified) {
    User u =
        User.register(UUID.randomUUID(), "Asha@Example.test", "asha@example.test", "$old", NOW);
    if (verified) {
      u.verifyEmail(NOW);
    }
    return u;
  }

  @Test
  void newEmailCreatesUserTwoConsentsEventTokenAndQueuesTheMail() {
    when(users.findByEmailNormalized("asha@example.test")).thenReturn(Optional.empty());
    service.register(cmd("  Asha@Example.TEST "));
    ArgumentCaptor<User> user = ArgumentCaptor.forClass(User.class);
    verify(users).save(user.capture());
    assertThat(user.getValue().getEmailNormalized()).isEqualTo("asha@example.test");
    assertThat(user.getValue().getEmail()).isEqualTo("Asha@Example.TEST");
    assertThat(user.getValue().getPublicId().version()).isEqualTo(7);
    assertThat(user.getValue().getPasswordHash()).isNull();
    assertThat(user.getValue().getDisplayName()).isEqualTo("Asha");
    verify(consents, times(2)).save(any(Consent.class));
    verify(events).save(any(SecurityEvent.class));
    ArgumentCaptor<EmailVerificationToken> token =
        ArgumentCaptor.forClass(EmailVerificationToken.class);
    verify(emailTokens).save(token.capture());
    assertThat(token.getValue().getTokenHash()).matches("^[0-9a-f]{64}$");
    assertThat(token.getValue().getExpiresAt()).isEqualTo(NOW.plus(Duration.ofHours(24)));
    ArgumentCaptor<Object> mail = ArgumentCaptor.forClass(Object.class);
    verify(publisher).publishEvent(mail.capture());
    MailEvents.VerificationMail sent = (MailEvents.VerificationMail) mail.getValue();
    // the mailed token is the raw token whose SHA-256 was stored
    assertThat(new OneTimeTokens().hash(sent.token())).isEqualTo(token.getValue().getTokenHash());
  }

  @Test
  void everyPathPerformsEqualHashingWorkWithoutStoringTheRegistrationPassword() {
    // T-AUTH-01: equal expensive work on all three paths -> comparable timing.
    when(users.findByEmailNormalized("new@example.test")).thenReturn(Optional.empty());
    when(users.findByEmailNormalized("asha@example.test")).thenReturn(Optional.of(existing(false)));
    service.register(cmd("new@example.test"));
    verify(encoder, times(1)).encode(anyString());
    service.register(cmd("asha@example.test"));
    verify(encoder, times(2)).encode(anyString());
    when(users.findByEmailNormalized("asha@example.test")).thenReturn(Optional.of(existing(true)));
    service.register(cmd("asha@example.test"));
    verify(encoder, times(3)).encode(anyString());
    verify(users, times(1)).save(any(User.class)); // only the new email created an account
  }

  @Test
  void newAccountHasNoPasswordUntilResetAfterVerification() {
    when(users.findByEmailNormalized("asha@example.test")).thenReturn(Optional.empty());
    service.register(cmd("asha@example.test"));
    ArgumentCaptor<User> user = ArgumentCaptor.forClass(User.class);
    verify(users).save(user.capture());
    assertThat(user.getValue().getPasswordHash()).isNull();
  }

  @Test
  void existingUnverifiedGetsAFreshVerificationMailOnly() {
    when(users.findByEmailNormalized("asha@example.test")).thenReturn(Optional.of(existing(false)));
    service.register(cmd("asha@example.test"));
    verify(users, never()).save(any(User.class));
    verify(consents, never()).save(any(Consent.class));
    verify(emailTokens).supersedeUnused(any(), any(), eq(NOW));
    verify(publisher).publishEvent(any(MailEvents.VerificationMail.class));
  }

  @Test
  void existingVerifiedGetsANoticeAndNoToken() {
    when(users.findByEmailNormalized("asha@example.test")).thenReturn(Optional.of(existing(true)));
    service.register(cmd("asha@example.test"));
    verify(emailTokens, never()).save(any());
    ArgumentCaptor<Object> mail = ArgumentCaptor.forClass(Object.class);
    verify(publisher).publishEvent(mail.capture());
    assertThat(mail.getValue())
        .isEqualTo(new MailEvents.RegistrationAttemptNotice("Asha@Example.test"));
  }

  @Test
  void outdatedConsentIs409WithCurrentVersions() {
    RegisterCommand stale =
        new RegisterCommand("a@example.test", null, "terms-v0", "privacy-v1", "1.2.3.4", null);
    assertThatThrownBy(() -> service.register(stale))
        .isInstanceOf(ApiException.class)
        .satisfies(
            e -> {
              ApiException api = (ApiException) e;
              assertThat(api.type()).isEqualTo(ProblemType.CONSENT_VERSION_OUTDATED);
              assertThat(api.properties()).containsKey("currentVersions");
            });
  }

  @Test
  void perIpLimitApplies() {
    RegistrationService limited =
        new RegistrationService(
            users,
            consents,
            emailTokens,
            events,
            encoder,
            new OneTimeTokens(),
            new RateLimiter(),
            publisher,
            new AppProperties(
                URI.create("https://api.example.test"),
                false,
                new AppProperties.Cors(
                    List.of("chrome-extension://meifdjhfogjajeieamkoadpeigcaglpp"),
                    Duration.ofMinutes(10)),
                new AppProperties.Mail("no-reply@example.test"),
                new AppProperties.Legal("terms-v1", "privacy-v1")),
            TestAuthProperties.withLimits(2, 100),
            Clock.fixed(NOW, ZoneOffset.UTC));
    when(users.findByEmailNormalized(anyString())).thenReturn(Optional.empty());
    limited.register(cmd("x1@example.test"));
    limited.register(cmd("x2@example.test"));
    assertThatThrownBy(() -> limited.register(cmd("x3@example.test")))
        .isInstanceOf(RateLimitExceededException.class);
  }
}
