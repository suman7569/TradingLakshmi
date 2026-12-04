package com.theuns.optionchain.service.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.email.MailEvents;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.service.auth.AuthResults.EmailNotVerified;
import com.theuns.optionchain.service.auth.AuthResults.InvalidCredentials;
import com.theuns.optionchain.service.auth.AuthResults.Locked;
import com.theuns.optionchain.service.auth.AuthResults.LoginSuccess;
import com.theuns.optionchain.support.TestAuthProperties;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;

class LoginServiceTest {

  static final Instant NOW = Instant.parse("2026-11-29T10:00:00Z");
  UserRepository users = mock(UserRepository.class);
  SecurityEventRepository events = mock(SecurityEventRepository.class);
  PasswordEncoder encoder = mock(PasswordEncoder.class);
  SessionService sessions = mock(SessionService.class);
  ApplicationEventPublisher publisher = mock(ApplicationEventPublisher.class);
  LockoutService lockout;
  LoginService service;
  User user;

  @BeforeEach
  void setUp() {
    when(encoder.encode(anyString())).thenReturn("$dummy");
    Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    lockout = new LockoutService(TestAuthProperties.defaults(), clock);
    service =
        new LoginService(
            users,
            events,
            encoder,
            lockout,
            sessions,
            new RateLimiter(),
            publisher,
            TestAuthProperties.defaults(),
            clock);
    user = User.register(UUID.randomUUID(), "a@example.test", "a@example.test", "$real", NOW);
    user.verifyEmail(NOW);
    when(users.findByEmailNormalized("a@example.test")).thenReturn(Optional.of(user));
    when(users.findByEmailNormalized("nobody@example.test")).thenReturn(Optional.empty());
  }

  LoginService.LoginCommand cmd(String email, String password) {
    return new LoginService.LoginCommand(email, password, "Chrome on Linux", "203.0.113.7", "UA");
  }

  @Test
  void unknownEmailAndWrongPasswordGiveTheSameResultAfterExactlyOneArgon2Check() {
    when(encoder.matches(anyString(), anyString())).thenReturn(false);
    assertThat(service.login(cmd("nobody@example.test", "pw")))
        .isInstanceOf(InvalidCredentials.class);
    verify(encoder).matches("pw", "$dummy"); // dummy hash: same cost as a real check
    assertThat(service.login(cmd("a@example.test", "pw"))).isInstanceOf(InvalidCredentials.class);
    verify(encoder).matches("pw", "$real");
    verify(encoder, times(2)).matches(anyString(), anyString());
    // LOGIN_FAILED only for a real account (events need a user row)
    verify(events, times(1)).save(any(SecurityEvent.class));
  }

  @Test
  void fifthFailureLocksWithOneEventAndOneNoticeThenLockedForEveryone() {
    when(encoder.matches(anyString(), anyString())).thenReturn(false);
    for (int i = 0; i < 5; i++) {
      service.login(cmd("A@Example.test", "wrong"));
    }
    ArgumentCaptor<SecurityEvent> saved = ArgumentCaptor.forClass(SecurityEvent.class);
    verify(events, times(6)).save(saved.capture()); // 5 LOGIN_FAILED + 1 ACCOUNT_LOCKED_TEMPORARILY
    assertThat(saved.getAllValues())
        .extracting(SecurityEvent::getType)
        .containsOnlyOnce(SecurityEventType.ACCOUNT_LOCKED_TEMPORARILY);
    verify(publisher, times(1)).publishEvent(new MailEvents.AccountLockedNotice("a@example.test"));
    when(encoder.matches(anyString(), anyString())).thenReturn(true);
    assertThat(service.login(cmd("a@example.test", "right")))
        .isInstanceOf(Locked.class); // even the right password waits
  }

  @Test
  void unverifiedEmailIsReportedOnlyAfterTheRightPassword() {
    User pending = User.register(UUID.randomUUID(), "p@example.test", "p@example.test", "$p", NOW);
    when(users.findByEmailNormalized("p@example.test")).thenReturn(Optional.of(pending));
    when(encoder.matches("wrong", "$p")).thenReturn(false);
    when(encoder.matches("right", "$p")).thenReturn(true);
    assertThat(service.login(cmd("p@example.test", "wrong")))
        .isInstanceOf(InvalidCredentials.class);
    assertThat(service.login(cmd("p@example.test", "right"))).isInstanceOf(EmailNotVerified.class);
    verify(sessions, never()).startSession(any(), any(), any(), any(), any());
  }

  @Test
  void successStartsASessionWritesAnEventAndResetsTheCounter() {
    when(encoder.matches("right", "$real")).thenReturn(true);
    when(encoder.matches("wrong", "$real")).thenReturn(false);
    AuthResults.Tokens tokens =
        new AuthResults.Tokens("at", NOW, "rt", NOW, user.getPublicId(), null, true, false);
    when(sessions.startSession(eq(user), eq("Chrome on Linux"), any(), eq("UA"), eq(NOW)))
        .thenReturn(tokens);
    for (int i = 0; i < 4; i++) {
      service.login(cmd("a@example.test", "wrong"));
    }
    assertThat(service.login(cmd("a@example.test", "right"))).isEqualTo(new LoginSuccess(tokens));
    service.login(cmd("a@example.test", "wrong")); // counter was reset: this is failure 1, no lock
    assertThat(lockout.currentWait("a@example.test")).isEmpty();
  }

  @Test
  void pendingDeletionIsReportedOnlyAfterTheRightPasswordAndStartsNoSession() {
    user.markDeletionPending(NOW);
    when(encoder.matches("right", "$real")).thenReturn(true);
    when(encoder.matches("wrong", "$real")).thenReturn(false);
    assertThat(service.login(cmd("a@example.test", "wrong")))
        .isInstanceOf(InvalidCredentials.class);
    assertThat(service.login(cmd("a@example.test", "right")))
        .isInstanceOf(AuthResults.DeletionPending.class);
    verify(sessions, never()).startSession(any(), any(), any(), any(), any());
  }
}
