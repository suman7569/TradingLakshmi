package com.theuns.optionchain.config;

import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.net.URI;
import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/**
 * Required application settings, validated at startup: a missing or invalid value stops the
 * application before it serves any request (fail fast). Values come from application-*.yml or
 * environment variables (backend/.env.example); prod has no defaults.
 */
@Validated
@ConfigurationProperties(prefix = "app")
public record AppProperties(
    /* Public base URL of this API; problem "type" URIs are built from it (API_CONTRACTS 3). */
    @NotNull URI apiBaseUrl,
    boolean requireHttps,
    @NotNull @Valid Cors cors,
    @NotNull @Valid Mail mail,
    @NotNull @Valid Legal legal) {

  /** Current terms / privacy versions a new user must accept (ACC-17, AUTH_DESIGN 2). */
  public record Legal(@NotBlank String termsVersion, @NotBlank String privacyVersion) {}

  /** CORS for /api/** - exactly the configured extension origins (AUTH_DESIGN 11). */
  public record Cors(
      @NotEmpty
          List<
                  @NotNull
                  @Pattern(
                      regexp = "^chrome-extension://[a-p]{32}$",
                      message = "must be chrome-extension://<32-char extension id>")
                  String>
              allowedOrigins,
      @NotNull Duration maxAge) {}

  /** Sender address for transactional mail (ADR-017; provider credentials come later, U-9). */
  public record Mail(@NotBlank @Email String from) {}

  /** The base URL must be absolute http(s), without query or fragment. */
  @AssertTrue(message = "app.api-base-url must be an absolute http(s) URL")
  public boolean isApiBaseUrlAbsolute() {
    return apiBaseUrl == null
        || (apiBaseUrl.isAbsolute()
            && ("https".equals(apiBaseUrl.getScheme()) || "http".equals(apiBaseUrl.getScheme()))
            && apiBaseUrl.getHost() != null
            && apiBaseUrl.getQuery() == null
            && apiBaseUrl.getFragment() == null);
  }

  @AssertTrue(message = "app.api-base-url must use HTTPS when app.require-https is true")
  public boolean isApiBaseUrlHttpsWhenRequired() {
    return apiBaseUrl == null || !requireHttps || "https".equals(apiBaseUrl.getScheme());
  }
}
