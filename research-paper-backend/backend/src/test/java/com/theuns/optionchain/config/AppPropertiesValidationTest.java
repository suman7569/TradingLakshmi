package com.theuns.optionchain.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

/** Required settings are validated at startup; invalid or missing values stop the context. */
class AppPropertiesValidationTest {

  private static final String ORIGIN = "chrome-extension://meifdjhfogjajeieamkoadpeigcaglpp";

  /** Only AppProperties (AuthProperties has its own defaults in application.yml). */
  @org.springframework.boot.context.properties.EnableConfigurationProperties(AppProperties.class)
  static class OnlyAppProperties {}

  private final ApplicationContextRunner runner =
      new ApplicationContextRunner().withUserConfiguration(OnlyAppProperties.class);

  private ApplicationContextRunner valid() {
    return runner.withPropertyValues(
        "app.api-base-url=https://api.example.org",
        "app.cors.allowed-origins=" + ORIGIN,
        "app.cors.max-age=600s",
        "app.mail.from=no-reply@example.org",
        "app.legal.terms-version=t1",
        "app.legal.privacy-version=p1");
  }

  @Test
  void missingLegalVersionsFail() {
    valid()
        .withPropertyValues("app.legal.terms-version=")
        .run(ctx -> assertThat(ctx.getStartupFailure()).hasStackTraceContaining("termsVersion"));
  }

  @Test
  void validSettingsBind() {
    valid()
        .run(
            ctx -> {
              assertThat(ctx).hasNotFailed();
              AppProperties p = ctx.getBean(AppProperties.class);
              assertThat(p.cors().allowedOrigins()).containsExactly(ORIGIN);
              assertThat(p.cors().maxAge()).hasSeconds(600);
            });
  }

  @Test
  void commaSeparatedOriginsFromTheEnvironmentBind() {
    valid()
        .withPropertyValues(
            "app.cors.allowed-origins="
                + ORIGIN
                + ",chrome-extension://abcdefghijklmnopabcdefghijklmnop")
        .run(
            ctx -> assertThat(ctx.getBean(AppProperties.class).cors().allowedOrigins()).hasSize(2));
  }

  @Test
  void missingEverythingFailsFast() {
    runner.run(ctx -> assertThat(ctx).hasFailed());
  }

  @Test
  void missingApiBaseUrlFails() {
    valid()
        .withPropertyValues("app.api-base-url=")
        .run(ctx -> assertThat(ctx.getStartupFailure()).hasStackTraceContaining("apiBaseUrl"));
  }

  @Test
  void relativeApiBaseUrlFails() {
    valid()
        .withPropertyValues("app.api-base-url=/relative")
        .run(
            ctx ->
                assertThat(ctx.getStartupFailure())
                    .hasStackTraceContaining("absolute http(s) URL"));
  }

  @Test
  void productionApiBaseUrlMustUseHttps() {
    valid()
        .withPropertyValues("app.require-https=true", "app.api-base-url=http://api.example.org")
        .run(
            ctx ->
                assertThat(ctx.getStartupFailure())
                    .hasStackTraceContaining("must use HTTPS when app.require-https is true"));
  }

  @Test
  void localHttpBaseUrlIsAllowedWhenHttpsIsNotRequired() {
    valid()
        .withPropertyValues("app.api-base-url=http://localhost:8080")
        .run(ctx -> assertThat(ctx).hasNotFailed());
  }

  @Test
  void wildcardOrWebOriginsAreRejected() {
    for (String bad : new String[] {"*", "https://evil.example", "chrome-extension://short", ""}) {
      valid()
          .withPropertyValues("app.cors.allowed-origins=" + bad)
          .run(ctx -> assertThat(ctx).as(bad).hasFailed());
    }
  }

  @Test
  void invalidMailFromFails() {
    valid()
        .withPropertyValues("app.mail.from=not-an-email")
        .run(ctx -> assertThat(ctx.getStartupFailure()).hasStackTraceContaining("mail.from"));
  }
}
