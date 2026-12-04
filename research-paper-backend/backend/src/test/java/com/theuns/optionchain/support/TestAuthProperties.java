package com.theuns.optionchain.support;

import com.theuns.optionchain.config.AuthProperties;
import java.time.Duration;
import java.util.List;

/** AuthProperties with the application.yml defaults, for unit tests without a Spring context. */
public final class TestAuthProperties {

  private TestAuthProperties() {}

  public static AuthProperties defaults() {
    return withLimits(5, 3);
  }

  public static AuthProperties withLimits(int registerPerIp, int perEmail) {
    return new AuthProperties(
        new AuthProperties.Argon2(16, 32, 1, 19456, 2),
        new AuthProperties.Password(12, 128, "classpath:security/common-passwords.txt"),
        new AuthProperties.EmailToken(
            Duration.ofHours(24), Duration.ofHours(1), Duration.ofHours(24)),
        new AuthProperties.RateLimits(
            new AuthProperties.Limit(registerPerIp, Duration.ofHours(1)),
            new AuthProperties.Limit(perEmail, Duration.ofHours(1)),
            new AuthProperties.Limit(10, Duration.ofHours(1)),
            new AuthProperties.Limit(20, Duration.ofHours(1)),
            new AuthProperties.Limit(1000, Duration.ofMinutes(1)),
            new AuthProperties.Limit(1000, Duration.ofMinutes(1)),
            new AuthProperties.Limit(1000, Duration.ofMinutes(1)),
            new AuthProperties.Limit(10, Duration.ofHours(1)),
            new AuthProperties.Limit(20, Duration.ofHours(1)),
            new AuthProperties.Limit(10, Duration.ofHours(1)),
            new AuthProperties.Limit(5, Duration.ofHours(1)),
            new AuthProperties.Limit(20, Duration.ofHours(1)),
            new AuthProperties.Limit(1, Duration.ofHours(1)),
            new AuthProperties.Limit(10, Duration.ofHours(1)),
            new AuthProperties.Limit(5, Duration.ofHours(1)),
            new AuthProperties.Limit(120, Duration.ofMinutes(1))),
        accessToken(Duration.ofMinutes(15), Duration.ofSeconds(30)),
        new AuthProperties.RefreshToken(Duration.ofDays(7), Duration.ofDays(30), 20),
        new AuthProperties.Lockout(
            5,
            List.of(
                Duration.ofMinutes(1),
                Duration.ofMinutes(5),
                Duration.ofMinutes(15),
                Duration.ofHours(1)),
            Duration.ofHours(24)),
        new AuthProperties.Deletion(
            com.theuns.optionchain.domain.DeletionMode.GRACE_PERIOD,
            Duration.ofDays(7),
            false,
            Duration.ofMinutes(5),
            50),
        Duration.ofMinutes(5),
        List.of());
  }

  public static AuthProperties.AccessToken accessToken(Duration ttl, Duration skew) {
    return new AuthProperties.AccessToken(
        ttl, "optionchain-extension", skew, null, null, true, Duration.ZERO);
  }
}
