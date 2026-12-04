package com.theuns.optionchain.security.jwt;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.UserRepository;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;

/** Step 3.9: the 30 s ver cache with production settings (tests elsewhere use TTL 0). */
class TokenVersionValidatorTest {

  static final Instant NOW = Instant.parse("2026-11-29T10:00:00Z");
  UserRepository users = mock(UserRepository.class);
  User user = User.register(UUID.randomUUID(), "a@example.test", "a@example.test", "$h", NOW);

  Jwt token(int ver) {
    return Jwt.withTokenValue("t")
        .header("alg", "ES256")
        .subject(user.getPublicId().toString())
        .claim("ver", ver)
        .build();
  }

  @Test
  void aTokenIssuedAfterAVersionBumpIsAcceptedDespiteTheCachedOldVersion() {
    when(users.findByPublicId(user.getPublicId())).thenReturn(Optional.of(user));
    TokenVersionValidator validator = new TokenVersionValidator(users, Duration.ofSeconds(30));
    assertThat(validator.validate(token(0)).hasErrors()).isFalse(); // caches ver 0

    user.incrementTokenVersion(NOW); // password change / logout-all
    // Before the fix: the refreshed token (ver 1) was rejected for up to 30 s -> client signed out.
    assertThat(validator.validate(token(1)).hasErrors()).isFalse();
    // ... and the old token is now rejected immediately (the reload refreshed the cache).
    assertThat(validator.validate(token(0)).hasErrors()).isTrue();
  }

  @Test
  void aForgedFutureVersionIsStillRejected() {
    when(users.findByPublicId(user.getPublicId())).thenReturn(Optional.of(user));
    TokenVersionValidator validator = new TokenVersionValidator(users, Duration.ofSeconds(30));
    assertThat(validator.validate(token(5)).hasErrors()).isTrue();
  }
}
