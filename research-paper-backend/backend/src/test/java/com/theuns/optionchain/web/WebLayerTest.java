package com.theuns.optionchain.web;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.matchesPattern;
import static org.hamcrest.Matchers.not;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.theuns.optionchain.common.web.RequestIdFilter;
import com.theuns.optionchain.config.PropertiesConfig;
import com.theuns.optionchain.security.ProblemSecurityHandlers;
import com.theuns.optionchain.security.SecurityConfig;
import com.theuns.optionchain.web.advice.GlobalExceptionHandler;
import com.theuns.optionchain.web.problem.ProblemFactory;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

/**
 * Web slice (no database): security baseline, problem+json catalogue, request id, headers, CORS.
 */
@WebMvcTest(controllers = TestOnlyController.class)
@Import({
  PropertiesConfig.class,
  SecurityConfig.class,
  ProblemSecurityHandlers.class,
  ProblemFactory.class,
  GlobalExceptionHandler.class,
  RequestIdFilter.class
})
@ActiveProfiles("test")
class WebLayerTest {

  private static final String PROBLEM = "application/problem+json";
  private static final String TYPE_BASE = "http://localhost:8080/problems/";
  private static final String DEV_ORIGIN = "chrome-extension://meifdjhfogjajeieamkoadpeigcaglpp";
  private static final String UUID_RE =
      "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

  @Autowired MockMvc mvc;

  /** JWT validation is tested in JwtServiceTest and the ITs; this slice only needs the bean. */
  @org.springframework.test.context.bean.override.mockito.MockitoBean
  org.springframework.security.oauth2.jwt.JwtDecoder jwtDecoder;

  // --- deny by default -------------------------------------------------------------------

  @Test
  void anyOtherRouteIsDeniedWith401Problem() throws Exception {
    MvcResult result =
        mvc.perform(get("/api/v1/account"))
            .andExpect(status().isUnauthorized())
            .andExpect(content().contentType(PROBLEM))
            .andExpect(jsonPath("$.type").value(TYPE_BASE + "unauthorized"))
            .andExpect(jsonPath("$.status").value(401))
            .andExpect(jsonPath("$.title").value("Authentication required"))
            .andExpect(jsonPath("$.instance").value("/api/v1/account"))
            .andReturn();
    String requestId = result.getResponse().getHeader(RequestIdFilter.HEADER);
    org.assertj.core.api.Assertions.assertThat(requestId).matches(UUID_RE);
    org.assertj.core.api.Assertions.assertThat(result.getResponse().getContentAsString())
        .contains("\"correlationId\":\"" + requestId + "\"");
  }

  @Test
  void actuatorEndpointsOtherThanHealthAreDenied() throws Exception {
    for (String path :
        new String[] {"/actuator/env", "/actuator/beans", "/actuator", "/v3/api-docs"}) {
      mvc.perform(get(path)).andExpect(status().isUnauthorized());
    }
  }

  @Test
  void writesToHealthAreDenied() throws Exception {
    mvc.perform(post("/actuator/health")).andExpect(status().isUnauthorized());
  }

  @Test
  void authPathsThatAreNotExplicitlyPublicNeedAuthentication() throws Exception {
    // Only the listed public auth POSTs are open (no /api/v1/auth/** wildcard).
    mvc.perform(
            post("/api/v1/auth/mfa/verify").contentType(MediaType.APPLICATION_JSON).content("{}"))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.type").value(TYPE_BASE + "unauthorized"));
    mvc.perform(
            post("/api/v1/auth/test-only/echo")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{}"))
        .andExpect(status().isUnauthorized());
  }

  @Test
  void anAuthenticatedUserReachesAnUnknownRouteAsProblemNotFound() throws Exception {
    mvc.perform(get("/api/v1/nothing-here").with(user("t")))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.type").value(TYPE_BASE + "not-found"));
  }

  // --- problem+json catalogue ------------------------------------------------------------

  @Test
  void validRequestPasses() throws Exception {
    mvc.perform(
            post("/api/v1/auth/test-only/echo")
                .with(user("t"))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"a@example.org\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.email").value("a@example.org"));
  }

  @Test
  void beanValidationFailureIsValidationFailedWithFieldErrorsButNoValues() throws Exception {
    mvc.perform(
            post("/api/v1/auth/test-only/echo")
                .with(user("t"))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"not-an-email-secretvalue\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(content().contentType(PROBLEM))
        .andExpect(jsonPath("$.type").value(TYPE_BASE + "validation-failed"))
        .andExpect(jsonPath("$.errors[0].field").value("email"))
        .andExpect(jsonPath("$.errors[0].code").value("Email"))
        .andExpect(jsonPath("$.correlationId").exists())
        .andExpect(content().string(not(containsString("secretvalue"))));
  }

  @Test
  void unknownFieldsAreRejected() throws Exception {
    mvc.perform(
            post("/api/v1/auth/test-only/echo")
                .with(user("t"))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"a@example.org\",\"emailVerified\":true}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.type").value(TYPE_BASE + "validation-failed"));
  }

  @Test
  void malformedJsonIsValidationFailed() throws Exception {
    mvc.perform(
            post("/api/v1/auth/test-only/echo")
                .with(user("t"))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.type").value(TYPE_BASE + "validation-failed"));
  }

  @Test
  void nonJsonBodyIsUnsupportedMediaType() throws Exception {
    mvc.perform(
            post("/api/v1/auth/test-only/echo")
                .with(user("t"))
                .contentType(MediaType.TEXT_PLAIN)
                .content("email=a@example.org"))
        .andExpect(status().isUnsupportedMediaType())
        .andExpect(content().contentType(PROBLEM))
        .andExpect(jsonPath("$.type").value(TYPE_BASE + "unsupported-media-type"));
  }

  @Test
  void wrongMethodIsMethodNotAllowed() throws Exception {
    mvc.perform(put("/api/v1/auth/test-only/echo").with(user("t")))
        .andExpect(status().isMethodNotAllowed())
        .andExpect(jsonPath("$.type").value(TYPE_BASE + "method-not-allowed"));
  }

  @Test
  void apiExceptionUsesItsCatalogueType() throws Exception {
    mvc.perform(get("/api/v1/auth/test-only/api-exception").with(user("t")))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.type").value(TYPE_BASE + "token-invalid"))
        .andExpect(jsonPath("$.detail").value("Link invalid or expired."));
  }

  @Test
  void unexpectedExceptionIs500WithoutInternals() throws Exception {
    mvc.perform(get("/api/v1/auth/test-only/boom").with(user("t")))
        .andExpect(status().isInternalServerError())
        .andExpect(content().contentType(PROBLEM))
        .andExpect(jsonPath("$.type").value(TYPE_BASE + "internal-error"))
        .andExpect(content().string(not(containsString("leak-me"))))
        .andExpect(content().string(not(containsString("IllegalStateException"))));
  }

  // --- request id -------------------------------------------------------------------------

  @Test
  void safeIncomingRequestIdIsReused() throws Exception {
    mvc.perform(get("/api/v1/account").header(RequestIdFilter.HEADER, "abc-12345678"))
        .andExpect(header().string(RequestIdFilter.HEADER, "abc-12345678"))
        .andExpect(jsonPath("$.correlationId").value("abc-12345678"));
  }

  @Test
  void unsafeIncomingRequestIdIsReplaced() throws Exception {
    mvc.perform(get("/api/v1/account").header(RequestIdFilter.HEADER, "x\" injected=1 {}"))
        .andExpect(header().string(RequestIdFilter.HEADER, matchesPattern(UUID_RE)));
  }

  // --- headers and CORS -----------------------------------------------------------------

  @Test
  void securityHeadersAreSet() throws Exception {
    mvc.perform(get("/api/v1/account").secure(true))
        .andExpect(header().string("Content-Security-Policy", SecurityConfig.CSP))
        .andExpect(header().string("X-Content-Type-Options", "nosniff"))
        .andExpect(header().string("X-Frame-Options", "DENY"))
        .andExpect(header().string("Referrer-Policy", "no-referrer"))
        .andExpect(header().string("Strict-Transport-Security", containsString("max-age=31536000")))
        .andExpect(header().string("Permissions-Policy", containsString("camera=()")))
        .andExpect(header().string("Cache-Control", containsString("no-store")))
        .andExpect(header().doesNotExist("Set-Cookie"));
  }

  @Test
  void corsPreflightFromTheExtensionOriginIsAllowed() throws Exception {
    mvc.perform(
            options("/api/v1/auth/test-only/echo")
                .header("Origin", DEV_ORIGIN)
                .header("Access-Control-Request-Method", "POST")
                .header("Access-Control-Request-Headers", "content-type,authorization"))
        .andExpect(status().isOk())
        .andExpect(header().string("Access-Control-Allow-Origin", DEV_ORIGIN))
        .andExpect(header().string("Access-Control-Max-Age", "600"))
        .andExpect(header().doesNotExist("Access-Control-Allow-Credentials"));
  }

  @Test
  void corsFromAnyOtherOriginIsRejected() throws Exception {
    for (String origin :
        new String[] {
          "https://evil.example", "chrome-extension://abcdefghijklmnopabcdefghijklmnop", "null"
        }) {
      mvc.perform(
              options("/api/v1/auth/test-only/echo")
                  .header("Origin", origin)
                  .header("Access-Control-Request-Method", "POST"))
          .andExpect(status().isForbidden())
          .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));
    }
  }

  @Test
  void corsDisallowsOtherMethods() throws Exception {
    mvc.perform(
            options("/api/v1/auth/test-only/echo")
                .header("Origin", DEV_ORIGIN)
                .header("Access-Control-Request-Method", "PUT"))
        .andExpect(status().isForbidden());
  }
}
