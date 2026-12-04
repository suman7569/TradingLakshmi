package com.theuns.optionchain.domain;

import java.util.regex.Pattern;

/** Token hashes are lower-case hex SHA-256 (CHAR(64) ascii_bin, DATA_DESIGN 1.1). */
public final class TokenHashes {

  private static final Pattern HEX64 = Pattern.compile("^[0-9a-f]{64}$");

  private TokenHashes() {}

  /** Rejects anything that is not a 64-char lower-case hex hash (e.g. a raw token by mistake). */
  public static String requireHex(String hash) {
    if (hash == null || !HEX64.matcher(hash).matches()) {
      throw new IllegalArgumentException("token hash must be 64 lower-case hex characters");
    }
    return hash;
  }
}
