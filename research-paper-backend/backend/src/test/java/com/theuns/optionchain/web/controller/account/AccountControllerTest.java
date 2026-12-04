package com.theuns.optionchain.web.controller.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.common.web.RequestIdFilter;
import com.theuns.optionchain.config.PropertiesConfig;
import com.theuns.optionchain.security.ProblemSecurityHandlers;
import com.theuns.optionchain.security.SecurityConfig;
import com.theuns.optionchain.service.account.AccountService;
import com.theuns.optionchain.web.advice.GlobalExceptionHandler;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemFactory;
import com.theuns.optionchain.web.problem.ProblemType;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** HTTP contract of PATCH /account/password, PATCH /account/email, POST /account/email/confirm. */
@WebMvcTest(AccountController.class)
@Import({
  PropertiesConfig.class,
  SecurityConfig.class,
  ProblemSecurityHandlers.class,
  ProblemFactory.class,
  GlobalExceptionHandler.class,
  RequestIdFilter.class,
  ClientIpResolver.class
})
@ActiveProfiles("test")
class AccountControllerTest {

  static final String TYPE = "http://localhost:8080/problems/";
  static final UUID USER = UUID.randomUUID();
  static final UUID SID = UUID.randomUUID();
  static final String CHANGE_PW =
      "{\"currentPassword\":\"old password value\",\"newPassword\":\"new password value!\"}";
  static final String CHANGE_EMAIL =
      "{\"newEmail\":\"new@example.test\",\"currentPassword\":\"old password value\"}";

  @Autowired MockMvc mvc;
  @MockitoBean AccountService account;
  @MockitoBean com.theuns.optionchain.service.auth.SessionService sessions;
  @MockitoBean com.theuns.optionchain.service.account.SecurityEventQueryService securityEvents;
  @MockitoBean com.theuns.optionchain.service.account.DeletionService deletions;
  @MockitoBean com.theuns.optionchain.service.account.ExportService exports;
  @MockitoBean JwtDecoder jwtDecoder;

  MockHttpServletRequestBuilder signedIn(MockHttpServletRequestBuilder b) {
    return b.with(jwt().jwt(j -> j.subject(USER.toString()).claim("sid", SID.toString())))
        .contentType(MediaType.APPLICATION_JSON);
  }

  @Test
  void changePasswordPassesUserAndCurrentSessionAndAnswers204() throws Exception {
    mvc.perform(signedIn(patch("/api/v1/account/password")).content(CHANGE_PW))
        .andExpect(status().isNoContent());
    ArgumentCaptor<AccountService.Caller> caller =
        ArgumentCaptor.forClass(AccountService.Caller.class);
    verify(account)
        .changePassword(caller.capture(), eq("old password value"), eq("new password value!"));
    assertThat(caller.getValue().userPublicId()).isEqualTo(USER);
    assertThat(caller.getValue().sessionId()).isEqualTo(SID);
  }

  @Test
  void accountChangesNeedAJwt() throws Exception {
    mvc.perform(
            patch("/api/v1/account/password")
                .contentType(MediaType.APPLICATION_JSON)
                .content(CHANGE_PW))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.type").value(TYPE + "unauthorized"));
    mvc.perform(
            patch("/api/v1/account/email")
                .contentType(MediaType.APPLICATION_JSON)
                .content(CHANGE_EMAIL))
        .andExpect(status().isUnauthorized());
    verifyNoInteractions(account);
  }

  @Test
  void wrongCurrentPasswordIs401InvalidCredentials() throws Exception {
    doThrow(new ApiException(ProblemType.INVALID_CREDENTIALS, "Current password is incorrect."))
        .when(account)
        .changePassword(any(), anyString(), anyString());
    mvc.perform(signedIn(patch("/api/v1/account/password")).content(CHANGE_PW))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.type").value(TYPE + "invalid-credentials"));
  }

  @Test
  void changeEmailAnswers202CheckEmailAndValidatesTheAddress() throws Exception {
    mvc.perform(signedIn(patch("/api/v1/account/email")).content(CHANGE_EMAIL))
        .andExpect(status().isAccepted())
        .andExpect(content().json("{\"status\":\"CHECK_EMAIL\"}", true));
    verify(account).requestEmailChange(any(), eq("new@example.test"), eq("old password value"));
    mvc.perform(
            signedIn(patch("/api/v1/account/email"))
                .content("{\"newEmail\":\"nope\",\"currentPassword\":\"x\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.type").value(TYPE + "validation-failed"));
  }

  @Test
  void confirmIsPublicAndMapsTokenAndUniquenessErrors() throws Exception {
    String body = "{\"token\":\"" + "a".repeat(43) + "\"}";
    mvc.perform(
            post("/api/v1/account/email/confirm")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body))
        .andExpect(status().isOk())
        .andExpect(content().json("{\"status\":\"EMAIL_CHANGED\"}", true));
    doThrow(new ApiException(ProblemType.TOKEN_INVALID, "Link invalid or expired."))
        .doThrow(new DataIntegrityViolationException("uq_users_email_normalized"))
        .when(account)
        .confirmEmailChange(anyString(), anyString(), any());
    mvc.perform(
            post("/api/v1/account/email/confirm")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.type").value(TYPE + "token-invalid"));
    mvc.perform(
            post("/api/v1/account/email/confirm")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.type").value(TYPE + "email-unavailable"));
  }

  @Test
  void sessionsListMarksTheCurrentOneAndForeignOrUnknownIdsAre404() throws Exception {
    UUID other = UUID.randomUUID();
    java.time.Instant t = java.time.Instant.parse("2026-11-29T10:00:00Z");
    org.mockito.Mockito.when(sessions.listSessions(USER, SID))
        .thenReturn(
            java.util.List.of(
                new com.theuns.optionchain.service.auth.SessionService.SessionView(
                    SID, "Chrome", t, t, t, true),
                new com.theuns.optionchain.service.auth.SessionService.SessionView(
                    other, "Edge", t, t, t, false)));
    mvc.perform(
            signedIn(
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(
                    "/api/v1/account/sessions")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].id").value(SID.toString()))
        .andExpect(jsonPath("$[0].current").value(true))
        .andExpect(jsonPath("$[1].current").value(false));

    org.mockito.Mockito.when(sessions.revokeSession(eq(USER), eq(other), anyString()))
        .thenReturn(true);
    mvc.perform(
            signedIn(
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                    "/api/v1/account/sessions/" + other)))
        .andExpect(status().isNoContent());
    UUID foreign = UUID.randomUUID(); // service says false: not this user's (or unknown)
    mvc.perform(
            signedIn(
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                    "/api/v1/account/sessions/" + foreign)))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.type").value(TYPE + "not-found"));
    mvc.perform(
            signedIn(
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                    "/api/v1/account/sessions/not-a-uuid")))
        .andExpect(status().isBadRequest());
  }

  @Test
  void securityEventsAreScopedToTheJwtSubject() throws Exception {
    org.mockito.Mockito.when(securityEvents.page(USER, null, 5))
        .thenReturn(
            new com.theuns.optionchain.service.account.SecurityEventQueryService.Page(
                java.util.List.of(
                    new com.theuns.optionchain.service.account.SecurityEventQueryService.EventView(
                        "LOGIN_SUCCESS",
                        java.time.Instant.parse("2026-11-29T10:00:00Z"),
                        "203.0.113.x")),
                "next"));
    mvc.perform(
            signedIn(
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(
                    "/api/v1/account/security-events?limit=5")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items[0].type").value("LOGIN_SUCCESS"))
        .andExpect(jsonPath("$.items[0].ipMasked").value("203.0.113.x"))
        .andExpect(jsonPath("$.nextCursor").value("next"));
  }

  @Test
  void deleteNeedsPasswordAndTheWordDeleteAndAnswers202() throws Exception {
    java.time.Instant eff = java.time.Instant.parse("2026-12-06T10:00:00Z");
    org.mockito.Mockito.when(deletions.requestDeletion(any(), eq("pw")))
        .thenReturn(
            new com.theuns.optionchain.service.account.DeletionService.DeletionResult(
                "DELETION_SCHEDULED", eff));
    mvc.perform(
            signedIn(post("/api/v1/account/delete"))
                .content("{\"currentPassword\":\"pw\",\"confirm\":\"DELETE\"}"))
        .andExpect(status().isAccepted())
        .andExpect(jsonPath("$.status").value("DELETION_SCHEDULED"))
        .andExpect(jsonPath("$.effectiveAt").value("2026-12-06T10:00:00Z"));
    mvc.perform(
            signedIn(post("/api/v1/account/delete"))
                .content("{\"currentPassword\":\"pw\",\"confirm\":\"delete\"}"))
        .andExpect(status().isBadRequest());
    mvc.perform(
            post("/api/v1/account/delete")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"currentPassword\":\"pw\",\"confirm\":\"DELETE\"}"))
        .andExpect(status().isUnauthorized());
  }

  @Test
  void exportIsAnAttachmentNotCachedAndPassesAuthTime() throws Exception {
    java.time.Instant now = java.time.Instant.parse("2026-11-29T10:00:00Z");
    org.mockito.Mockito.when(exports.export(eq(USER), eq(now.minusSeconds(60)), anyString()))
        .thenReturn(
            new com.theuns.optionchain.service.account.ExportService.Export(
                1,
                now,
                null,
                java.util.List.of(),
                java.util.List.of(),
                java.util.List.of(),
                java.util.List.of(),
                java.util.List.of(),
                java.util.List.of(),
                java.util.Map.of()));
    mvc.perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(
                    "/api/v1/account/export")
                .with(
                    jwt()
                        .jwt(
                            j ->
                                j.subject(USER.toString())
                                    .claim("auth_time", now.minusSeconds(60).getEpochSecond()))))
        .andExpect(status().isOk())
        .andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.header()
                .string(
                    "Content-Disposition",
                    "attachment; filename=\"account-export-2026-11-29.json\""))
        .andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.header()
                .string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
        .andExpect(jsonPath("$.schemaVersion").value(1));
  }
}
