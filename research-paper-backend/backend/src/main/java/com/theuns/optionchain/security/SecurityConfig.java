package com.theuns.optionchain.security;

import com.theuns.optionchain.config.AppProperties;
import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.security.web.header.writers.StaticHeadersWriter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

/**
 * Security baseline (Step 2.4, CLAUDE.md B4, AUTH_DESIGN 11).
 *
 * <ul>
 *   <li>Stateless: no HTTP session, no cookies, CSRF off (bearer tokens only - AUTH_DESIGN 11).
 *   <li>Deny by default. Open: health/liveness/readiness, the public auth POSTs (register,
 *       verify-email, resend-verification), {@code /error}, and the static landing pages.
 *   <li>Security headers on; CORS only for the configured extension origins.
 * </ul>
 *
 * Access JWTs are validated by the resource-server filter (ADR-015, Step 3.3); controllers also use
 * method security (@PreAuthorize).
 */
@Configuration(proxyBeanMethods = false)
@EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfig {

  /** Strict CSP for a JSON API: nothing may load, nothing may frame it. */
  public static final String CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

  /** CSP of the backend landing pages (/app/**): only their own script, calls to this origin. */
  public static final String PAGE_CSP =
      "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self';"
          + " img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

  /** Public auth endpoints. Everything else needs a valid access JWT (Step 3.3). */
  static final String[] PUBLIC_AUTH_POSTS = {
    "/api/v1/auth/register",
    "/api/v1/auth/verify-email",
    "/api/v1/auth/resend-verification",
    "/api/v1/auth/login",
    "/api/v1/auth/refresh",
    "/api/v1/auth/forgot-password",
    "/api/v1/auth/reset-password",
    "/api/v1/account/email/confirm",
    "/api/v1/auth/cancel-deletion"
  };

  /**
   * Landing pages served by the backend (AUTH_DESIGN 3: the email link opens a page with a Confirm
   * button; the token stays in the URL fragment). Static, GET only, strict page CSP.
   */
  @Bean
  @Order(1)
  SecurityFilterChain landingPages(HttpSecurity http) throws Exception {
    http.securityMatcher("/app/**")
        .csrf(AbstractHttpConfigurer::disable)
        .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .httpBasic(AbstractHttpConfigurer::disable)
        .formLogin(AbstractHttpConfigurer::disable)
        .logout(AbstractHttpConfigurer::disable)
        .requestCache(AbstractHttpConfigurer::disable)
        .authorizeHttpRequests(
            auth ->
                auth.requestMatchers(HttpMethod.GET, "/app/**").permitAll().anyRequest().denyAll())
        .headers(
            h ->
                h.contentSecurityPolicy(csp -> csp.policyDirectives(PAGE_CSP))
                    .frameOptions(f -> f.deny())
                    .referrerPolicy(
                        r -> r.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER))
                    .httpStrictTransportSecurity(
                        hsts -> hsts.includeSubDomains(true).maxAgeInSeconds(31_536_000)));
    return http.build();
  }

  @Bean
  @Order(2)
  SecurityFilterChain apiSecurity(HttpSecurity http, ProblemSecurityHandlers handlers)
      throws Exception {
    http.csrf(AbstractHttpConfigurer::disable)
        .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .httpBasic(AbstractHttpConfigurer::disable)
        .formLogin(AbstractHttpConfigurer::disable)
        .logout(AbstractHttpConfigurer::disable)
        .requestCache(AbstractHttpConfigurer::disable)
        .cors(Customizer.withDefaults())
        .authorizeHttpRequests(
            auth ->
                auth.requestMatchers(
                        HttpMethod.GET,
                        "/actuator/health",
                        "/actuator/health/liveness",
                        "/actuator/health/readiness")
                    .permitAll()
                    .requestMatchers(HttpMethod.POST, PUBLIC_AUTH_POSTS)
                    .permitAll()
                    .requestMatchers("/error")
                    .permitAll()
                    // Every other route needs a valid access JWT (resource server below).
                    .anyRequest()
                    .authenticated())
        // Bearer access tokens validated by JwtDecoderConfig (ES256 only, iss/aud/exp/ver).
        .oauth2ResourceServer(
            rs ->
                rs.jwt(Customizer.withDefaults())
                    .authenticationEntryPoint(handlers.entryPoint())
                    .accessDeniedHandler(handlers.accessDeniedHandler()))
        .exceptionHandling(
            e ->
                e.authenticationEntryPoint(handlers.entryPoint())
                    .accessDeniedHandler(handlers.accessDeniedHandler()))
        .headers(
            h ->
                h.contentSecurityPolicy(csp -> csp.policyDirectives(CSP))
                    .frameOptions(f -> f.deny())
                    .referrerPolicy(
                        r -> r.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER))
                    .httpStrictTransportSecurity(
                        hsts -> hsts.includeSubDomains(true).maxAgeInSeconds(31_536_000))
                    .addHeaderWriter(
                        new StaticHeadersWriter(
                            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"))
                    .addHeaderWriter(
                        new StaticHeadersWriter("Cross-Origin-Resource-Policy", "same-origin")));
    return http.build();
  }

  /** CORS for /api/** only, exactly the configured extension origins (AUTH_DESIGN 11). */
  @Bean
  CorsConfigurationSource corsConfigurationSource(AppProperties properties) {
    CorsConfiguration api = new CorsConfiguration();
    api.setAllowedOrigins(List.copyOf(properties.cors().allowedOrigins()));
    api.setAllowedMethods(List.of("GET", "POST", "PATCH", "DELETE"));
    api.setAllowedHeaders(List.of("Authorization", "Content-Type"));
    api.setExposedHeaders(List.of("Retry-After", "X-Request-Id"));
    api.setAllowCredentials(false);
    api.setMaxAge(properties.cors().maxAge());
    UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
    source.registerCorsConfiguration("/api/**", api);
    return source;
  }
}
