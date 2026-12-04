package com.theuns.optionchain.service.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.theuns.optionchain.domain.PasswordResetToken;
import com.theuns.optionchain.domain.RevokeReason;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.email.MailEvents;
import com.theuns.optionchain.repo.PasswordResetTokenRepository;
import com.theuns.optionchain.repo.RefreshTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.support.TestAuthProperties;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ValidationFailedException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.core.io.DefaultResourceLoader;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;

class PasswordResetServiceTest {

  static final Instant NOW = Instant.parse("2026-11-29T10:00:00Z");
  static final String GOOD = "correct horse battery staple";
  UserRepository users = mock(UserRepository.class);
  PasswordResetTokenRepository resetTokens = mock(PasswordResetTokenRepository.class);
  com.theuns.optionchain.repo.EmailVerificationTokenRepository emailTokens =
      mock(com.theuns.optionchain.repo.EmailVerificationTokenRepository.class);
  RefreshTokenRepository refreshTokens = mock(RefreshTokenRepository.class);
  SecurityEventRepository events = mock(SecurityEventRepository.class);
  PasswordEncoder encoder = mock(PasswordEncoder.class);
  ApplicationEventPublisher publisher = mock(ApplicationEventPublisher.class);
  OneTimeTokens tokens = new OneTimeTokens();
  LockoutService lockout;
  PasswordResetService service;
  User user;

  @BeforeEach
  void setUp() {
    Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    lockout = new LockoutService(TestAuthProperties.defaults(), clock);
    service =
        new PasswordResetService(
            users,
            resetTokens,
            refreshTokens,
            events,
            encoder,
            new PasswordPolicy(TestAuthProperties.defaults(), new DefaultResourceLoader()),
            tokens,
            lockout,
            new RateLimiter(),
            publisher,
            TestAuthProperties.defaults(),
            clock,
            new PendingLinks(emailTokens, resetTokens));
    user = User.register(UUID.randomUUID(), "a@example.test", "a@example.test", "$old", NOW);
    ReflectionTestUtils.setField(user, "id", 7L);
    when(users.findByEmailNormalized("a@example.test")).thenReturn(Optional.of(user));
    when(users.findByEmailNormalized("nobody@example.test")).thenReturn(Optional.empty());
    when(users.getReferenceById(7L)).thenReturn(user);
    when(users.findById(7L)).thenReturn(Optional.of(user));
    when(encoder.encode(anyString())).thenReturn("$new");
  }

  String issueToken(Instant expiresAt, Instant usedAt) {
    String raw = tokens.newToken();
    PasswordResetToken t = PasswordResetToken.issue(user, tokens.hash(raw), NOW, expiresAt, null);
    if (usedAt != null) {
      t.markUsed(usedAt);
    }
    when(resetTokens.findByTokenHashForUpdate(tokens.hash(raw))).thenReturn(Optional.of(t));
    return raw;
  }

  @Test
  void forgotForUnknownEmailWritesAndSendsNothing() {
    service.forgot("Nobody@Example.test", "203.0.113.7");
    verify(resetTokens, never()).save(any());
    verify(events, never()).save(any());
    verify(publisher, never()).publishEvent(any());
  }

  @Test
  void forgotForAnAccountSupersedesOlderLinksStoresOnlyTheHashAndMailsTheRawToken() {
    service.forgot("A@Example.test", "203.0.113.7");
    verify(resetTokens).supersedeUnused(7L, NOW);
    ArgumentCaptor<PasswordResetToken> saved = ArgumentCaptor.forClass(PasswordResetToken.class);
    verify(resetTokens).save(saved.capture());
    ArgumentCaptor<MailEvents.PasswordResetMail> mail =
        ArgumentCaptor.forClass(MailEvents.PasswordResetMail.class);
    verify(publisher).publishEvent(mail.capture());
    assertThat(mail.getValue().to()).isEqualTo("a@example.test");
    assertThat(mail.getValue().validMinutes()).isEqualTo(60);
    assertThat(saved.getValue().getTokenHash()).isEqualTo(tokens.hash(mail.getValue().token()));
    assertThat(saved.getValue().getTokenHash()).isNotEqualTo(mail.getValue().token());
    assertThat(saved.getValue().getExpiresAt()).isEqualTo(NOW.plus(Duration.ofHours(1)));
    ArgumentCaptor<SecurityEvent> event = ArgumentCaptor.forClass(SecurityEvent.class);
    verify(events).save(event.capture());
    assertThat(event.getValue().getType()).isEqualTo(SecurityEventType.PASSWORD_RESET_REQUESTED);
  }

  @Test
  void unknownMalformedExpiredAndUsedTokensAllGiveTheSameTokenInvalid() {
    String expired = issueToken(NOW, null);
    String used = issueToken(NOW.plusSeconds(600), NOW.minusSeconds(1));
    for (String token : new String[] {"short", tokens.newToken(), expired, used}) {
      assertThatThrownBy(() -> service.reset(token, GOOD, "203.0.113.7", "UA"))
          .isInstanceOf(ApiException.class)
          .hasMessage(PasswordResetService.INVALID);
    }
    verify(refreshTokens, never()).revokeAllForUser(any(), any(), any());
  }

  @Test
  void weakNewPasswordIsRejectedBeforeAnythingChanges() {
    String token = issueToken(NOW.plusSeconds(600), null);
    assertThatThrownBy(() -> service.reset(token, "short", "203.0.113.7", "UA"))
        .isInstanceOf(ValidationFailedException.class);
    verify(refreshTokens, never()).revokeAllForUser(any(), any(), any());
    verify(resetTokens, never()).supersedeUnused(any(), any());
    assertThat(user.getPasswordHash()).isEqualTo("$old");
  }

  @Test
  void successChangesHashRevokesAllSessionsBumpsVersionClearsLockoutVerifiesEmailAndNotifies() {
    for (int i = 0; i < 6; i++) {
      lockout.recordFailure("a@example.test");
    }
    assertThat(lockout.currentWait("a@example.test")).isPresent();
    String token = issueToken(NOW.plusSeconds(600), null);
    int version = user.getTokenVersion();
    service.reset(token, GOOD, "203.0.113.7", "UA");
    assertThat(user.getPasswordHash()).isEqualTo("$new");
    assertThat(user.getTokenVersion()).isEqualTo(version + 1);
    assertThat(user.getEmailVerifiedAt()).isEqualTo(NOW); // inbox proven
    verify(refreshTokens).revokeAllForUser(7L, RevokeReason.PASSWORD_RESET, NOW);
    verify(resetTokens).supersedeUnused(7L, NOW); // this token (and any other) now used
    // Step 3.9 F-B1: an email-change link requested by an attacker dies with the reset
    verify(emailTokens)
        .supersedeUnused(7L, com.theuns.optionchain.domain.EmailTokenPurpose.CHANGE_EMAIL, NOW);
    assertThat(lockout.currentWait("a@example.test")).isEmpty();
    ArgumentCaptor<SecurityEvent> event = ArgumentCaptor.forClass(SecurityEvent.class);
    verify(events).save(event.capture());
    assertThat(event.getValue().getType()).isEqualTo(SecurityEventType.PASSWORD_RESET);
    verify(publisher).publishEvent(eq(new MailEvents.PasswordChangedNotice("a@example.test")));
  }
}
