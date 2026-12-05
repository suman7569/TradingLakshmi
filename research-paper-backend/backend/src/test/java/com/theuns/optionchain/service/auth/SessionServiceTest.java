package com.theuns.optionchain.service.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.theuns.optionchain.domain.RefreshToken;
import com.theuns.optionchain.domain.RevokeReason;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.email.MailEvents;
import com.theuns.optionchain.repo.RefreshTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.jwt.JwtService;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.service.auth.AuthResults.RefreshInvalid;
import com.theuns.optionchain.service.auth.AuthResults.RefreshReused;
import com.theuns.optionchain.service.auth.AuthResults.Refreshed;
import com.theuns.optionchain.service.auth.AuthResults.Tokens;
import com.theuns.optionchain.support.TestAuthProperties;
import java.time.Clock;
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

class SessionServiceTest {

  private static final Instant NOW = Instant.parse("2026-12-01T10:00:00Z");
  private static final String RAW = "rt_" + "A".repeat(43);
  private static final String HASH = "a".repeat(64);

  private final RefreshTokenRepository refreshTokens = mock(RefreshTokenRepository.class);
  private final UserRepository users = mock(UserRepository.class);
  private final SecurityEventRepository events = mock(SecurityEventRepository.class);
  private final RefreshTokens tokenCodec = mock(RefreshTokens.class);
  private final JwtService jwt = mock(JwtService.class);
  private final RateLimiter rateLimiter = mock(RateLimiter.class);
  private final ApplicationEventPublisher publisher = mock(ApplicationEventPublisher.class);
  private final PasswordEncoder passwordEncoder = mock(PasswordEncoder.class);
  private final PendingLinks pendingLinks = mock(PendingLinks.class);
  private SessionService service;

  @BeforeEach
  void setUp() {
    service =
        new SessionService(
            refreshTokens,
            users,
            events,
            tokenCodec,
            jwt,
            rateLimiter,
            publisher,
            TestAuthProperties.defaults(),
            Clock.fixed(NOW, ZoneOffset.UTC),
            passwordEncoder,
            pendingLinks);
  }

  @Test
  void startingASessionStoresOnlyTheTokenHash() {
    User user = user();
    JwtService.AccessToken access = new JwtService.AccessToken("access", NOW.plusSeconds(900));
    when(tokenCodec.newToken()).thenReturn(RAW);
    when(tokenCodec.hash(RAW)).thenReturn(HASH);
    when(refreshTokens.save(any(RefreshToken.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));
    when(jwt.issue(eq(user), eq(NOW), any(UUID.class))).thenReturn(access);

    Tokens result = service.startSession(user, "Chrome", null, "UA", NOW);

    assertThat(result.refreshToken()).isEqualTo(RAW);
    assertThat(result.refreshTokenExpiresAt()).isEqualTo(NOW.plusSeconds(7 * 24 * 60 * 60));
    ArgumentCaptor<RefreshToken> stored = ArgumentCaptor.forClass(RefreshToken.class);
    verify(refreshTokens).save(stored.capture());
    assertThat(stored.getValue().getTokenHash()).isEqualTo(HASH);
  }

  @Test
  void malformedAndUnknownRefreshTokensAreInvalidWithoutRotation() {
    when(tokenCodec.looksValid("bad")).thenReturn(false);
    assertThat(service.refresh("bad", "203.0.113.1")).isEqualTo(new RefreshInvalid());

    when(tokenCodec.looksValid(RAW)).thenReturn(true);
    when(tokenCodec.hash(RAW)).thenReturn(HASH);
    when(refreshTokens.findByTokenHashForUpdate(HASH)).thenReturn(Optional.empty());
    assertThat(service.refresh(RAW, "203.0.113.1")).isEqualTo(new RefreshInvalid());
    verify(refreshTokens, never()).save(any(RefreshToken.class));
  }

  @Test
  void expiredRefreshTokenIsRejectedWithoutRotation() {
    User user = user();
    UUID familyId = UUID.randomUUID();
    RefreshToken expired =
        RefreshToken.startFamily(
            user, familyId, HASH, NOW.minusSeconds(60), NOW, NOW.plusSeconds(60), null, null, null);
    when(tokenCodec.looksValid(RAW)).thenReturn(true);
    when(tokenCodec.hash(RAW)).thenReturn(HASH);
    when(refreshTokens.findByTokenHashForUpdate(HASH)).thenReturn(Optional.of(expired));

    assertThat(service.refresh(RAW, "203.0.113.1")).isEqualTo(new RefreshInvalid());
    verify(refreshTokens, never()).save(any(RefreshToken.class));
  }

  @Test
  void refreshReuseRevokesTheFamilyAndPublishesANotice() {
    UUID familyId = UUID.randomUUID();
    User user = mock(User.class);
    when(user.getId()).thenReturn(7L);
    when(user.getEmail()).thenReturn("user@example.test");
    RefreshToken rotated = mock(RefreshToken.class);
    when(rotated.getRotatedAt()).thenReturn(NOW.minusSeconds(1));
    when(rotated.getUser()).thenReturn(user);
    when(rotated.getFamilyId()).thenReturn(familyId);
    when(tokenCodec.looksValid(RAW)).thenReturn(true);
    when(tokenCodec.hash(RAW)).thenReturn(HASH);
    when(refreshTokens.findByTokenHashForUpdate(HASH)).thenReturn(Optional.of(rotated));
    when(refreshTokens.revokeFamily(familyId, RevokeReason.REUSE, NOW)).thenReturn(1);
    when(users.getReferenceById(7L)).thenReturn(user);

    assertThat(service.refresh(RAW, "203.0.113.1")).isEqualTo(new RefreshReused());

    verify(events)
        .save(
            org.mockito.ArgumentMatchers.argThat(
                (SecurityEvent event) -> event.getType() == SecurityEventType.REFRESH_TOKEN_REUSE));
    verify(publisher).publishEvent(new MailEvents.SessionRevokedNotice("user@example.test"));
  }

  @Test
  void validRefreshRotatesInTheSameFamilyAndPreservesOriginalAuthenticationTime() {
    User user = user();
    UUID familyId = UUID.randomUUID();
    Instant authenticatedAt = NOW.minusSeconds(300);
    RefreshToken current =
        RefreshToken.startFamily(
            user,
            familyId,
            HASH,
            authenticatedAt,
            NOW.plusSeconds(600),
            NOW.plusSeconds(3_600),
            "Chrome",
            null,
            "UA");
    RefreshToken next = mock(RefreshToken.class);
    when(next.getExpiresAt()).thenReturn(NOW.plusSeconds(600));
    JwtService.AccessToken access = new JwtService.AccessToken("new-access", NOW.plusSeconds(900));
    when(tokenCodec.looksValid(RAW)).thenReturn(true);
    String nextRaw = "rt_" + "B".repeat(43);
    when(tokenCodec.hash(RAW)).thenReturn(HASH);
    when(tokenCodec.hash(nextRaw)).thenReturn("b".repeat(64));
    when(tokenCodec.newToken()).thenReturn(nextRaw);
    when(refreshTokens.findByTokenHashForUpdate(HASH)).thenReturn(Optional.of(current));
    when(refreshTokens.save(any(RefreshToken.class))).thenReturn(next);
    when(refreshTokens.familyStartedAt(familyId)).thenReturn(authenticatedAt);
    when(jwt.issue(eq(user), eq(authenticatedAt), eq(familyId))).thenReturn(access);

    var result = service.refresh(RAW, "203.0.113.1");

    assertThat(result)
        .isEqualTo(
            new Refreshed(
                new Tokens(
                    "new-access",
                    access.expiresAt(),
                    nextRaw,
                    next.getExpiresAt(),
                    user.getPublicId(),
                    null,
                    true,
                    false)));
    verify(refreshTokens).save(any(RefreshToken.class));
  }

  @Test
  void logoutAllInvalidatesEveryFamilyAndIncrementsTheUserTokenVersion() {
    UUID publicId = UUID.randomUUID();
    User user = mock(User.class);
    when(user.getId()).thenReturn(7L);
    when(users.findByPublicId(publicId)).thenReturn(Optional.of(user));
    when(users.findById(7L)).thenReturn(Optional.of(user));

    service.logoutAll(publicId);

    verify(refreshTokens).revokeAllForUser(7L, RevokeReason.LOGOUT_ALL, NOW);
    verify(pendingLinks).invalidateAll(7L, NOW);
    verify(user).incrementTokenVersion(NOW);
    verify(events)
        .save(
            org.mockito.ArgumentMatchers.argThat(
                (SecurityEvent event) -> event.getType() == SecurityEventType.LOGOUT_ALL));
  }

  @Test
  void listingSessionsReturnsEmptyForUnknownUsersAndMarksTheCurrentFamily() {
    UUID publicId = UUID.randomUUID();
    UUID familyId = UUID.randomUUID();
    when(users.findByPublicId(publicId)).thenReturn(Optional.empty());
    assertThat(service.listSessions(publicId, familyId)).isEmpty();
    verify(refreshTokens, never()).findActiveForUser(any(), any());

    User user = user();
    when(users.findByPublicId(publicId)).thenReturn(Optional.of(user));
    RefreshToken active =
        RefreshToken.startFamily(
            user,
            familyId,
            HASH,
            NOW,
            NOW.plusSeconds(600),
            NOW.plusSeconds(3_600),
            "Chrome",
            null,
            "UA");
    Instant familyStart = NOW.minusSeconds(60);
    when(refreshTokens.familyStartsForUser(user.getId()))
        .thenReturn(List.<Object[]>of(new Object[] {familyId, familyStart}));
    when(refreshTokens.findActiveForUser(user.getId(), NOW)).thenReturn(List.of(active));

    assertThat(service.listSessions(publicId, familyId))
        .containsExactly(
            new SessionService.SessionView(
                familyId, "Chrome", familyStart, NOW, active.getExpiresAt(), true));
  }

  @Test
  void reauthenticationRequiresTheUsersCurrentPassword() {
    UUID publicId = UUID.randomUUID();
    UUID sessionId = UUID.randomUUID();
    User user = user();
    JwtService.AccessToken access = new JwtService.AccessToken("reauthenticated", NOW);
    when(users.findByPublicId(publicId)).thenReturn(Optional.of(user));
    when(passwordEncoder.matches("correct", "$hash")).thenReturn(true);
    when(passwordEncoder.matches("wrong", "$hash")).thenReturn(false);
    when(jwt.issue(user, NOW, sessionId)).thenReturn(access);

    assertThat(service.reauthenticate(publicId, sessionId, "wrong")).isEmpty();
    assertThat(service.reauthenticate(publicId, sessionId, "correct")).contains(access);
    verify(jwt).issue(user, NOW, sessionId);
  }

  private static User user() {
    User user =
        User.register(UUID.randomUUID(), "user@example.test", "user@example.test", "$hash", NOW);
    user.verifyEmail(NOW);
    return user;
  }
}
