package com.theuns.optionchain.service.auth;

import java.text.Normalizer;
import java.util.Locale;

/**
 * DATA_DESIGN 1.3: trim, Unicode NFC, lower-case with Locale.ROOT. Uniqueness is decided on this
 * value (utf8mb4_0900_bin = exact bytes). Gmail dots and +tags are NOT removed (different strings
 * are different accounts).
 */
public final class EmailNormalizer {

  private EmailNormalizer() {}

  public static String normalize(String email) {
    if (email == null) {
      return null;
    }
    return Normalizer.normalize(email.trim(), Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
  }
}
