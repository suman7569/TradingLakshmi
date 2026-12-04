package com.theuns.optionchain.service.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import org.springframework.stereotype.Component;

/**
 * Email/reset tokens (AUTH_DESIGN 3): 32 bytes from SecureRandom, base64url without padding (43
 * chars). Only {@link #hash} (SHA-256, lower-case hex) is ever stored.
 */
@Component
public class OneTimeTokens {

  private static final SecureRandom RANDOM = new SecureRandom();
  private static final Base64.Encoder ENCODER = Base64.getUrlEncoder().withoutPadding();

  public String newToken() {
    byte[] bytes = new byte[32];
    RANDOM.nextBytes(bytes);
    return ENCODER.encodeToString(bytes);
  }

  public String hash(String token) {
    try {
      return HexFormat.of()
          .formatHex(
              MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 not available", e);
    }
  }

  /** Shape check before any database lookup (43 base64url chars). */
  public boolean looksValid(String token) {
    return token != null && token.matches("^[A-Za-z0-9_-]{43}$");
  }
}
