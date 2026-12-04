package com.theuns.optionchain.security.jwt;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.UserRepository;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.Jwt;

/**
 * AUTH_DESIGN 5.1: the token's {@code ver} must equal the user's current token_version, so
 * logout-all / password change / reset stop old access tokens within the cache window. A token for
 * a user that no longer exists is invalid.
 */
public class TokenVersionValidator implements OAuth2TokenValidator<Jwt> {

  private static final OAuth2Error STALE =
      new OAuth2Error("invalid_token", "Token version is no longer valid", null);

  private final UserRepository users;
  private final Cache<UUID, Optional<Integer>> cache;
  private final boolean caching;

  public TokenVersionValidator(UserRepository users, Duration cacheTtl) {
    this.users = users;
    this.caching = !cacheTtl.isZero();
    this.cache =
        Caffeine.newBuilder()
            .maximumSize(50_000)
            .expireAfterWrite(caching ? cacheTtl : Duration.ofMillis(1))
            .build();
  }

  @Override
  public OAuth2TokenValidatorResult validate(Jwt jwt) {
    Object ver = jwt.getClaim("ver");
    UUID subject;
    try {
      subject = UUID.fromString(jwt.getSubject());
    } catch (IllegalArgumentException | NullPointerException e) {
      return OAuth2TokenValidatorResult.failure(STALE);
    }
    if (!(ver instanceof Number tokenVersion)) {
      return OAuth2TokenValidatorResult.failure(STALE);
    }
    Optional<Integer> current = caching ? cache.get(subject, this::load) : load(subject);
    // Step 3.9: a token newer than the cached version was issued after a version bump (password
    // change -> refresh). Reload instead of rejecting it for the rest of the cache window - which
    // made the client's single retry fail and signed the user out.
    if (caching && current.isPresent() && tokenVersion.intValue() > current.get()) {
      cache.invalidate(subject);
      current = cache.get(subject, this::load);
    }
    return current.isPresent() && current.get() == tokenVersion.intValue()
        ? OAuth2TokenValidatorResult.success()
        : OAuth2TokenValidatorResult.failure(STALE);
  }

  private Optional<Integer> load(UUID publicId) {
    return users.findByPublicId(publicId).map(User::getTokenVersion);
  }
}
