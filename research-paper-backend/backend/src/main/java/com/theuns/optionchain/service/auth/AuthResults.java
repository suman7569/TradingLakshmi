package com.theuns.optionchain.service.auth;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

/**
 * Outcomes of login and refresh. Returned (not thrown) so the transaction still commits the
 * security events, lockout notices and family revocations of a failed attempt; the controller maps
 * each outcome to its HTTP answer.
 */
public final class AuthResults {

  private AuthResults() {}

  /** A new access + refresh token pair. */
  public record Tokens(
      String accessToken,
      Instant accessTokenExpiresAt,
      String refreshToken,
      Instant refreshTokenExpiresAt,
      UUID userPublicId,
      String displayName,
      boolean emailVerified,
      boolean mfaEnabled) {

    @Override
    public String toString() {
      return "Tokens[user=" + userPublicId + ", tokens=<redacted>]";
    }
  }

  public sealed interface LoginResult
      permits LoginSuccess, InvalidCredentials, EmailNotVerified, DeletionPending, Locked {}

  public record LoginSuccess(Tokens tokens) implements LoginResult {}

  public record InvalidCredentials() implements LoginResult {}

  public record EmailNotVerified() implements LoginResult {}

  /** GRACE_PERIOD deletion pending: 403 account-deletion-pending, cancel path offered. */
  public record DeletionPending() implements LoginResult {}

  public record Locked(Duration retryAfter) implements LoginResult {}

  public sealed interface RefreshResult permits Refreshed, RefreshInvalid, RefreshReused {}

  public record Refreshed(Tokens tokens) implements RefreshResult {}

  public record RefreshInvalid() implements RefreshResult {}

  public record RefreshReused() implements RefreshResult {}
}
