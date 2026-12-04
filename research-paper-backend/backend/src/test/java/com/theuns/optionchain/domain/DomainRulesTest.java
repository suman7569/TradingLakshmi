package com.theuns.optionchain.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Entity invariants that need no database (Step 3.1). */
class DomainRulesTest {

  static final Instant NOW = Instant.parse("2026-11-29T10:00:00Z");
  static final String HASH = "a".repeat(64);

  static User user() {
    return User.register(UUID.randomUUID(), "a@example.test", "a@example.test", "$argon2id$x", NOW);
  }

  @Test
  void newUsersArePendingAndVerificationActivates() {
    User u = user();
    assertThat(u.getStatus()).isEqualTo(UserStatus.PENDING_VERIFICATION);
    assertThat(u.getTokenVersion()).isZero();
    u.verifyEmail(NOW.plusSeconds(1));
    assertThat(u.getStatus()).isEqualTo(UserStatus.ACTIVE);
    assertThat(u.getEmailVerifiedAt()).isEqualTo(NOW.plusSeconds(1));
    u.changePasswordHash("$argon2id$y", NOW.plusSeconds(2));
    assertThat(u.getTokenVersion()).isEqualTo(1);
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "rt_rawTokenNotAHash",
        "ABCDEF",
        "",
        "gggggggggggggggggggggggggggggggggggggggggggggggggggggggggggggggg"
      })
  void onlyLowerHexSha256CanBeStoredAsATokenHash(String bad) {
    assertThatThrownBy(() -> TokenHashes.requireHex(bad))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> TokenHashes.requireHex(bad.toUpperCase()))
        .isInstanceOf(IllegalArgumentException.class);
    assertThat(TokenHashes.requireHex(HASH)).isEqualTo(HASH);
  }

  @Test
  void refreshTokenCannotOutliveItsFamilyAndRotationCaps() {
    User u = user();
    assertThatThrownBy(
            () ->
                RefreshToken.startFamily(
                    u,
                    UUID.randomUUID(),
                    HASH,
                    NOW,
                    NOW.plus(31, ChronoUnit.DAYS),
                    NOW.plus(30, ChronoUnit.DAYS),
                    null,
                    null,
                    null))
        .isInstanceOf(IllegalArgumentException.class);
    RefreshToken t =
        RefreshToken.startFamily(
            u,
            UUID.randomUUID(),
            HASH,
            NOW,
            NOW.plus(7, ChronoUnit.DAYS),
            NOW.plus(30, ChronoUnit.DAYS),
            null,
            null,
            null);
    assertThat(t.isUsable(NOW)).isTrue();
    RefreshToken next =
        t.rotate("b".repeat(64), NOW.plus(28, ChronoUnit.DAYS), NOW.plus(35, ChronoUnit.DAYS));
    assertThat(t.isUsable(NOW.plus(28, ChronoUnit.DAYS))).isFalse(); // rotated
    assertThat(next.getFamilyId()).isEqualTo(t.getFamilyId());
    assertThat(next.getExpiresAt()).isEqualTo(NOW.plus(30, ChronoUnit.DAYS));
    assertThat(next.isUsable(NOW.plus(31, ChronoUnit.DAYS))).isFalse(); // expired
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "password",
        "accessToken",
        "refresh_token",
        "apiKey",
        "secret",
        "code",
        "totpCode",
        "recovery_code"
      })
  void securityEventMetadataRefusesSecretLookingKeys(String key) {
    assertThatThrownBy(
            () ->
                SecurityEvent.of(
                    user(), SecurityEventType.LOGIN_FAILED, NOW, null, null, Map.of(key, "x")))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("not allowed");
  }

  @Test
  void securityEventMetadataIsSmallAndCopied() {
    Map<String, Object> many = new HashMap<>();
    for (int i = 0; i < 17; i++) {
      many.put("k" + i, i);
    }
    assertThatThrownBy(
            () -> SecurityEvent.of(user(), SecurityEventType.LOGIN_FAILED, NOW, null, null, many))
        .isInstanceOf(IllegalArgumentException.class);
    Map<String, Object> ok = new HashMap<>(Map.of("familyId", "f", "amr", "pwd"));
    SecurityEvent e =
        SecurityEvent.of(user(), SecurityEventType.LOGIN_SUCCESS, NOW, null, null, ok);
    ok.put("injected", "later");
    assertThat(e.getMetadata()).doesNotContainKey("injected");
  }

  @Test
  void ipBytesAreDefensivelyCopied() {
    byte[] ip = {1, 2, 3, 4};
    Consent c = Consent.accept(user(), ConsentDocument.TERMS, "v1", NOW, ip, null);
    ip[0] = 9;
    assertThat(c.getIp()).containsExactly(1, 2, 3, 4);
  }

  @Test
  void changeEmailTokensRequireTheNewAddress() {
    assertThatThrownBy(() -> EmailVerificationToken.changeEmail(user(), HASH, null, NOW, NOW))
        .isInstanceOf(NullPointerException.class);
    assertThat(EmailVerificationToken.verifyEmail(user(), HASH, NOW, NOW).getNewEmail()).isNull();
  }
}
