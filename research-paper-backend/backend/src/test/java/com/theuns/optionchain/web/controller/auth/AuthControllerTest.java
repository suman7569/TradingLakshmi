package com.theuns.optionchain.web.controller.auth;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.common.web.RequestIdFilter;
import com.theuns.optionchain.config.PropertiesConfig;
import com.theuns.optionchain.config.WebConfig;
import com.theuns.optionchain.security.ProblemSecurityHandlers;
import com.theuns.optionchain.security.SecurityConfig;
import com.theuns.optionchain.security.ratelimit.RateLimitExceededException;
import com.theuns.optionchain.service.auth.EmailVerificationService;
import com.theuns.optionchain.service.auth.RegisterCommand;
import com.theuns.optionchain.service.auth.RegistrationService;
import com.theuns.optionchain.web.advice.GlobalExceptionHandler;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemFactory;
import com.theuns.optionchain.web.problem.ProblemType;
import com.theuns.optionchain.web.problem.ValidationFailedException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** HTTP contract of register / verify-email / resend-verification (services mocked). */
@WebMvcTest(AuthController.class)
@Import({
  PropertiesConfig.class,
  SecurityConfig.class,
  ProblemSecurityHandlers.class,
  ProblemFactory.class,
  GlobalExceptionHandler.class,
  RequestIdFilter.class,
  ClientIpResolver.class,
  WebConfig.class
})
@ActiveProfiles("test")
class AuthControllerTest {

  static final String TYPE = "http://localhost:8080/problems/";
  static final String VALID =
      """
      {"email":"asha@example.test","password":"correct horse battery staple","displayName":"Asha",
       "acceptedTermsVersion":"test-terms-v1","acceptedPrivacyVersion":"test-privacy-v1"}\
      """;

  @Autowired MockMvc mvc;
  @MockitoBean RegistrationService registration;
  @MockitoBean EmailVerificationService verification;
  @MockitoBean com.theuns.optionchain.service.auth.LoginService login;
  @MockitoBean com.theuns.optionchain.service.auth.SessionService sessions;
  @MockitoBean org.springframework.security.oauth2.jwt.JwtDecoder jwtDecoder;
  @MockitoBean com.theuns.optionchain.service.auth.PasswordResetService passwordReset;
  @MockitoBean com.theuns.optionchain.service.account.DeletionService deletions;

  @Test
  void registerIsPublicAndAnswers202CheckEmail() throws Exception {
    mvc.perform(
            post("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content(VALID)
                .header("User-Agent", "JUnit"))
        .andExpect(status().isAccepted())
        .andExpect(content().json("{\"status\":\"CHECK_EMAIL\"}", true));
    ArgumentCaptor<RegisterCommand> cmd = ArgumentCaptor.forClass(RegisterCommand.class);
    verify(registration).register(cmd.capture());
    org.assertj.core.api.Assertions.assertThat(cmd.getValue().clientIp()).isEqualTo("127.0.0.1");
    org.assertj.core.api.Assertions.assertThat(cmd.getValue().userAgent()).isEqualTo("JUnit");
  }

  @Test
  void concurrentDuplicateInsertStillAnswersTheSame202() throws Exception {
    doThrow(new DataIntegrityViolationException("uq_users_email_normalized"))
        .when(registration)
        .register(any());
    mvc.perform(
            post("/api/v1/auth/register").contentType(MediaType.APPLICATION_JSON).content(VALID))
        .andExpect(status().isAccepted())
        .andExpect(content().json("{\"status\":\"CHECK_EMAIL\"}", true));
  }

  @Test
  void beanValidationAndUnknownFields() throws Exception {
    mvc.perform(
            post("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    "{\"email\":\"not-an-email\",\"password\":\"x\",\"acceptedTermsVersion\":\"t\",\"acceptedPrivacyVersion\":\"p\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.type").value(TYPE + "validation-failed"))
        .andExpect(jsonPath("$.errors[*].field", org.hamcrest.Matchers.hasItem("email")));
    mvc.perform(
            post("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    VALID.replace("\"displayName\"", "\"emailVerified\":true,\"displayName\"")))
        .andExpect(status().isBadRequest()); // mass assignment refused
  }

  @Test
  void passwordPolicyViolationsAreListedButThePasswordIsNeverEchoed() throws Exception {
    doThrow(
            new ValidationFailedException(
                List.of(
                    new ProblemFactory.FieldError("password", "PASSWORD_TOO_SHORT"),
                    new ProblemFactory.FieldError("password", "PASSWORD_COMMON"))))
        .when(registration)
        .register(any());
    mvc.perform(
            post("/api/v1/auth/register").contentType(MediaType.APPLICATION_JSON).content(VALID))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.errors[0].code").value("PASSWORD_TOO_SHORT"))
        .andExpect(jsonPath("$.errors[1].code").value("PASSWORD_COMMON"))
        .andExpect(content().string(not(containsString("correct horse"))));
  }

  @Test
  void outdatedConsentIs409WithCurrentVersions() throws Exception {
    doThrow(
            new ApiException(
                ProblemType.CONSENT_VERSION_OUTDATED,
                "changed",
                Map.of("currentVersions", Map.of("terms", "t2", "privacy", "p2"))))
        .when(registration)
        .register(any());
    mvc.perform(
            post("/api/v1/auth/register").contentType(MediaType.APPLICATION_JSON).content(VALID))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.type").value(TYPE + "consent-version-outdated"))
        .andExpect(jsonPath("$.currentVersions.terms").value("t2"));
  }

  @Test
  void rateLimitIs429WithRetryAfter() throws Exception {
    doThrow(new RateLimitExceededException(Duration.ofSeconds(1234)))
        .when(registration)
        .register(any());
    mvc.perform(
            post("/api/v1/auth/register").contentType(MediaType.APPLICATION_JSON).content(VALID))
        .andExpect(status().isTooManyRequests())
        .andExpect(header().string("Retry-After", "1234"))
        .andExpect(jsonPath("$.type").value(TYPE + "rate-limited"));
  }

  @Test
  void verifyEmailSuccessAndInvalidToken() throws Exception {
    String body = "{\"token\":\"" + "a".repeat(43) + "\"}";
    mvc.perform(
            post("/api/v1/auth/verify-email").contentType(MediaType.APPLICATION_JSON).content(body))
        .andExpect(status().isOk())
        .andExpect(content().json("{\"status\":\"VERIFIED\"}", true));
    doThrow(
            new ApiException(
                ProblemType.TOKEN_INVALID, "Link invalid or expired - request a new one."))
        .when(verification)
        .verify(anyString(), anyString(), any());
    mvc.perform(
            post("/api/v1/auth/verify-email").contentType(MediaType.APPLICATION_JSON).content(body))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.type").value(TYPE + "token-invalid"));
  }

  @Test
  void resendAlwaysAnswers202() throws Exception {
    mvc.perform(
            post("/api/v1/auth/resend-verification")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"anyone@example.test\"}"))
        .andExpect(status().isAccepted())
        .andExpect(content().json("{\"status\":\"CHECK_EMAIL\"}", true));
    verify(verification).resend(eq("anyone@example.test"), anyString());
  }

  static final String LOGIN = "{\"email\":\"a@example.test\",\"password\":\"pw\"}";

  @Test
  void loginOutcomesMapToTheDesignedStatuses() throws Exception {
    java.time.Instant t = java.time.Instant.parse("2026-11-29T10:15:00Z");
    java.util.UUID id = java.util.UUID.randomUUID();
    org.mockito.Mockito.when(login.login(any()))
        .thenReturn(
            new com.theuns.optionchain.service.auth.AuthResults.LoginSuccess(
                new com.theuns.optionchain.service.auth.AuthResults.Tokens(
                    "access.jwt", t, "rt_x", t, id, "Asha", true, false)))
        .thenReturn(new com.theuns.optionchain.service.auth.AuthResults.InvalidCredentials())
        .thenReturn(new com.theuns.optionchain.service.auth.AuthResults.EmailNotVerified())
        .thenReturn(
            new com.theuns.optionchain.service.auth.AuthResults.Locked(Duration.ofSeconds(60)));
    mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content(LOGIN))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.accessToken").value("access.jwt"))
        .andExpect(jsonPath("$.tokenType").value("Bearer"))
        .andExpect(jsonPath("$.user.id").value(id.toString()))
        .andExpect(jsonPath("$.user.emailVerified").value(true));
    mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content(LOGIN))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.type").value(TYPE + "invalid-credentials"));
    mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content(LOGIN))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.type").value(TYPE + "email-not-verified"));
    mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content(LOGIN))
        .andExpect(status().isTooManyRequests())
        .andExpect(header().string("Retry-After", "60"));
  }

  @Test
  void refreshOutcomesMapToTheDesignedStatuses() throws Exception {
    String body = "{\"refreshToken\":\"rt_" + "a".repeat(43) + "\"}";
    org.mockito.Mockito.when(sessions.refresh(anyString(), anyString()))
        .thenReturn(new com.theuns.optionchain.service.auth.AuthResults.RefreshInvalid())
        .thenReturn(new com.theuns.optionchain.service.auth.AuthResults.RefreshReused());
    mvc.perform(post("/api/v1/auth/refresh").contentType(MediaType.APPLICATION_JSON).content(body))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.type").value(TYPE + "refresh-token-invalid"));
    mvc.perform(post("/api/v1/auth/refresh").contentType(MediaType.APPLICATION_JSON).content(body))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.type").value(TYPE + "refresh-token-reused"));
  }

  @Test
  void logoutAndMeNeedAJwt() throws Exception {
    mvc.perform(post("/api/v1/auth/logout-all"))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.type").value(TYPE + "unauthorized"));
    mvc.perform(
            post("/api/v1/auth/logout")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"refreshToken\":\"x\"}"))
        .andExpect(status().isUnauthorized());
  }

  @Test
  void nonJsonBodyIs415() throws Exception {
    mvc.perform(post("/api/v1/auth/register").contentType(MediaType.TEXT_PLAIN).content("x"))
        .andExpect(status().isUnsupportedMediaType());
  }

  @Test
  void landingPageIsPublicWithItsOwnStrictCsp() throws Exception {
    mvc.perform(get("/app/verify-email.html"))
        .andExpect(status().isOk())
        .andExpect(header().string("Content-Security-Policy", SecurityConfig.PAGE_CSP))
        .andExpect(header().string("Referrer-Policy", "no-referrer"))
        .andExpect(header().string("X-Frame-Options", "DENY"))
        .andExpect(content().string(containsString("Confirm my email address")));
    mvc.perform(post("/app/verify-email.html")).andExpect(status().isForbidden());
  }

  @Test
  void forgotPasswordIsPublicAndAlways202() throws Exception {
    mvc.perform(
            post("/api/v1/auth/forgot-password")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"asha@example.test\"}"))
        .andExpect(status().isAccepted())
        .andExpect(content().json("{\"status\":\"CHECK_EMAIL\"}", true));
    verify(passwordReset).forgot("asha@example.test", "127.0.0.1");
    mvc.perform(
            post("/api/v1/auth/forgot-password")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"not-an-email\"}"))
        .andExpect(status().isBadRequest());
  }

  @Test
  void resetPasswordIsPublic204AndMapsTokenAndPolicyErrors() throws Exception {
    String body =
        "{\"token\":\"" + "a".repeat(43) + "\",\"newPassword\":\"correct horse battery staple\"}";
    mvc.perform(
            post("/api/v1/auth/reset-password")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body))
        .andExpect(status().isNoContent());
    doThrow(
            new ApiException(
                ProblemType.TOKEN_INVALID, "Link invalid or expired - request a new one."))
        .doThrow(
            new ValidationFailedException(
                List.of(new ProblemFactory.FieldError("newPassword", "PASSWORD_COMMON"))))
        .when(passwordReset)
        .reset(anyString(), anyString(), anyString(), any());
    mvc.perform(
            post("/api/v1/auth/reset-password")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.type").value(TYPE + "token-invalid"));
    mvc.perform(
            post("/api/v1/auth/reset-password")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.type").value(TYPE + "validation-failed"))
        .andExpect(jsonPath("$.errors[0].code").value("PASSWORD_COMMON"));
    mvc.perform(
            post("/api/v1/auth/reset-password")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\":\"x\",\"newPassword\":\"y\",\"extra\":1}"))
        .andExpect(status().isBadRequest());
  }

  @Test
  void resetAndConfirmLandingPagesArePublicWithTheStrictCsp() throws Exception {
    for (String page : List.of("/app/reset-password", "/app/confirm-email")) {
      mvc.perform(get(page)).andExpect(status().isOk());
      mvc.perform(get(page + ".html"))
          .andExpect(status().isOk())
          .andExpect(header().string("Content-Security-Policy", SecurityConfig.PAGE_CSP))
          .andExpect(header().string("Referrer-Policy", "no-referrer"));
    }
    mvc.perform(get("/app/reset-password.html"))
        .andExpect(content().string(containsString("Set new password")));
    mvc.perform(get("/app/confirm-email.html"))
        .andExpect(content().string(containsString("Confirm my new email address")));
  }

  @Test
  void loginOfAnAccountPendingDeletionIs403WithTheCancelHint() throws Exception {
    org.mockito.Mockito.when(login.login(any()))
        .thenReturn(new com.theuns.optionchain.service.auth.AuthResults.DeletionPending());
    mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content(LOGIN))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.type").value(TYPE + "account-deletion-pending"));
  }

  @Test
  void cancelDeletionIsPublicAndReauthNeedsAJwt() throws Exception {
    mvc.perform(
            post("/api/v1/auth/cancel-deletion")
                .contentType(MediaType.APPLICATION_JSON)
                .content(LOGIN))
        .andExpect(status().isOk())
        .andExpect(content().json("{\"status\":\"DELETION_CANCELLED\"}", true));
    verify(deletions).cancelDeletion(eq("a@example.test"), eq("pw"), anyString(), any());
    doThrow(new ApiException(ProblemType.DELETION_NOT_PENDING, "No deletion is pending."))
        .when(deletions)
        .cancelDeletion(anyString(), anyString(), anyString(), any());
    mvc.perform(
            post("/api/v1/auth/cancel-deletion")
                .contentType(MediaType.APPLICATION_JSON)
                .content(LOGIN))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.type").value(TYPE + "deletion-not-pending"));
    mvc.perform(
            post("/api/v1/auth/reauth")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"currentPassword\":\"pw\"}"))
        .andExpect(status().isUnauthorized());
  }
}
