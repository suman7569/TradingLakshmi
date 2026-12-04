package com.theuns.optionchain.web.problem;

import org.springframework.http.HttpStatus;

/**
 * Stable problem-type catalogue (API_CONTRACTS 3). The slug is a contract with the extension: never
 * renamed or removed, only added. {@code type} URI = {@code <app.api-base-url>/problems/<slug>}.
 */
public enum ProblemType {
  VALIDATION_FAILED("validation-failed", HttpStatus.BAD_REQUEST, "Validation failed"),
  TOKEN_INVALID("token-invalid", HttpStatus.BAD_REQUEST, "Token invalid or expired"),
  MFA_INVALID("mfa-invalid", HttpStatus.BAD_REQUEST, "Invalid verification code"),
  UNAUTHORIZED("unauthorized", HttpStatus.UNAUTHORIZED, "Authentication required"),
  INVALID_CREDENTIALS("invalid-credentials", HttpStatus.UNAUTHORIZED, "Invalid credentials"),
  MFA_CHALLENGE_EXPIRED(
      "mfa-challenge-expired", HttpStatus.UNAUTHORIZED, "Verification challenge expired"),
  GOOGLE_TOKEN_INVALID("google-token-invalid", HttpStatus.UNAUTHORIZED, "Google sign-in failed"),
  REFRESH_TOKEN_INVALID(
      "refresh-token-invalid", HttpStatus.UNAUTHORIZED, "Refresh token invalid or expired"),
  REFRESH_TOKEN_REUSED("refresh-token-reused", HttpStatus.UNAUTHORIZED, "Refresh token reused"),
  EMAIL_NOT_VERIFIED("email-not-verified", HttpStatus.FORBIDDEN, "Email not verified"),
  ACCOUNT_DELETION_PENDING(
      "account-deletion-pending", HttpStatus.FORBIDDEN, "Account deletion pending"),
  RECENT_AUTH_REQUIRED(
      "recent-auth-required", HttpStatus.FORBIDDEN, "Recent authentication required"),
  /** Added in Step 2.4: authenticated but not allowed (e.g. a denied route). */
  FORBIDDEN("forbidden", HttpStatus.FORBIDDEN, "Forbidden"),
  NOT_FOUND("not-found", HttpStatus.NOT_FOUND, "Not found"),
  /** Added in Step 2.4. */
  METHOD_NOT_ALLOWED("method-not-allowed", HttpStatus.METHOD_NOT_ALLOWED, "Method not allowed"),
  /** Added in Step 2.4. */
  NOT_ACCEPTABLE("not-acceptable", HttpStatus.NOT_ACCEPTABLE, "Not acceptable"),
  CONSENT_VERSION_OUTDATED(
      "consent-version-outdated", HttpStatus.CONFLICT, "Consent version outdated"),
  ACCOUNT_LINK_REQUIRED("account-link-required", HttpStatus.CONFLICT, "Account link required"),
  EMAIL_UNAVAILABLE("email-unavailable", HttpStatus.CONFLICT, "Email unavailable"),
  MFA_ALREADY_ENABLED("mfa-already-enabled", HttpStatus.CONFLICT, "Two-factor already enabled"),
  ALREADY_LINKED("already-linked", HttpStatus.CONFLICT, "Already linked"),
  LAST_SIGN_IN_METHOD("last-sign-in-method", HttpStatus.CONFLICT, "Last sign-in method"),
  DELETION_NOT_PENDING("deletion-not-pending", HttpStatus.CONFLICT, "No deletion pending"),
  VERSION_CONFLICT("version-conflict", HttpStatus.CONFLICT, "Version conflict"),
  PAYLOAD_TOO_LARGE("payload-too-large", HttpStatus.PAYLOAD_TOO_LARGE, "Payload too large"),
  UNSUPPORTED_MEDIA_TYPE(
      "unsupported-media-type", HttpStatus.UNSUPPORTED_MEDIA_TYPE, "Unsupported media type"),
  LIMIT_REACHED("limit-reached", HttpStatus.UNPROCESSABLE_ENTITY, "Limit reached"),
  RATE_LIMITED("rate-limited", HttpStatus.TOO_MANY_REQUESTS, "Too many requests"),
  INTERNAL_ERROR("internal-error", HttpStatus.INTERNAL_SERVER_ERROR, "Internal error");

  private final String slug;
  private final HttpStatus status;
  private final String title;

  ProblemType(String slug, HttpStatus status, String title) {
    this.slug = slug;
    this.status = status;
    this.title = title;
  }

  public String slug() {
    return slug;
  }

  public HttpStatus status() {
    return status;
  }

  public String title() {
    return title;
  }

  /** Generic problem for a framework-produced status (no business meaning attached). */
  public static ProblemType forStatus(int status) {
    return switch (status) {
      case 400 -> VALIDATION_FAILED;
      case 401 -> UNAUTHORIZED;
      case 403 -> FORBIDDEN;
      case 404 -> NOT_FOUND;
      case 405 -> METHOD_NOT_ALLOWED;
      case 406 -> NOT_ACCEPTABLE;
      case 413 -> PAYLOAD_TOO_LARGE;
      case 415 -> UNSUPPORTED_MEDIA_TYPE;
      case 429 -> RATE_LIMITED;
      default -> INTERNAL_ERROR;
    };
  }
}
