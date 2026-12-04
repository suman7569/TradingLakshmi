package com.theuns.optionchain;

import static org.assertj.core.api.Assertions.assertThat;

import com.theuns.optionchain.common.web.RequestIdFilter;
import com.theuns.optionchain.config.PropertiesConfig;
import com.theuns.optionchain.security.ProblemSecurityHandlers;
import com.theuns.optionchain.security.SecurityConfig;
import com.theuns.optionchain.support.A1Names;
import com.theuns.optionchain.web.problem.ProblemFactory;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.core.MethodParameter;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/**
 * CLAUDE.md A1 guard (Step 2.7): no endpoint may accept or return Kite/Gemini keys or tokens,
 * prompts, journal entries or market data, and no table may have such a column. Runs against EVERY
 * controller in the application context (plus test controllers) and every migration file, so it
 * keeps guarding as endpoints are added. No database needed.
 */
@WebMvcTest
@Import({
  PropertiesConfig.class,
  SecurityConfig.class,
  ProblemSecurityHandlers.class,
  ProblemFactory.class,
  RequestIdFilter.class
})
@ActiveProfiles("test")
class A1GuardTest {

  @Autowired RequestMappingHandlerMapping mappings;

  // Collaborators of the real controllers (only their request/response types matter here).
  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.theuns.optionchain.service.auth.RegistrationService registrationService;

  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.theuns.optionchain.service.auth.EmailVerificationService emailVerificationService;

  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.theuns.optionchain.common.web.ClientIpResolver clientIpResolver;

  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.theuns.optionchain.service.auth.LoginService loginService;

  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.theuns.optionchain.service.auth.SessionService sessionService;

  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.theuns.optionchain.repo.UserRepository userRepository;

  @org.springframework.test.context.bean.override.mockito.MockitoBean
  org.springframework.security.oauth2.jwt.JwtDecoder jwtDecoder;

  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.theuns.optionchain.service.auth.PasswordResetService passwordResetService;

  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.theuns.optionchain.service.account.AccountService accountService;

  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.theuns.optionchain.service.account.SecurityEventQueryService securityEventQueryService;

  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.theuns.optionchain.service.account.DeletionService deletionService;

  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.theuns.optionchain.service.account.ExportService exportService;

  @Test
  void noEndpointAcceptsOrReturnsA1Data() {
    List<String> violations = new ArrayList<>();
    Map<RequestMappingInfo, HandlerMethod> handlers = mappings.getHandlerMethods();
    assertThat(handlers).isNotEmpty(); // the scan really sees the endpoints
    handlers.forEach(
        (info, method) -> {
          for (MethodParameter p : method.getMethodParameters()) {
            // Untyped bodies (Map, JsonNode, String, Object) would hide any field name from this
            // scan - request bodies must be record DTOs (CLAUDE.md B1, Step 2.7 review).
            if (p.hasParameterAnnotation(org.springframework.web.bind.annotation.RequestBody.class)
                && !p.getParameterType().isRecord()) {
              violations.add(info + " untyped @RequestBody " + p.getParameterType().getName());
            }
            String name = p.getParameterName();
            if (name != null && A1Names.isForbidden(name)) {
              violations.add(info + " parameter " + name);
            }
            A1Names.violationsIn(p.getGenericParameterType())
                .forEach(v -> violations.add(info + " input " + v));
          }
          A1Names.violationsIn(method.getReturnType().getGenericParameterType())
              .forEach(v -> violations.add(info + " output " + v));
        });
    assertThat(violations).isEmpty();
  }

  @Test
  void noMigrationCreatesAnA1Column() throws IOException {
    Pattern column =
        Pattern.compile(
            "^\\s*(?:ADD\\s+(?:COLUMN\\s+)?)?`?([a-z_][a-z0-9_]*)`?\\s+(?:BIGINT|INT|"
                + "TINYINT|SMALLINT|DECIMAL|DOUBLE|FLOAT|BINARY|VARBINARY|CHAR|VARCHAR|TEXT|"
                + "MEDIUMTEXT|LONGTEXT|BLOB|JSON|DATE|DATETIME|TIMESTAMP|BOOLEAN|BIT)",
            Pattern.CASE_INSENSITIVE | Pattern.MULTILINE);
    List<String> columns = new ArrayList<>();
    List<String> violations = new ArrayList<>();
    try (Stream<Path> files = Files.list(Path.of("src/main/resources/db/migration"))) {
      for (Path file : files.filter(f -> f.toString().endsWith(".sql")).toList()) {
        Matcher m = column.matcher(Files.readString(file));
        while (m.find()) {
          columns.add(m.group(1));
          if (A1Names.isForbidden(m.group(1))) {
            violations.add(file.getFileName() + ": " + m.group(1));
          }
        }
      }
    }
    assertThat(columns).contains("email_normalized", "password_hash"); // parser sees real columns
    assertThat(violations).isEmpty();
  }

  // --- controls: the guard really catches violations -------------------------------------

  record PlantedQuote(String tradingsymbol, double ltp) {}

  record PlantedPrefs(String theme, List<PlantedQuote> watch, String kiteApiKey) {}

  @Test
  void controlTheTypeScanCatchesPlantedA1Fields() {
    assertThat(A1Names.violationsIn(PlantedPrefs.class))
        .anySatisfy(v -> assertThat(v).endsWith(".kiteApiKey"))
        .anySatisfy(v -> assertThat(v).endsWith(".tradingsymbol"))
        .anySatisfy(v -> assertThat(v).endsWith(".ltp"));
  }

  @Test
  void controlNameRulesAllowOurOwnTokensAndAccountFields() {
    for (String ok :
        new String[] {"accessToken", "refreshToken", "email", "passwordHash", "theme", "options"}) {
      assertThat(A1Names.isForbidden(ok)).as(ok).isFalse();
    }
    for (String bad :
        new String[] {
          "api_key",
          "apiSecret",
          "enctoken",
          "request_token",
          "geminiKey",
          "oi",
          "open_interest",
          "prompt",
          "journalEntries",
          "lastPrice"
        }) {
      assertThat(A1Names.isForbidden(bad)).as(bad).isTrue();
    }
  }
}
