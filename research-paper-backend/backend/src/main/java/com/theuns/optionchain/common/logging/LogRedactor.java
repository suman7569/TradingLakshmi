package com.theuns.optionchain.common.logging;

import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Secret redaction rules for logs (CLAUDE.md B5, OPS-01). Same rules as the extension logger
 * (packages/shared/src/logger/redact.ts) so both sides mask the same things.
 *
 * <ul>
 *   <li>Keys: a field whose name contains a sensitive word, compared case-insensitively and
 *       ignoring separators ({@code apiKey}, {@code api_key}, {@code X-API-KEY} all match).
 *   <li>Values: credential shapes inside free text (Bearer, JWT, {@code password=...}, {@code
 *       ?token=...}).
 * </ul>
 */
public final class LogRedactor {

  public static final String MASK = "[REDACTED]";

  private static final List<String> SENSITIVE_KEY_PARTS =
      List.of(
          "password",
          "passphrase",
          "token",
          "secret",
          "apikey",
          "authorization",
          "cookie",
          "credential",
          "checksum",
          "privatekey",
          "recoverycode",
          "totp");

  private record Rule(Pattern pattern, String replacement) {}

  private static final List<Rule> VALUE_RULES =
      List.of(
          new Rule(Pattern.compile("(?i)\\bBearer\\s+[^\\s\"',;]+"), "Bearer " + MASK),
          new Rule(Pattern.compile("(?i)\\bBasic\\s+[A-Za-z0-9+/=]{8,}"), "Basic " + MASK),
          new Rule(Pattern.compile("(?i)\\btoken\\s+[^\\s:\"',;]+:[^\\s\"',;]+"), "token " + MASK),
          new Rule(
              Pattern.compile("\\beyJ[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]*"),
              MASK),
          // key=value / key: value / "key":"value" - the key may carry any prefix (newPassword,
          // client_secret, request_token, x-api-key, ...). Step 2.7 review: prefixes were missed.
          new Rule(
              Pattern.compile(
                  "(?i)\\b([A-Za-z0-9_-]*(?:password|passphrase|secret|api[_-]?key|token|checksum"
                      + "|totp|recovery[_-]?code)[A-Za-z0-9_-]*\"?\\s*[:=]\\s*\"?)[^\\s,;\"'&}]+"),
              "$1" + MASK),
          // Query parameters without such a key word in the name (e.g. ?key=, ?code=).
          new Rule(Pattern.compile("(?i)([?&](?:key|code)=)[^&\\s#\"']+"), "$1" + MASK),
          new Rule(Pattern.compile("\\bAIza[0-9A-Za-z_-]{30,}"), MASK));

  private LogRedactor() {}

  public static boolean isSensitiveKey(String key) {
    if (key == null) {
      return false;
    }
    String normalised = key.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
    for (String part : SENSITIVE_KEY_PARTS) {
      if (normalised.contains(part)) {
        return true;
      }
    }
    return false;
  }

  public static String redactText(String text) {
    if (text == null || text.isEmpty()) {
      return text;
    }
    String out = text;
    for (Rule rule : VALUE_RULES) {
      out = rule.pattern().matcher(out).replaceAll(rule.replacement());
    }
    return out;
  }
}
