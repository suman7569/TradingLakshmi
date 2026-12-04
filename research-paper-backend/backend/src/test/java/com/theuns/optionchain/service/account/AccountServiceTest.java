package com.theuns.optionchain.service.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.theuns.optionchain.domain.EmailTokenPurpose;
import com.theuns.optionchain.domain.EmailVerificationToken;
import com.theuns.optionchain.domain.RevokeReason;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.email.MailEvents;
import com.theuns.optionchain.repo.EmailVerificationTokenRepository;
import com.theuns.optionchain.repo.RefreshTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.service.auth.OneTimeTokens;
import com.theuns.optionchain.service.auth.PasswordPolicy;
import com.theuns.optionchain.support.TestAuthProperties;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemType;
import com.theuns.optionchain.web.problem.ValidationFailedException;
import java.time.Clock;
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

class AccountServiceTest {

  static final Instant NOW = Instant.parse("2026-11-29T10:00:00Z");
  static final String CURRENT = "the current password";
  static final String NEW = "correct horse battery staple";
  UserRepository users = mock(UserRepository.class);
  RefreshTokenRepository refreshTokens = mock(RefreshTokenRepository.class);
  EmailVerificationTokenRepository emailTokens = mock(EmailVerificationTokenRepository.class);
  com.theuns.optionchain.repo.PasswordResetTokenRepository resetTokens =
      mock(com.theuns.optionchain.repo.PasswordResetTokenRepository.class);
  SecurityEventRepository events = mock(SecurityEventRepository.class);
  PasswordEncoder encoder = mock(PasswordEncoder.class);
  ApplicationEventPublisher publisher = mock(ApplicationEventPublisher.class);
  OneTimeTokens tokens = new OneTimeTokens();
  AccountService service;
  User user;
  AccountService.Caller caller;

  @BeforeEach
  void setUp() {
    service =
        new AccountService(
            users,
            refreshTokens,
            emailTokens,
            events,
            encoder,
            new PasswordPolicy(TestAuthProperties.defaults(), new DefaultResourceLoader()),
            tokens,
            new RateLimiter(),
            publisher,
            TestAuthProperties.defaults(),
            Clock.fixed(NOW, ZoneOffset.UTC),
            new com.theuns.optionchain.service.auth.PendingLinks(emailTokens, resetTokens));
    user = User.register(UUID.randomUUID(), "old@example.test", "old@example.test", "$cur", NOW);
    user.verifyEmail(NOW);
    ReflectionTestUtils.setField(user, "id", 7L);
    caller = new AccountService.Caller(user.getPublicId(), UUID.randomUUID(), "203.0.113.7", "UA");
    when(users.findByPublicId(user.getPublicId())).thenReturn(Optional.of(user));
    when(users.findById(7L)).thenReturn(Optional.of(user));
    when(encoder.matches(CURRENT, "$cur")).thenReturn(true);
    when(encoder.matches(eq("wrong"), anyString())).thenReturn(false);
    when(encoder.encode(anyString())).thenReturn("$new");
  }

  // ---- change password ----

  @Test
  void changePasswordWithWrongCurrentPasswordIs401AndChangesNothing() {
    assertThatThrownBy(() -> service.changePassword(caller, "wrong", NEW))
        .isInstanceOfSatisfying(
            ApiException.class,
            e -> assertThat(e.type()).isEqualTo(ProblemType.INVALID_CREDENTIALS));
    verify(refreshTokens, never()).revokeAllForUserExcept(any(), any(), any(), any());
    assertThat(user.getPasswordHash()).isEqualTo("$cur");
  }

  @Test
  void changePasswordToAWeakPasswordIsAValidationError() {
    assertThatThrownBy(() -> service.changePassword(caller, CURRENT, "short"))
        .isInstanceOf(ValidationFailedException.class);
    verify(refreshTokens, never()).revokeAllForUserExcept(any(), any(), any(), any());
  }

  @Test
  void changePasswordRevokesOtherSessionsKeepsTheCurrentOneBumpsVersionAndNotifies() {
    int version = user.getTokenVersion();
    service.changePassword(caller, CURRENT, NEW);
    verify(refreshTokens)
        .revokeAllForUserExcept(7L, caller.sessionId(), RevokeReason.PASSWORD_CHANGED, NOW);
    verify(refreshTokens, never()).revokeAllForUser(any(), any(), any());
    // Step 3.9 F-B1: open email-change and reset links die with a password change
    verify(emailTokens).supersedeUnused(7L, EmailTokenPurpose.CHANGE_EMAIL, NOW);
    verify(resetTokens).supersedeUnused(7L, NOW);
    assertThat(user.getPasswordHash()).isEqualTo("$new");
    assertThat(user.getTokenVersion()).isEqualTo(version + 1);
    ArgumentCaptor<SecurityEvent> event = ArgumentCaptor.forClass(SecurityEvent.class);
    verify(events).save(event.capture());
    assertThat(event.getValue().getType()).isEqualTo(SecurityEventType.PASSWORD_CHANGED);
    verify(publisher).publishEvent(new MailEvents.PasswordChangedNotice("old@example.test"));
  }

  // ---- change email ----

  @Test
  void changeEmailWithWrongPasswordIs401AndSendsNothing() {
    assertThatThrownBy(() -> service.requestEmailChange(caller, "new@example.test", "wrong"))
        .isInstanceOf(ApiException.class);
    verify(publisher, never()).publishEvent(any());
    verify(emailTokens, never()).save(any());
  }

  @Test
  void changeEmailToTheSameAddressIsAValidationError() {
    assertThatThrownBy(() -> service.requestEmailChange(caller, " OLD@example.test ", CURRENT))
        .isInstanceOf(ValidationFailedException.class);
  }

  @Test
  void freeNewAddressGetsAConfirmLinkOldAddressGetsANoticeAndNothingChangesYet() {
    when(users.existsByEmailNormalized("new@example.test")).thenReturn(false);
    service.requestEmailChange(caller, "New@Example.test", CURRENT);
    verify(emailTokens).supersedeUnused(7L, EmailTokenPurpose.CHANGE_EMAIL, NOW);
    ArgumentCaptor<EmailVerificationToken> saved =
        ArgumentCaptor.forClass(EmailVerificationToken.class);
    verify(emailTokens).save(saved.capture());
    assertThat(saved.getValue().getNewEmail()).isEqualTo("New@Example.test");
    ArgumentCaptor<Object> mails = ArgumentCaptor.forClass(Object.class);
    verify(publisher, org.mockito.Mockito.times(2)).publishEvent(mails.capture());
    MailEvents.EmailChangeConfirmMail confirm =
        (MailEvents.EmailChangeConfirmMail) mails.getAllValues().get(0);
    assertThat(confirm.to()).isEqualTo("New@Example.test");
    assertThat(saved.getValue().getTokenHash()).isEqualTo(tokens.hash(confirm.token()));
    assertThat(mails.getAllValues().get(1))
        .isEqualTo(new MailEvents.EmailChangeRequestedNotice("old@example.test"));
    assertThat(user.getEmail()).isEqualTo("old@example.test");
  }

  @Test
  void takenNewAddressGetsOnlyANoticeNoTokenAndTheCallerSeesTheSameResult() {
    when(users.existsByEmailNormalized("taken@example.test")).thenReturn(true);
    service.requestEmailChange(caller, "taken@example.test", CURRENT); // returns normally = 202
    verify(emailTokens, never()).save(any());
    verify(publisher)
        .publishEvent(new MailEvents.EmailChangeAddressInUseNotice("taken@example.test"));
    verify(publisher).publishEvent(new MailEvents.EmailChangeRequestedNotice("old@example.test"));
    ArgumentCaptor<SecurityEvent> event = ArgumentCaptor.forClass(SecurityEvent.class);
    verify(events).save(event.capture());
    assertThat(event.getValue().getType()).isEqualTo(SecurityEventType.EMAIL_CHANGE_REQUESTED);
  }

  // ---- confirm ----

  String changeToken(String newEmail, Instant expiresAt, boolean used, EmailTokenPurpose purpose) {
    String raw = tokens.newToken();
    EmailVerificationToken t =
        purpose == EmailTokenPurpose.CHANGE_EMAIL
            ? EmailVerificationToken.changeEmail(user, tokens.hash(raw), newEmail, NOW, expiresAt)
            : EmailVerificationToken.verifyEmail(user, tokens.hash(raw), NOW, expiresAt);
    if (used) {
      t.markUsed(NOW);
    }
    when(emailTokens.findByTokenHashForUpdate(tokens.hash(raw))).thenReturn(Optional.of(t));
    return raw;
  }

  @Test
  void confirmRejectsUnknownExpiredUsedAndWrongPurposeTokensAlike() {
    String expired = changeToken("n@example.test", NOW, false, EmailTokenPurpose.CHANGE_EMAIL);
    String used =
        changeToken("n@example.test", NOW.plusSeconds(60), true, EmailTokenPurpose.CHANGE_EMAIL);
    String verify = changeToken(null, NOW.plusSeconds(60), false, EmailTokenPurpose.VERIFY_EMAIL);
    for (String token : new String[] {"x", tokens.newToken(), expired, used, verify}) {
      assertThatThrownBy(() -> service.confirmEmailChange(token, "203.0.113.7", "UA"))
          .isInstanceOfSatisfying(
              ApiException.class, e -> assertThat(e.type()).isEqualTo(ProblemType.TOKEN_INVALID));
    }
    assertThat(user.getEmail()).isEqualTo("old@example.test");
  }

  @Test
  void confirmWhenTheAddressWasTakenMeanwhileIs409() {
    String token =
        changeToken(
            "late@example.test", NOW.plusSeconds(60), false, EmailTokenPurpose.CHANGE_EMAIL);
    when(users.existsByEmailNormalized("late@example.test")).thenReturn(true);
    assertThatThrownBy(() -> service.confirmEmailChange(token, "203.0.113.7", "UA"))
        .isInstanceOfSatisfying(
            ApiException.class, e -> assertThat(e.type()).isEqualTo(ProblemType.EMAIL_UNAVAILABLE));
    assertThat(user.getEmail()).isEqualTo("old@example.test");
  }

  @Test
  void confirmSwitchesTheAddressMarksTheTokenUsedAndTellsTheOldAddress() {
    String token =
        changeToken("New@Example.test", NOW.plusSeconds(60), false, EmailTokenPurpose.CHANGE_EMAIL);
    service.confirmEmailChange(token, "203.0.113.7", "UA");
    assertThat(user.getEmail()).isEqualTo("New@Example.test");
    assertThat(user.getEmailNormalized()).isEqualTo("new@example.test");
    assertThat(user.getEmailVerifiedAt()).isEqualTo(NOW);
    verify(users).flush();
    verify(publisher).publishEvent(new MailEvents.EmailChangedNotice("old@example.test"));
    ArgumentCaptor<SecurityEvent> event = ArgumentCaptor.forClass(SecurityEvent.class);
    verify(events).save(event.capture());
    assertThat(event.getValue().getType()).isEqualTo(SecurityEventType.EMAIL_CHANGED);
    // replay of the same token is refused
    assertThatThrownBy(() -> service.confirmEmailChange(token, "203.0.113.7", "UA"))
        .isInstanceOf(ApiException.class);
  }
}
