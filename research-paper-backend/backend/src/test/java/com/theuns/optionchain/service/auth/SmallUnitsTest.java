package com.theuns.optionchain.service.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.theuns.optionchain.common.id.UuidV7;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** EmailNormalizer, OneTimeTokens, UuidV7. */
class SmallUnitsTest {

  @Test
  void emailNormalisationIsTrimNfcLowerCaseOnly() {
    assertThat(EmailNormalizer.normalize("  Asha.Verma+News@Example.TEST "))
        .isEqualTo("asha.verma+news@example.test");
    // NFC: "a" + combining acute == precomposed "á"
    assertThat(EmailNormalizer.normalize("á@x.test")).isEqualTo("á@x.test");
    assertThat(EmailNormalizer.normalize(null)).isNull();
  }

  @Test
  void tokensAre43CharBase64UrlAndOnlyTheirSha256HexIsStored() {
    OneTimeTokens t = new OneTimeTokens();
    Set<String> seen = new HashSet<>();
    for (int i = 0; i < 200; i++) {
      String token = t.newToken();
      assertThat(token).matches("^[A-Za-z0-9_-]{43}$");
      assertThat(t.looksValid(token)).isTrue();
      seen.add(token);
    }
    assertThat(seen).hasSize(200);
    assertThat(t.hash("abc"))
        .isEqualTo(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"); // SHA-256 vector
    assertThat(t.looksValid("short")).isFalse();
    assertThat(t.looksValid(null)).isFalse();
    assertThat(t.looksValid("a".repeat(42) + "=")).isFalse();
  }

  @Test
  void uuidV7HasVersion7VariantAndTimeOrder() {
    Clock t1 = Clock.fixed(Instant.parse("2026-11-29T10:00:00Z"), ZoneOffset.UTC);
    Clock t2 = Clock.fixed(Instant.parse("2026-11-29T10:00:01Z"), ZoneOffset.UTC);
    UUID a = UuidV7.next(t1);
    UUID b = UuidV7.next(t2);
    assertThat(a.version()).isEqualTo(7);
    assertThat(a.variant()).isEqualTo(2);
    assertThat(a.getMostSignificantBits() >>> 16).isEqualTo(t1.millis());
    assertThat(a.toString().compareTo(b.toString())).isNegative(); // later ms sorts later
    assertThat(UuidV7.next(t1)).isNotEqualTo(a);
  }
}
