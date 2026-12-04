package com.theuns.optionchain.service.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.theuns.optionchain.domain.EmailVerificationToken;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.domain.UserStatus;
import com.theuns.optionchain.repo.EmailVerificationTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.support.TestAuthProperties;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemType;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class EmailVerificationServiceTest {

  static final Instant NOW = Instant.parse("2026-11-29T10:00:00Z");

  EmailVerificationTokenRepository emailTokens = mock(EmailVerificationTokenRepository.class);
  UserRepository users = mock(UserRepository.class);
  SecurityEventRepository events = mock(SecurityEventRepository.class);
  RegistrationService registration = mock(RegistrationService.class);
  OneTimeTokens tokens = new OneTimeTokens();
  EmailVerificationService service =
      new EmailVerificationService(
          emailTokens,
          users,
          events,
          tokens,
          registration,
          new RateLimiter(),
          TestAuthProperties.withLimits(100, 100),
          Clock.fixed(NOW, ZoneOffset.UTC));

  User user() {
    return User.register(UUID.randomUUID(), "a@example.test", "a@example.test", "$h", NOW);
  }

  @Test
  void validTokenVerifiesTheUserOnceAndRecordsAnEvent() {
    User u = user();
    String token = tokens.newToken();
    EmailVerificationToken stored =
        EmailVerificationToken.verifyEmail(u, tokens.hash(token), NOW, NOW.plusSeconds(3600));
    when(emailTokens.findByTokenHash(tokens.hash(token))).thenReturn(Optional.of(stored));
    service.verify(token, "203.0.113.7", "UA");
    assertThat(u.getStatus()).isEqualTo(UserStatus.ACTIVE);
    assertThat(stored.getUsedAt()).isEqualTo(NOW);
    verify(events).save(any(SecurityEvent.class));
    // reuse of the same token now fails (single use)
    assertThatThrownBy(() -> service.verify(token, "203.0.113.7", "UA"))
        .isInstanceOf(ApiException.class)
        .satisfies(e -> assertThat(((ApiException) e).type()).isEqualTo(ProblemType.TOKEN_INVALID));
  }

  @Test
  void expiredUnknownMalformedAndChangeEmailTokensAllGiveTheSameError() {
    User u = user();
    String expired = tokens.newToken();
    when(emailTokens.findByTokenHash(tokens.hash(expired)))
        .thenReturn(
            Optional.of(
                EmailVerificationToken.verifyEmail(
                    u, tokens.hash(expired), NOW.minusSeconds(7200), NOW.minusSeconds(1))));
    String change = tokens.newToken();
    when(emailTokens.findByTokenHash(tokens.hash(change)))
        .thenReturn(
            Optional.of(
                EmailVerificationToken.changeEmail(
                    u, tokens.hash(change), "n@example.test", NOW, NOW.plusSeconds(60))));
    for (String bad : new String[] {expired, change, tokens.newToken(), "not-a-token"}) {
      assertThatThrownBy(() -> service.verify(bad, "1.2.3.4", null))
          .isInstanceOf(ApiException.class)
          .hasMessage(EmailVerificationService.INVALID);
    }
    assertThat(u.getEmailVerifiedAt()).isNull();
  }

  @Test
  void resendOnlyActsForAnUnverifiedAccountAndIsSilentOtherwise() {
    User unverified = user();
    when(users.findByEmailNormalized("a@example.test")).thenReturn(Optional.of(unverified));
    service.resend(" A@Example.test", "1.2.3.4");
    verify(registration).issueVerification(unverified, NOW);

    User verified = user();
    verified.verifyEmail(NOW);
    RegistrationService reg2 = mock(RegistrationService.class);
    EmailVerificationService s2 =
        new EmailVerificationService(
            emailTokens,
            users,
            events,
            tokens,
            reg2,
            new RateLimiter(),
            TestAuthProperties.withLimits(100, 100),
            Clock.fixed(NOW, ZoneOffset.UTC));
    when(users.findByEmailNormalized("v@example.test")).thenReturn(Optional.of(verified));
    s2.resend("v@example.test", "1.2.3.4");
    s2.resend("nobody@example.test", "1.2.3.4");
    verify(reg2, never()).issueVerification(any(), any());
  }
}
