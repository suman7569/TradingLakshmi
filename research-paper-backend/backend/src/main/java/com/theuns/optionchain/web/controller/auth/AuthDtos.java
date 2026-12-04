package com.theuns.optionchain.web.controller.auth;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** Request/response DTOs for the public auth endpoints (API_CONTRACTS 2; unknown fields -> 400). */
public final class AuthDtos {

  private AuthDtos() {}

  /** AUTH_DESIGN 2. Password length/policy is checked by PasswordPolicy (code points, NFKC). */
  public record RegisterRequest(
      @NotBlank @Size(max = 254) @Email @Pattern(regexp = "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")
          String email,
      @NotNull @Size(max = 1024) String password,
      @Size(min = 1, max = 64) @Pattern(regexp = "^[^\\p{Cntrl}]*$") String displayName,
      @NotBlank @Size(max = 32) String acceptedTermsVersion,
      @NotBlank @Size(max = 32) String acceptedPrivacyVersion) {

    @Override
    public String toString() {
      return "RegisterRequest[email=" + email + ", password=<redacted>]";
    }
  }

  public record VerifyEmailRequest(@NotBlank @Size(max = 64) String token) {
    @Override
    public String toString() {
      return "VerifyEmailRequest[token=<redacted>]";
    }
  }

  public record ResendVerificationRequest(@NotBlank @Size(max = 254) @Email String email) {}

  /** AUTH_DESIGN 4. deviceLabel: coarse browser/OS text from the extension, max 80. */
  public record LoginRequest(
      @NotBlank @Size(max = 254) String email,
      @NotNull @Size(max = 1024) String password,
      @Size(max = 80) @Pattern(regexp = "^[^\\p{Cntrl}]*$") String deviceLabel) {
    @Override
    public String toString() {
      return "LoginRequest[email=" + email + ", password=<redacted>]";
    }
  }

  /** Body of /auth/refresh and /auth/logout (the refresh token is never in a URL). */
  public record RefreshRequest(@NotBlank @Size(max = 64) String refreshToken) {
    @Override
    public String toString() {
      return "RefreshRequest[refreshToken=<redacted>]";
    }
  }

  /** AUTH_DESIGN 5 token response. */
  public record TokenResponse(
      String accessToken,
      java.time.Instant accessTokenExpiresAt,
      String refreshToken,
      java.time.Instant refreshTokenExpiresAt,
      String tokenType,
      UserSummary user) {
    @Override
    public String toString() {
      return "TokenResponse[user=" + user + ", tokens=<redacted>]";
    }
  }

  public record UserSummary(
      java.util.UUID id, String displayName, boolean emailVerified, boolean mfaEnabled) {}

  /** GET /me (API_CONTRACTS): never internal ids, never the password hash. */
  public record MeResponse(
      java.util.UUID id,
      String email,
      String displayName,
      boolean emailVerified,
      boolean mfaEnabled,
      java.time.Instant createdAt,
      java.util.List<String> linkedProviders) {}

  /** Step 3.4: forgot-password (same shape as resend). */
  public record ForgotPasswordRequest(@NotBlank @Size(max = 254) @Email String email) {}

  public record ResetPasswordRequest(
      @NotBlank @Size(max = 64) String token, @NotNull @Size(max = 1024) String newPassword) {
    @Override
    public String toString() {
      return "ResetPasswordRequest[token=<redacted>, newPassword=<redacted>]";
    }
  }

  public record ChangePasswordRequest(
      @NotNull @Size(max = 1024) String currentPassword,
      @NotNull @Size(max = 1024) String newPassword) {
    @Override
    public String toString() {
      return "ChangePasswordRequest[<redacted>]";
    }
  }

  public record ChangeEmailRequest(
      @NotBlank @Size(max = 254) @Email @Pattern(regexp = "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")
          String newEmail,
      @NotNull @Size(max = 1024) String currentPassword) {
    @Override
    public String toString() {
      return "ChangeEmailRequest[newEmail=" + newEmail + ", currentPassword=<redacted>]";
    }
  }

  public record ConfirmEmailChangeRequest(@NotBlank @Size(max = 64) String token) {
    @Override
    public String toString() {
      return "ConfirmEmailChangeRequest[token=<redacted>]";
    }
  }

  /** Step 3.5: POST /auth/reauth (U-27). */
  public record ReauthRequest(@NotNull @Size(max = 1024) String currentPassword) {
    @Override
    public String toString() {
      return "ReauthRequest[<redacted>]";
    }
  }

  /** A new access token for the same session (the refresh token is unchanged). */
  public record AccessTokenResponse(
      String accessToken, java.time.Instant accessTokenExpiresAt, String tokenType) {
    @Override
    public String toString() {
      return "AccessTokenResponse[accessToken=<redacted>]";
    }
  }

  /** POST /auth/cancel-deletion (public; GRACE_PERIOD only). */
  public record CancelDeletionRequest(
      @NotBlank @Size(max = 254) String email, @NotNull @Size(max = 1024) String password) {
    @Override
    public String toString() {
      return "CancelDeletionRequest[email=" + email + ", password=<redacted>]";
    }
  }

  /** Same body for every register/resend outcome (no enumeration). */
  public record StatusResponse(String status) {
    public static final StatusResponse CHECK_EMAIL = new StatusResponse("CHECK_EMAIL");
    public static final StatusResponse VERIFIED = new StatusResponse("VERIFIED");
    public static final StatusResponse EMAIL_CHANGED = new StatusResponse("EMAIL_CHANGED");
    public static final StatusResponse DELETION_CANCELLED =
        new StatusResponse("DELETION_CANCELLED");
  }
}
