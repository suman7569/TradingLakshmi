package com.theuns.optionchain.config;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/**
 * Auth settings (AUTH_DESIGN 0, 12). Defaults live in application.yml; every value can be
 * overridden per environment (A5: no hard-coded policy numbers).
 */
@Validated
@ConfigurationProperties(prefix = "app.auth")
public record AuthProperties(
    @NotNull @Valid Argon2 argon2,
    @NotNull @Valid Password password,
    @NotNull @Valid EmailToken emailToken,
    @NotNull @Valid RateLimits rateLimits,
    @NotNull @Valid AccessToken accessToken,
    @NotNull @Valid RefreshToken refreshToken,
    @NotNull @Valid Lockout lockout,
    @NotNull @Valid Deletion deletion,
    /* Sensitive reads (export) need a password authentication this recent (auth_time). */
    @NotNull Duration recentAuthWindow,
    /* Proxies whose X-Forwarded-For is trusted for the client IP; empty = socket address. */
    @NotNull List<String> trustedProxies) {

  /** Argon2id (OWASP minimum m=19 MiB, t=2, p=1 - AUTH_DESIGN 0). */
  public record Argon2(
      @Min(16) int saltLength,
      @Min(32) int hashLength,
      @Min(1) int parallelism,
      @Min(19456) int memoryKib,
      @Min(2) int iterations) {}

  public record Password(
      @Min(12) int minLength, @Min(64) @Max(1024) int maxLength, @NotBlank String denyList) {}

  public record EmailToken(
      @NotNull Duration verifyTtl, @NotNull Duration resetTtl, @NotNull Duration emailChangeTtl) {}

  /**
   * Access JWT (AUTH_DESIGN 5.1, ADR-007). {@code keys} = JWK set JSON (EC P-256, with private
   * parts) from JWT_KEYS; {@code activeKid} signs, the others only verify (rotation, RUNBOOK).
   * {@code ephemeralKeyAllowed} lets local/test start with a generated throw-away key - never prod.
   */
  public record AccessToken(
      @NotNull Duration ttl,
      @NotBlank String audience,
      @NotNull Duration clockSkew,
      String keys,
      String activeKid,
      boolean ephemeralKeyAllowed,
      /* How long a user's token_version is cached for the 'ver' check (0 = always read). */
      @NotNull Duration versionCacheTtl) {}

  /** Opaque refresh tokens (AUTH_DESIGN 5.3). */
  public record RefreshToken(
      @NotNull Duration idleTimeout, @NotNull Duration absoluteLifetime, @Min(1) int familyLimit) {}

  /** Progressive lockout per normalised email (AUTH_DESIGN 4). */
  public record Lockout(
      @Min(1) int freeAttempts,
      @NotEmpty List<@NotNull Duration> steps,
      @NotNull Duration window) {}

  /** "count per period" limits, e.g. register per IP 5 / PT1H. */
  public record RateLimits(
      @NotNull @Valid Limit registerPerIp,
      @NotNull @Valid Limit perEmail,
      @NotNull @Valid Limit resendPerIp,
      @NotNull @Valid Limit verifyPerIp,
      @NotNull @Valid Limit loginPerIp,
      @NotNull @Valid Limit refreshPerIp,
      @NotNull @Valid Limit refreshPerFamily,
      @NotNull @Valid Limit forgotPerIp,
      @NotNull @Valid Limit resetPerIp,
      @NotNull @Valid Limit changePasswordPerUser,
      @NotNull @Valid Limit changeEmailPerUser,
      @NotNull @Valid Limit confirmEmailPerIp,
      @NotNull @Valid Limit exportPerUser,
      @NotNull @Valid Limit reauthPerUser,
      @NotNull @Valid Limit deletePerUser,
      @NotNull @Valid Limit sessionsPerUser) {}

  /**
   * Account deletion (AUTH_DESIGN 10; D4 resolved: GRACE_PERIOD, 7 days). The job runs every
   * jobDelay when jobEnabled (off in tests - they call it directly).
   */
  public record Deletion(
      @NotNull com.theuns.optionchain.domain.DeletionMode mode,
      @NotNull Duration gracePeriod,
      boolean jobEnabled,
      @NotNull Duration jobDelay,
      @Min(1) int jobBatchSize) {}

  public record Limit(@Min(1) int capacity, @NotNull Duration period) {}
}
