package com.theuns.optionchain.security.jwt;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.nimbusds.jose.proc.DefaultJOSEObjectTypeVerifier;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;
import com.theuns.optionchain.config.AppProperties;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.repo.UserRepository;
import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtClaimValidator;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtIssuerValidator;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

/**
 * Access-token validation for the resource-server filter (ADR-015): signature by {@code kid} with
 * ES256 ONLY (alg=none, HS256 and RS256 are refused), {@code typ: at+jwt}, issuer, audience,
 * exp/nbf with the configured skew, and the token_version check.
 */
@Configuration(proxyBeanMethods = false)
public class JwtDecoderConfig {

  @Bean
  JwtDecoder jwtDecoder(
      JwtKeys keys, AuthProperties auth, AppProperties app, UserRepository users) {
    DefaultJWTProcessor<SecurityContext> processor = new DefaultJWTProcessor<>();
    processor.setJWSKeySelector(
        new JWSVerificationKeySelector<>(
            JWSAlgorithm.ES256, new ImmutableJWKSet<>(keys.verificationKeys())));
    processor.setJWSTypeVerifier(new DefaultJOSEObjectTypeVerifier<>(JwtService.ACCESS_TOKEN_TYPE));
    // Claim checks are done by Spring's validators below (with our skew), not by Nimbus defaults.
    processor.setJWTClaimsSetVerifier((claims, context) -> {});
    NimbusJwtDecoder decoder = new NimbusJwtDecoder(processor);
    AuthProperties.AccessToken cfg = auth.accessToken();
    List<OAuth2TokenValidator<Jwt>> validators =
        List.of(
            new JwtClaimValidator<Object>("exp", java.util.Objects::nonNull), // exp is mandatory
            new JwtTimestampValidator(cfg.clockSkew()),
            new JwtIssuerValidator(JwtService.issuer(app)),
            new JwtClaimValidator<List<String>>(
                "aud", aud -> aud != null && aud.contains(cfg.audience())),
            new TokenVersionValidator(users, cfg.versionCacheTtl()));
    decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(validators));
    return decoder;
  }
}
