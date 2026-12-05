package com.theuns.optionchain.security.jwt;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.PlainHeader;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.PlainJWT;
import com.nimbusds.jwt.SignedJWT;
import com.theuns.optionchain.config.AppProperties;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.support.TestAuthProperties;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Date;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;

/** ADR-007 / ADR-015 / AUTH_DESIGN 5.1: what the access-token decoder accepts and refuses. */
class JwtSecurityTest {

  static final AppProperties APP =
      new AppProperties(
          URI.create("http://localhost:8080"),
          false,
          new AppProperties.Cors(
              List.of("chrome-extension://meifdjhfogjajeieamkoadpeigcaglpp"),
              Duration.ofMinutes(10)),
          new AppProperties.Mail("no-reply@example.test"),
          new AppProperties.Legal("t", "p"));
  static final String ISS = "http://localhost:8080";

  Clock clock = Clock.systemUTC();
  UserRepository users = mock(UserRepository.class);
  User user;
  ECKey active = JwtKeys.generate("2026-11-a");
  ECKey old = JwtKeys.generate("2026-08-a");

  AuthProperties auth(String keys, String activeKid, boolean ephemeral) {
    AuthProperties d = TestAuthProperties.defaults();
    return new AuthProperties(
        d.argon2(),
        d.password(),
        d.emailToken(),
        d.rateLimits(),
        new AuthProperties.AccessToken(
            Duration.ofMinutes(15),
            "optionchain-extension",
            Duration.ofSeconds(30),
            keys,
            activeKid,
            ephemeral,
            Duration.ZERO),
        d.refreshToken(),
        d.lockout(),
        d.deletion(),
        d.recentAuthWindow(),
        d.trustedProxies());
  }

  JwtKeys keys() {
    return new JwtKeys(
        auth(new JWKSet(List.of(active, old)).toString(false), "2026-11-a", false), clock);
  }

  JwtDecoder decoder(JwtKeys keys) {
    AuthProperties a = auth(new JWKSet(List.of(active, old)).toString(false), "2026-11-a", false);
    return new JwtDecoderConfig().jwtDecoder(keys, a, APP, users);
  }

  @BeforeEach
  void setUp() {
    user =
        User.register(UUID.randomUUID(), "a@example.test", "a@example.test", "$h", Instant.now());
    when(users.findByPublicId(user.getPublicId())).thenReturn(Optional.of(user));
  }

  JWTClaimsSet.Builder claims() {
    Instant now = Instant.now();
    return new JWTClaimsSet.Builder()
        .issuer(ISS)
        .audience("optionchain-extension")
        .subject(user.getPublicId().toString())
        .issueTime(Date.from(now))
        .expirationTime(Date.from(now.plusSeconds(600)))
        .claim("ver", 0);
  }

  String signed(ECKey key, String kid, JOSEObjectType typ, JWTClaimsSet c) throws Exception {
    SignedJWT jwt =
        new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.ES256).keyID(kid).type(typ).build(), c);
    jwt.sign(new ECDSASigner(key));
    return jwt.serialize();
  }

  @Test
  void issuedTokensCarryKidTypAndTheDesignedClaimsAndDecode() throws Exception {
    JwtKeys keys = keys();
    JwtService.AccessToken token =
        new JwtService(keys, auth(null, null, true), APP, clock).issue(user, Instant.now());
    SignedJWT parsed = SignedJWT.parse(token.value());
    assertThat(parsed.getHeader().getKeyID()).isEqualTo("2026-11-a");
    assertThat(parsed.getHeader().getType().getType()).isEqualTo("at+jwt");
    assertThat(parsed.getHeader().getAlgorithm()).isEqualTo(JWSAlgorithm.ES256);
    JWTClaimsSet c = parsed.getJWTClaimsSet();
    assertThat(c.getSubject())
        .isEqualTo(user.getPublicId().toString()); // public id, never the BIGINT
    assertThat(c.getClaims())
        .containsKeys("iss", "aud", "sub", "iat", "exp", "jti", "ver", "amr", "auth_time");
    assertThat(c.getClaims()).doesNotContainKeys("email", "name");
    assertThat(Duration.between(c.getIssueTime().toInstant(), c.getExpirationTime().toInstant()))
        .isEqualTo(Duration.ofMinutes(15));
    Jwt jwt = decoder(keys).decode(token.value());
    assertThat(jwt.getSubject()).isEqualTo(user.getPublicId().toString());
  }

  @Test
  void aTokenSignedWithAnOlderVerifyOnlyKeyStillValidatesDuringRotation() throws Exception {
    assertThat(
            decoder(keys())
                .decode(signed(old, "2026-08-a", JwtService.ACCESS_TOKEN_TYPE, claims().build())))
        .isNotNull();
  }

  @Test
  void refusesAlgNoneHs256ForeignKeysAndWrongType() throws Exception {
    JwtDecoder decoder = decoder(keys());
    String none =
        new PlainJWT(
                new PlainHeader.Builder().type(JwtService.ACCESS_TOKEN_TYPE).build(),
                claims().build())
            .serialize();
    SignedJWT hs =
        new SignedJWT(
            new JWSHeader.Builder(JWSAlgorithm.HS256)
                .keyID("2026-11-a")
                .type(JwtService.ACCESS_TOKEN_TYPE)
                .build(),
            claims().build());
    hs.sign(new MACSigner(new byte[32]));
    ECKey attacker = JwtKeys.generate("2026-11-a"); // same kid, different key
    for (String bad :
        List.of(
            none,
            hs.serialize(),
            signed(attacker, "2026-11-a", JwtService.ACCESS_TOKEN_TYPE, claims().build()),
            signed(active, "unknown-kid", JwtService.ACCESS_TOKEN_TYPE, claims().build()),
            signed(active, "2026-11-a", JOSEObjectType.JWT, claims().build()))) {
      assertThatThrownBy(() -> decoder.decode(bad)).isInstanceOf(JwtException.class);
    }
  }

  @Test
  void refusesExpiredWrongIssuerWrongAudienceMissingExpAndStaleVersion() throws Exception {
    JwtDecoder decoder = decoder(keys());
    Instant past = Instant.now().minusSeconds(3600);
    List<JWTClaimsSet> bad =
        List.of(
            claims()
                .issueTime(Date.from(past))
                .expirationTime(Date.from(past.plusSeconds(60)))
                .build(),
            claims().issuer("https://evil.example").build(),
            claims().audience("someone-else").build(),
            claims().expirationTime(null).build(),
            claims().claim("ver", 1).build(),
            claims().subject(UUID.randomUUID().toString()).build());
    for (JWTClaimsSet c : bad) {
      String token = signed(active, "2026-11-a", JwtService.ACCESS_TOKEN_TYPE, c);
      assertThatThrownBy(() -> decoder.decode(token))
          .as(c.toString())
          .isInstanceOf(JwtException.class);
    }
  }

  @Test
  void aTokenStopsValidatingWhenTheUsersTokenVersionMoves() throws Exception {
    JwtDecoder decoder = decoder(keys());
    String token = signed(active, "2026-11-a", JwtService.ACCESS_TOKEN_TYPE, claims().build());
    assertThat(decoder.decode(token)).isNotNull();
    user.incrementTokenVersion(Instant.now()); // logout-all / password change
    assertThatThrownBy(() -> decoder.decode(token)).isInstanceOf(JwtException.class);
  }

  @Test
  void keyConfigurationIsValidatedAtStartup() {
    assertThatThrownBy(() -> new JwtKeys(auth(null, null, false), clock))
        .hasMessageContaining("(JWT_KEYS) is not set");
    String set = new JWKSet(List.of(active, old)).toString(false);
    assertThatThrownBy(() -> new JwtKeys(auth(set, "missing", false), clock))
        .hasMessageContaining("active-kid");
    String publicOnly = new JWKSet(active.toPublicJWK()).toString(false);
    assertThatThrownBy(() -> new JwtKeys(auth(publicOnly, "2026-11-a", false), clock))
        .hasMessageContaining("private part");
    assertThat(
            new JwtKeys(auth(null, null, true), Clock.fixed(Instant.EPOCH, ZoneOffset.UTC)).kids())
        .containsExactly("ephemeral-0");
    assertThat(new JwtKeys(auth(set, "2026-11-a", false), clock).verificationKeys().getKeys())
        .allMatch(k -> !k.isPrivate()); // only public parts are used for verification
  }
}
