package com.theuns.optionchain.security.jwt;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.KeyUse;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.theuns.optionchain.config.AuthProperties;
import java.text.ParseException;
import java.time.Clock;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Signing / verification keys for access tokens (ADR-007: ES256 only). Loaded from the JWK set in
 * {@code app.auth.access-token.keys} (JWT_KEYS); {@code active-kid} names the key that signs, every
 * key in the set verifies (rotation procedure: docs/RUNBOOK.md). With no keys configured, startup
 * fails unless a throw-away key is explicitly allowed (local/test profiles only).
 */
@Component
public class JwtKeys {

  private static final Logger log = LoggerFactory.getLogger(JwtKeys.class);

  private final JWKSet all;
  private final ECKey active;

  public JwtKeys(AuthProperties properties, Clock clock) {
    AuthProperties.AccessToken cfg = properties.accessToken();
    if (cfg.keys() == null || cfg.keys().isBlank()) {
      if (!cfg.ephemeralKeyAllowed()) {
        throw new IllegalStateException(
            "app.auth.access-token.keys (JWT_KEYS) is not set - see docs/RUNBOOK.md");
      }
      this.active = generate("ephemeral-" + clock.millis());
      this.all = new JWKSet(active);
      log.warn(
          "Using a generated throw-away JWT key ({}); tokens die on restart", active.getKeyID());
      return;
    }
    try {
      this.all = JWKSet.parse(cfg.keys());
    } catch (ParseException e) {
      throw new IllegalStateException("JWT_KEYS is not a valid JWK set", e);
    }
    for (JWK key : all.getKeys()) {
      if (!(key instanceof ECKey ec)
          || !Curve.P_256.equals(ec.getCurve())
          || key.getKeyID() == null) {
        throw new IllegalStateException("Every JWT key must be an EC P-256 key with a kid (ES256)");
      }
    }
    JWK chosen = all.getKeyByKeyId(cfg.activeKid());
    if (!(chosen instanceof ECKey ec) || !ec.isPrivate()) {
      throw new IllegalStateException(
          "app.auth.access-token.active-kid must name a key in JWT_KEYS that has its private part");
    }
    this.active = ec;
    log.info(
        "JWT keys loaded: active kid {}, {} key(s) for verification",
        active.getKeyID(),
        all.size());
  }

  /** The signing key (with private part). */
  public ECKey active() {
    return active;
  }

  /** Public parts of every key, for verification by kid. */
  public JWKSet verificationKeys() {
    return all.toPublicJWKSet();
  }

  public List<String> kids() {
    return all.getKeys().stream().map(JWK::getKeyID).toList();
  }

  static ECKey generate(String kid) {
    try {
      return new ECKeyGenerator(Curve.P_256).keyID(kid).keyUse(KeyUse.SIGNATURE).generate();
    } catch (JOSEException e) {
      throw new IllegalStateException("Could not generate EC key", e);
    }
  }
}
