package com.theuns.optionchain.service.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.theuns.optionchain.support.TestAuthProperties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.io.DefaultResourceLoader;

class PasswordPolicyTest {

  final PasswordPolicy policy =
      new PasswordPolicy(TestAuthProperties.defaults(), new DefaultResourceLoader());

  @Test
  void acceptsLongPassphrasesWithoutCompositionRules() {
    assertThat(policy.check("correct horse battery staple", "asha@example.test")).isEmpty();
    assertThat(policy.check("all lowercase words only", null)).isEmpty(); // no digit/symbol needed
  }

  @Test
  void lengthIsCountedInCodePointsAfterNfkc() {
    assertThat(policy.check("short pass", null)).containsExactly(PasswordPolicy.TOO_SHORT);
    // 12 emoji = 12 code points (24 UTF-16 chars): accepted
    assertThat(policy.check("😀".repeat(12), null)).isEmpty();
    assertThat(policy.check("😀".repeat(11), null)).containsExactly(PasswordPolicy.TOO_SHORT);
    assertThat(policy.check("x".repeat(129), null)).containsExactly(PasswordPolicy.TOO_LONG);
    assertThat(policy.check("x".repeat(128), null)).isEmpty();
  }

  @Test
  void spacesAreKeptNotTrimmed() {
    assertThat(policy.check("   eleven ch", null)).isEmpty(); // 12 incl. leading spaces
  }

  @ParameterizedTest
  @ValueSource(strings = {"qwertyuiopasdfghjkl", "QWERTYUIOPASDFGHJKL", "123456789012"})
  void commonPasswordsFromTheDenyListAreRejectedCaseInsensitively(String password) {
    assertThat(policy.check(password, null)).contains(PasswordPolicy.COMMON);
  }

  @Test
  void passwordMustNotContainTheEmailLocalPart() {
    assertThat(policy.check("my name is ashaverma!", "ashaverma@example.test"))
        .containsExactly(PasswordPolicy.CONTAINS_EMAIL);
    assertThat(policy.check("ab is a long passphrase", "ab@example.test"))
        .isEmpty(); // too short to check
  }

  @Test
  void denyListIsLoadedAndNeverEmpty() {
    assertThat(policy.denyListSize()).isGreaterThan(1000);
  }
}
