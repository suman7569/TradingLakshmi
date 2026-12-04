package com.theuns.optionchain.service.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.theuns.optionchain.domain.RefreshToken;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.ConsentRepository;
import com.theuns.optionchain.repo.DeletionRequestRepository;
import com.theuns.optionchain.repo.EmailVerificationTokenRepository;
import com.theuns.optionchain.repo.PasswordResetTokenRepository;
import com.theuns.optionchain.repo.RefreshTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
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
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

class ExportServiceTest {

  static final Instant NOW = Instant.parse("2026-11-29T10:00:00Z");
  static final String HASH_A = "a".repeat(64);
  static final String HASH_B = "b".repeat(64);
  UserRepository users = mock(UserRepository.class);
  RefreshTokenRepository refreshTokens = mock(RefreshTokenRepository.class);
  SecurityEventRepository events = mock(SecurityEventRepository.class);
  ExportService service =
      new ExportService(
          users,
          mock(ConsentRepository.class),
          refreshTokens,
          events,
          mock(EmailVerificationTokenRepository.class),
          mock(PasswordResetTokenRepository.class),
          mock(DeletionRequestRepository.class),
          new RateLimiter(),
          TestAuthProperties.defaults(),
          Clock.fixed(NOW, ZoneOffset.UTC));

  @Test
  void needsARecentPasswordSignIn() {
    UUID id = UUID.randomUUID();
    for (Instant authTime : new Instant[] {null, NOW.minus(Duration.ofMinutes(6))}) {
      assertThatThrownBy(() -> service.export(id, authTime, "203.0.113.7"))
          .isInstanceOfSatisfying(
              ApiException.class,
              e -> assertThat(e.type()).isEqualTo(ProblemType.RECENT_AUTH_REQUIRED));
    }
    verify(users, never()).findByPublicId(any());
  }

  @Test
  void exportGroupsSessionsByFamilyAndNeverContainsSecrets() throws Exception {
    User user =
        User.register(
            UUID.randomUUID(), "a@example.test", "a@example.test", "$argon2id$SECRET", NOW);
    user.verifyEmail(NOW);
    ReflectionTestUtils.setField(user, "id", 7L);
    when(users.findByPublicId(user.getPublicId())).thenReturn(Optional.of(user));
    UUID family = UUID.randomUUID();
    RefreshToken first =
        RefreshToken.startFamily(
            user,
            family,
            HASH_A,
            NOW.minusSeconds(600),
            NOW.plusSeconds(600),
            NOW.plusSeconds(6000),
            "Chrome",
            new byte[] {(byte) 203, 0, 113, 7},
            "UA");
    RefreshToken second = first.rotate(HASH_B, NOW.minusSeconds(60), NOW.plusSeconds(600));
    when(refreshTokens.findAllForUser(7L)).thenReturn(List.of(first, second));

    ExportService.Export export =
        service.export(user.getPublicId(), NOW.minusSeconds(30), "203.0.113.7");
    assertThat(export.sessions()).hasSize(1);
    ExportService.SessionData s = export.sessions().get(0);
    assertThat(s.id()).isEqualTo(family);
    assertThat(s.createdAt()).isEqualTo(NOW.minusSeconds(600));
    assertThat(s.lastUsedAt()).isEqualTo(NOW.minusSeconds(60));
    assertThat(s.ip()).isEqualTo("203.0.113.7");

    String json =
        new ObjectMapper().registerModule(new JavaTimeModule()).writeValueAsString(export);
    assertThat(json).contains("a@example.test").doesNotContain("argon2", "SECRET", HASH_A, HASH_B);
    assertThat(export.account().email()).isEqualTo("a@example.test");
  }
}
