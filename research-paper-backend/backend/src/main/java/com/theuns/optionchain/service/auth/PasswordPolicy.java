package com.theuns.optionchain.service.auth;

import com.theuns.optionchain.config.AuthProperties;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.springframework.core.io.ResourceLoader;
import org.springframework.stereotype.Component;

/**
 * Password policy (AUTH_DESIGN 2, NIST SP 800-63B style): 12..128 Unicode code points after NFKC;
 * no composition rules; not in the common-password deny-list (case-insensitive); must not equal or
 * contain the email local part. Spaces allowed, never trimmed. Returns violation codes for
 * problem+json {@code errors[]}; never logs or returns the password.
 */
@Component
public class PasswordPolicy {

  public static final String TOO_SHORT = "PASSWORD_TOO_SHORT";
  public static final String TOO_LONG = "PASSWORD_TOO_LONG";
  public static final String COMMON = "PASSWORD_COMMON";
  public static final String CONTAINS_EMAIL = "PASSWORD_CONTAINS_EMAIL";

  /** Local parts shorter than this are too generic to forbid inside a password. */
  private static final int MIN_LOCAL_PART_TO_CHECK = 3;

  private final int minLength;
  private final int maxLength;
  private final Set<String> denyList;

  public PasswordPolicy(AuthProperties properties, ResourceLoader resources) {
    this.minLength = properties.password().minLength();
    this.maxLength = properties.password().maxLength();
    this.denyList = load(resources, properties.password().denyList());
  }

  /** Violation codes; empty = acceptable. */
  public List<String> check(String password, String emailNormalized) {
    List<String> violations = new ArrayList<>();
    if (password == null) {
      violations.add(TOO_SHORT);
      return violations;
    }
    String normalized = Normalizer.normalize(password, Normalizer.Form.NFKC);
    int codePoints = normalized.codePointCount(0, normalized.length());
    if (codePoints < minLength) {
      violations.add(TOO_SHORT);
    }
    if (codePoints > maxLength) {
      violations.add(TOO_LONG);
    }
    String lower = normalized.toLowerCase(Locale.ROOT);
    if (denyList.contains(lower)) {
      violations.add(COMMON);
    }
    if (emailNormalized != null) {
      int at = emailNormalized.indexOf('@');
      String local = at > 0 ? emailNormalized.substring(0, at) : emailNormalized;
      if (local.length() >= MIN_LOCAL_PART_TO_CHECK && lower.contains(local)) {
        violations.add(CONTAINS_EMAIL);
      }
    }
    return violations;
  }

  int denyListSize() {
    return denyList.size();
  }

  private static Set<String> load(ResourceLoader resources, String location) {
    Set<String> entries = new HashSet<>();
    try (BufferedReader reader =
        new BufferedReader(
            new InputStreamReader(
                resources.getResource(location).getInputStream(), StandardCharsets.UTF_8))) {
      String line;
      while ((line = reader.readLine()) != null) {
        if (!line.isBlank() && !line.startsWith("#")) {
          entries.add(
              Normalizer.normalize(line.strip(), Normalizer.Form.NFKC).toLowerCase(Locale.ROOT));
        }
      }
    } catch (IOException e) {
      // Fail fast: running without the deny-list would silently weaken the policy.
      throw new IllegalStateException("Password deny-list not readable: " + location, e);
    }
    if (entries.isEmpty()) {
      throw new IllegalStateException("Password deny-list is empty: " + location);
    }
    return Set.copyOf(entries);
  }
}
