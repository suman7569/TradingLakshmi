package com.theuns.optionchain.security.jwt;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.theuns.optionchain.common.id.UuidV7;
import com.theuns.optionchain.config.AppProperties;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.User;
import java.time.Clock;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import org.springframework.stereotype.Service;

/**
 * Issues access tokens (AUTH_DESIGN 5.1): ES256, header {@code kid} + {@code typ: at+jwt}; claims
 * iss, aud, sub (= user public_id, never the BIGINT id), iat, exp, jti (UUIDv7), ver
 * (token_version), amr, auth_time. Nothing else - no email, nothing Kite/Gemini (A1).
 */
@Service
public class JwtService {

  public static final JOSEObjectType ACCESS_TOKEN_TYPE = new JOSEObjectType("at+jwt");

  private final JwtKeys keys;
  private final AuthProperties.AccessToken cfg;
  private final String issuer;
  private final Clock clock;

  public JwtService(JwtKeys keys, AuthProperties auth, AppProperties app, Clock clock) {
    this.keys = keys;
    this.cfg = auth.accessToken();
    this.issuer = issuer(app);
    this.clock = clock;
  }

  public record AccessToken(String value, Instant expiresAt) {}

  public AccessToken issue(User user, Instant authTime) {
    return issue(user, authTime, null);
  }

  /**
   * {@code sid} = the refresh-token family (session) the token belongs to, so "keep the current
   * session" (password change) and "current" in a session list can be decided server-side.
   */
  public AccessToken issue(User user, Instant authTime, java.util.UUID sessionId) {
    Instant now = clock.instant();
    Instant exp = now.plus(cfg.ttl());
    JWTClaimsSet claims =
        new JWTClaimsSet.Builder()
            .issuer(issuer)
            .audience(cfg.audience())
            .subject(user.getPublicId().toString())
            .issueTime(Date.from(now))
            .expirationTime(Date.from(exp))
            .jwtID(UuidV7.next(clock).toString())
            .claim("ver", user.getTokenVersion())
            .claim("amr", List.of("pwd"))
            .claim("auth_time", authTime.getEpochSecond())
            .claim("sid", sessionId == null ? null : sessionId.toString())
            .build();
    JWSHeader header =
        new JWSHeader.Builder(JWSAlgorithm.ES256)
            .keyID(keys.active().getKeyID())
            .type(ACCESS_TOKEN_TYPE)
            .build();
    SignedJWT jwt = new SignedJWT(header, claims);
    try {
      jwt.sign(new ECDSASigner(keys.active()));
    } catch (JOSEException e) {
      throw new IllegalStateException("Could not sign access token", e);
    }
    return new AccessToken(jwt.serialize(), exp);
  }

  static String issuer(AppProperties app) {
    String base = app.apiBaseUrl().toString();
    return base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
  }
}
