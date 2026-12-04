package com.theuns.optionchain.service.auth;

import java.security.SecureRandom;
import java.util.Base64;
import org.springframework.stereotype.Component;

/**
 * Opaque refresh tokens (AUTH_DESIGN 5.3): {@code rt_} + 32 random bytes (256 bits) base64url = 46
 * chars; the prefix lets secret scanners recognise leaked tokens. Only the SHA-256 hex hash of the
 * whole string is stored.
 */
@Component
public class RefreshTokens {

  public static final String PREFIX = "rt_";
  private static final SecureRandom RANDOM = new SecureRandom();
  private static final Base64.Encoder ENCODER = Base64.getUrlEncoder().withoutPadding();

  private final OneTimeTokens hasher;

  public RefreshTokens(OneTimeTokens hasher) {
    this.hasher = hasher;
  }

  public String newToken() {
    byte[] bytes = new byte[32];
    RANDOM.nextBytes(bytes);
    return PREFIX + ENCODER.encodeToString(bytes);
  }

  public String hash(String token) {
    return hasher.hash(token);
  }

  public boolean looksValid(String token) {
    return token != null && token.matches("^rt_[A-Za-z0-9_-]{43}$");
  }
}
