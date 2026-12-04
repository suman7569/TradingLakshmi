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

import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.DeletionMode;
import com.theuns.optionchain.domain.DeletionRequest;
import com.theuns.optionchain.domain.DeletionStatus;
import com.theuns.optionchain.domain.RevokeReason;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.domain.UserStatus;
import com.theuns.optionchain.email.MailEvents;
import com.theuns.optionchain.repo.DeletionRequestRepository;
import com.theuns.optionchain.repo.RefreshTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.service.auth.AuthResults;
import com.theuns.optionchain.service.auth.LoginService;
import com.theuns.optionchain.support.TestAuthProperties;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemType;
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
import org.springframework.test.util.ReflectionTestUtils;

class DeletionServiceTest {

  static final Instant NOW = Instant.parse("2026-11-29T10:00:00Z");
  UserRepository users = mock(UserRepository.class);
  DeletionRequestRepository requests = mock(DeletionRequestRepository.class);
  RefreshTokenRepository refreshTokens = mock(RefreshTokenRepository.class);
  SecurityEventRepository events = mock(SecurityEventRepository.class);
  PasswordEncoder encoder = mock(PasswordEncoder.class);
  LoginService login = mock(LoginService.class);
  com.theuns.optionchain.repo.EmailVerificationTokenRepository emailTokens =
      mock(com.theuns.optionchain.repo.EmailVerificationTokenRepository.class);
  com.theuns.optionchain.repo.PasswordResetTokenRepository resetTokens =
      mock(com.theuns.optionchain.repo.PasswordResetTokenRepository.class);
  ApplicationEventPublisher publisher = mock(ApplicationEventPublisher.class);
  User user;
  AccountService.Caller caller;

  DeletionService service(DeletionMode mode) {
    AuthProperties d = TestAuthProperties.defaults();
    AuthProperties auth =
        new AuthProperties(
            d.argon2(),
            d.password(),
            d.emailToken(),
            d.rateLimits(),
            d.accessToken(),
            d.refreshToken(),
            d.lockout(),
            new AuthProperties.Deletion(mode, Duration.ofDays(7), false, Duration.ofMinutes(5), 50),
            d.recentAuthWindow(),
            List.of());
    return new DeletionService(
        users,
        requests,
        refreshTokens,
        events,
        encoder,
        login,
        new RateLimiter(),
        publisher,
        auth,
        Clock.fixed(NOW, ZoneOffset.UTC),
        new com.theuns.optionchain.service.auth.PendingLinks(emailTokens, resetTokens));
  }

  @BeforeEach
  void setUp() {
    user = User.register(UUID.randomUUID(), "a@example.test", "a@example.test", "$h", NOW);
    user.verifyEmail(NOW);
    ReflectionTestUtils.setField(user, "id", 7L);
    caller = new AccountService.Caller(user.getPublicId(), UUID.randomUUID(), "203.0.113.7", "UA");
    when(users.findByPublicId(user.getPublicId())).thenReturn(Optional.of(user));
    when(users.findById(7L)).thenReturn(Optional.of(user));
    when(encoder.matches("right", "$h")).thenReturn(true);
    when(encoder.matches(eq("wrong"), anyString())).thenReturn(false);
    when(requests.save(any())).thenAnswer(i -> i.getArgument(0));
  }

  @Test
  void wrongPasswordIs401AndNothingHappens() {
    assertThatThrownBy(() -> service(DeletionMode.GRACE_PERIOD).requestDeletion(caller, "wrong"))
        .isInstanceOfSatisfying(
            ApiException.class,
            e -> assertThat(e.type()).isEqualTo(ProblemType.INVALID_CREDENTIALS));
    verify(refreshTokens, never()).revokeAllForUser(any(), any(), any());
    verify(requests, never()).save(any());
  }

  @Test
  void gracePeriodSchedulesRevokesSessionsBumpsVersionAndNotifies() {
    int version = user.getTokenVersion();
    DeletionService.DeletionResult r =
        service(DeletionMode.GRACE_PERIOD).requestDeletion(caller, "right");
    assertThat(r)
        .isEqualTo(
            new DeletionService.DeletionResult("DELETION_SCHEDULED", NOW.plus(Duration.ofDays(7))));
    assertThat(user.getStatus()).isEqualTo(UserStatus.DELETION_PENDING);
    assertThat(user.getTokenVersion()).isEqualTo(version + 1);
    verify(refreshTokens).revokeAllForUser(7L, RevokeReason.ACCOUNT_DELETION, NOW);
    verify(emailTokens) // Step 3.9 F-B1
        .supersedeUnused(7L, com.theuns.optionchain.domain.EmailTokenPurpose.CHANGE_EMAIL, NOW);
    verify(resetTokens).supersedeUnused(7L, NOW);
    ArgumentCaptor<DeletionRequest> saved = ArgumentCaptor.forClass(DeletionRequest.class);
    verify(requests).save(saved.capture());
    assertThat(saved.getValue().getStatus()).isEqualTo(DeletionStatus.PENDING);
    assertThat(saved.getValue().getMode()).isEqualTo(DeletionMode.GRACE_PERIOD);
    ArgumentCaptor<SecurityEvent> event = ArgumentCaptor.forClass(SecurityEvent.class);
    verify(events).save(event.capture());
    assertThat(event.getValue().getType()).isEqualTo(SecurityEventType.ACCOUNT_DELETION_REQUESTED);
    verify(publisher)
        .publishEvent(
            new MailEvents.DeletionScheduledNotice("a@example.test", NOW.plus(Duration.ofDays(7))));
    verify(users, never()).deleteByIdNow(any());
  }

  @Test
  void immediateModeDeletesNowAndKeepsOnlyAnAnonymousRequest() {
    DeletionService.DeletionResult r =
        service(DeletionMode.IMMEDIATE).requestDeletion(caller, "right");
    assertThat(r.status()).isEqualTo("DELETED");
    ArgumentCaptor<DeletionRequest> saved = ArgumentCaptor.forClass(DeletionRequest.class);
    verify(requests).save(saved.capture());
    assertThat(saved.getValue().getStatus()).isEqualTo(DeletionStatus.COMPLETED);
    assertThat(saved.getValue().getUser()).isNull();
    assertThat(saved.getValue().getRequestedIp()).isNull();
    verify(users).deleteByIdNow(7L);
    verify(publisher).publishEvent(new MailEvents.AccountDeletedNotice("a@example.test"));
  }

  @Test
  void cancelUsesTheLoginChecksAndOnlyWorksWhilePending() {
    DeletionService s = service(DeletionMode.GRACE_PERIOD);
    when(login.authenticate(eq("a@example.test"), eq("wrong"), any(), any()))
        .thenReturn(new LoginService.Refused(new AuthResults.InvalidCredentials()));
    when(login.authenticate(eq("a@example.test"), eq("right"), any(), any()))
        .thenReturn(new LoginService.Authenticated(user));
    assertThatThrownBy(() -> s.cancelDeletion("a@example.test", "wrong", "203.0.113.7", "UA"))
        .isInstanceOfSatisfying(
            ApiException.class,
            e -> assertThat(e.type()).isEqualTo(ProblemType.INVALID_CREDENTIALS));
    assertThatThrownBy(() -> s.cancelDeletion("a@example.test", "right", "203.0.113.7", "UA"))
        .isInstanceOfSatisfying(
            ApiException.class,
            e -> assertThat(e.type()).isEqualTo(ProblemType.DELETION_NOT_PENDING));

    user.markDeletionPending(NOW);
    DeletionRequest pending =
        DeletionRequest.request(
            UUID.randomUUID(),
            user,
            DeletionMode.GRACE_PERIOD,
            NOW,
            NOW.plus(Duration.ofDays(7)),
            null);
    when(requests.findForUserForUpdate(7L, DeletionStatus.PENDING))
        .thenReturn(Optional.of(pending));
    s.cancelDeletion("a@example.test", "right", "203.0.113.7", "UA");
    assertThat(user.getStatus()).isEqualTo(UserStatus.ACTIVE);
    assertThat(pending.getStatus()).isEqualTo(DeletionStatus.CANCELLED);
    verify(publisher).publishEvent(new MailEvents.DeletionCancelledNotice("a@example.test"));
  }

  @Test
  void jobProcessesDueRequestsOneByOne() {
    DeletionService s = service(DeletionMode.GRACE_PERIOD);
    DeletionRequest due =
        DeletionRequest.request(
            UUID.randomUUID(),
            user,
            DeletionMode.GRACE_PERIOD,
            NOW.minus(Duration.ofDays(8)),
            NOW.minusSeconds(1),
            new byte[] {1, 2, 3, 4});
    when(requests.findDueForUpdateSkipLocked(eq(DeletionStatus.PENDING), eq(NOW), any()))
        .thenReturn(List.of(due))
        .thenReturn(List.of());
    assertThat(s.processOneDue()).isTrue();
    assertThat(due.getStatus()).isEqualTo(DeletionStatus.COMPLETED);
    assertThat(due.getUser()).isNull();
    verify(users).deleteByIdNow(7L);
    assertThat(s.processOneDue()).isFalse();
  }
}
