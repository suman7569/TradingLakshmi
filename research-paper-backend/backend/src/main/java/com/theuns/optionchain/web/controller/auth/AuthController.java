package com.theuns.optionchain.web.controller.auth;

import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.security.ratelimit.RateLimitExceededException;
import com.theuns.optionchain.service.account.DeletionService;
import com.theuns.optionchain.service.auth.AuthResults;
import com.theuns.optionchain.service.auth.AuthResults.EmailNotVerified;
import com.theuns.optionchain.service.auth.AuthResults.InvalidCredentials;
import com.theuns.optionchain.service.auth.AuthResults.Locked;
import com.theuns.optionchain.service.auth.AuthResults.LoginResult;
import com.theuns.optionchain.service.auth.AuthResults.LoginSuccess;
import com.theuns.optionchain.service.auth.AuthResults.RefreshInvalid;
import com.theuns.optionchain.service.auth.AuthResults.RefreshResult;
import com.theuns.optionchain.service.auth.AuthResults.RefreshReused;
import com.theuns.optionchain.service.auth.AuthResults.Refreshed;
import com.theuns.optionchain.service.auth.EmailVerificationService;
import com.theuns.optionchain.service.auth.LoginService;
import com.theuns.optionchain.service.auth.PasswordResetService;
import com.theuns.optionchain.service.auth.RegisterCommand;
import com.theuns.optionchain.service.auth.RegistrationService;
import com.theuns.optionchain.service.auth.SessionService;
import com.theuns.optionchain.web.controller.auth.AuthDtos.ForgotPasswordRequest;
import com.theuns.optionchain.web.controller.auth.AuthDtos.LoginRequest;
import com.theuns.optionchain.web.controller.auth.AuthDtos.RefreshRequest;
import com.theuns.optionchain.web.controller.auth.AuthDtos.RegisterRequest;
import com.theuns.optionchain.web.controller.auth.AuthDtos.ResendVerificationRequest;
import com.theuns.optionchain.web.controller.auth.AuthDtos.ResetPasswordRequest;
import com.theuns.optionchain.web.controller.auth.AuthDtos.StatusResponse;
import com.theuns.optionchain.web.controller.auth.AuthDtos.TokenResponse;
import com.theuns.optionchain.web.controller.auth.AuthDtos.UserSummary;
import com.theuns.optionchain.web.controller.auth.AuthDtos.VerifyEmailRequest;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemType;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Auth endpoints (AUTH_DESIGN 2-5, 14): register, verify, login, refresh, logout, reset. */
@RestController
@RequestMapping(path = "/api/v1/auth", produces = MediaType.APPLICATION_JSON_VALUE)
public class AuthController {

  private final RegistrationService registration;
  private final EmailVerificationService verification;
  private final LoginService login;
  private final SessionService sessions;
  private final PasswordResetService passwordReset;
  private final DeletionService deletions;
  private final ClientIpResolver clientIp;

  public AuthController(
      RegistrationService registration,
      EmailVerificationService verification,
      LoginService login,
      SessionService sessions,
      PasswordResetService passwordReset,
      DeletionService deletions,
      ClientIpResolver clientIp) {
    this.registration = registration;
    this.verification = verification;
    this.login = login;
    this.sessions = sessions;
    this.passwordReset = passwordReset;
    this.deletions = deletions;
    this.clientIp = clientIp;
  }

  /** AUTH_DESIGN 4: one identical 401 for unknown email and wrong password. */
  @PostMapping(path = "/login", consumes = MediaType.APPLICATION_JSON_VALUE)
  public TokenResponse login(@Valid @RequestBody LoginRequest body, HttpServletRequest request) {
    LoginResult result =
        login.login(
            new LoginService.LoginCommand(
                body.email(),
                body.password(),
                body.deviceLabel(),
                clientIp.resolve(request),
                request.getHeader(HttpHeaders.USER_AGENT)));
    return switch (result) {
      case LoginSuccess s -> toResponse(s.tokens());
      case InvalidCredentials i ->
          throw new ApiException(
              ProblemType.INVALID_CREDENTIALS, "Email or password is incorrect.");
      case EmailNotVerified e ->
          throw new ApiException(
              ProblemType.EMAIL_NOT_VERIFIED,
              "Confirm your email address first. You can request a new link.");
      case AuthResults.DeletionPending d ->
          throw new ApiException(
              ProblemType.ACCOUNT_DELETION_PENDING,
              "This account is scheduled for deletion. You can cancel the deletion.");
      case Locked l -> throw new RateLimitExceededException(l.retryAfter());
    };
  }

  /** AUTH_DESIGN 14.1: rotation on every call; a rotated token presented again kills the family. */
  @PostMapping(path = "/refresh", consumes = MediaType.APPLICATION_JSON_VALUE)
  public TokenResponse refresh(
      @Valid @RequestBody RefreshRequest body, HttpServletRequest request) {
    RefreshResult result = sessions.refresh(body.refreshToken(), clientIp.resolve(request));
    return switch (result) {
      case Refreshed r -> toResponse(r.tokens());
      case RefreshInvalid i ->
          throw new ApiException(
              ProblemType.REFRESH_TOKEN_INVALID, "Session expired or signed out. Sign in again.");
      case RefreshReused u ->
          throw new ApiException(
              ProblemType.REFRESH_TOKEN_REUSED,
              "This session was signed out for your safety. Sign in again.");
    };
  }

  /** Revokes one session (the presented family). Unknown tokens still answer 204. */
  @PostMapping(path = "/logout", consumes = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Void> logout(
      @Valid @RequestBody RefreshRequest body, @AuthenticationPrincipal Jwt jwt) {
    sessions.logout(UUID.fromString(jwt.getSubject()), body.refreshToken());
    return ResponseEntity.noContent().build();
  }

  /** Revokes every session and invalidates every access token (token_version++). */
  @PostMapping("/logout-all")
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Void> logoutAll(@AuthenticationPrincipal Jwt jwt) {
    sessions.logoutAll(UUID.fromString(jwt.getSubject()));
    return ResponseEntity.noContent().build();
  }

  static TokenResponse toResponse(AuthResults.Tokens t) {
    return new TokenResponse(
        t.accessToken(),
        t.accessTokenExpiresAt(),
        t.refreshToken(),
        t.refreshTokenExpiresAt(),
        "Bearer",
        new UserSummary(t.userPublicId(), t.displayName(), t.emailVerified(), t.mfaEnabled()));
  }

  @PostMapping(path = "/register", consumes = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<StatusResponse> register(
      @Valid @RequestBody RegisterRequest body, HttpServletRequest request) {
    try {
      registration.register(
          new RegisterCommand(
              body.email(),
              body.password(),
              body.displayName(),
              body.acceptedTermsVersion(),
              body.acceptedPrivacyVersion(),
              clientIp.resolve(request),
              request.getHeader(HttpHeaders.USER_AGENT)));
    } catch (DataIntegrityViolationException concurrentDuplicate) {
      // Two simultaneous registrations of the same new email: the loser gets the same answer.
    }
    return accepted();
  }

  @PostMapping(path = "/verify-email", consumes = MediaType.APPLICATION_JSON_VALUE)
  public StatusResponse verifyEmail(
      @Valid @RequestBody VerifyEmailRequest body, HttpServletRequest request) {
    verification.verify(
        body.token(), clientIp.resolve(request), request.getHeader(HttpHeaders.USER_AGENT));
    return StatusResponse.VERIFIED;
  }

  @PostMapping(path = "/resend-verification", consumes = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<StatusResponse> resendVerification(
      @Valid @RequestBody ResendVerificationRequest body, HttpServletRequest request) {
    verification.resend(body.email(), clientIp.resolve(request));
    return accepted();
  }

  /** AUTH_DESIGN 14.2: always 202 CHECK_EMAIL (no enumeration). */
  @PostMapping(path = "/forgot-password", consumes = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<StatusResponse> forgotPassword(
      @Valid @RequestBody ForgotPasswordRequest body, HttpServletRequest request) {
    passwordReset.forgot(body.email(), clientIp.resolve(request));
    return accepted();
  }

  /** Single-use token from the mail; revokes every session of the account. */
  @PostMapping(path = "/reset-password", consumes = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<Void> resetPassword(
      @Valid @RequestBody ResetPasswordRequest body, HttpServletRequest request) {
    passwordReset.reset(
        body.token(),
        body.newPassword(),
        clientIp.resolve(request),
        request.getHeader(HttpHeaders.USER_AGENT));
    return ResponseEntity.noContent().build();
  }

  /**
   * U-27: current password again -> new access token for the same session with auth_time = now
   * (needed for the export). Wrong password = 401 invalid-credentials.
   */
  @PostMapping(path = "/reauth", consumes = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("isAuthenticated()")
  public AuthDtos.AccessTokenResponse reauth(
      @Valid @RequestBody AuthDtos.ReauthRequest body, @AuthenticationPrincipal Jwt jwt) {
    String sid = jwt.getClaimAsString("sid");
    return sessions
        .reauthenticate(
            UUID.fromString(jwt.getSubject()),
            sid == null ? null : UUID.fromString(sid),
            body.currentPassword())
        .map(t -> new AuthDtos.AccessTokenResponse(t.value(), t.expiresAt(), "Bearer"))
        .orElseThrow(
            () ->
                new ApiException(
                    ProblemType.INVALID_CREDENTIALS, "Current password is incorrect."));
  }

  /** GRACE_PERIOD: cancel a pending deletion with email + password (cannot sign in meanwhile). */
  @PostMapping(path = "/cancel-deletion", consumes = MediaType.APPLICATION_JSON_VALUE)
  public StatusResponse cancelDeletion(
      @Valid @RequestBody AuthDtos.CancelDeletionRequest body, HttpServletRequest request) {
    deletions.cancelDeletion(
        body.email(),
        body.password(),
        clientIp.resolve(request),
        request.getHeader(HttpHeaders.USER_AGENT));
    return StatusResponse.DELETION_CANCELLED;
  }

  private static ResponseEntity<StatusResponse> accepted() {
    return ResponseEntity.status(HttpStatus.ACCEPTED).body(StatusResponse.CHECK_EMAIL);
  }
}
