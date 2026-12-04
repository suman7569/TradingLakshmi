package com.theuns.optionchain.repo;

import static org.assertj.core.api.Assertions.assertThat;

import com.theuns.optionchain.domain.Consent;
import com.theuns.optionchain.domain.ConsentDocument;
import com.theuns.optionchain.domain.EmailVerificationToken;
import com.theuns.optionchain.domain.PasswordResetToken;
import com.theuns.optionchain.domain.RefreshToken;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * DATA_DESIGN 2.4 CascadeDeleteTest: deleting a user removes every child row (ON DELETE CASCADE).
 */
class CascadeDeleteIT extends RepositoryITBase {

  static final List<String> CHILD_TABLES =
      List.of(
          "consents",
          "email_verification_tokens",
          "password_reset_tokens",
          "refresh_tokens",
          "security_events");

  @Autowired ConsentRepository consents;
  @Autowired EmailVerificationTokenRepository emailTokens;
  @Autowired PasswordResetTokenRepository resetTokens;
  @Autowired RefreshTokenRepository refreshTokens;
  @Autowired SecurityEventRepository events;

  void giveEverything(User u, String seed) {
    consents.save(Consent.accept(u, ConsentDocument.TERMS, "v1", NOW, null, null));
    emailTokens.save(
        EmailVerificationToken.verifyEmail(u, hash(seed + "e"), NOW, plus(1, ChronoUnit.DAYS)));
    resetTokens.save(
        PasswordResetToken.issue(u, hash(seed + "p"), NOW, plus(1, ChronoUnit.HOURS), null));
    refreshTokens.save(
        RefreshToken.startFamily(
            u,
            UUID.randomUUID(),
            hash(seed + "r"),
            NOW,
            plus(7, ChronoUnit.DAYS),
            plus(30, ChronoUnit.DAYS),
            null,
            null,
            null));
    events.save(SecurityEvent.of(u, SecurityEventType.REGISTERED, NOW, null, null, null));
  }

  @Test
  void deletingAUserRemovesAllOfItsChildRowsAndNothingElse() {
    User doomed = newUser();
    User kept = newUser();
    giveEverything(doomed, "d");
    giveEverything(kept, "k");
    flushAndClear();
    CHILD_TABLES.forEach(t -> assertThat(count(t)).as(t).isEqualTo(2));
    jdbc.update("DELETE FROM users WHERE id = ?", doomed.getId());
    for (String table : CHILD_TABLES) {
      Integer left =
          jdbc.queryForObject(
              "SELECT COUNT(*) FROM " + table + " WHERE user_id = ?",
              Integer.class,
              doomed.getId());
      assertThat(left).as(table + " rows of the deleted user").isZero();
      assertThat(count(table)).as(table + " rows of the other user").isEqualTo(1);
    }
  }

  @Test
  void everyForeignKeyIsDeclaredWithCascadeAndRestrict() {
    List<String> rules =
        jdbc.queryForList(
            "SELECT CONCAT(TABLE_NAME, ':', DELETE_RULE, ':', UPDATE_RULE) FROM"
                + " information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()"
                + " ORDER BY TABLE_NAME",
            String.class);
    assertThat(rules)
        .containsExactly(
            "consents:CASCADE:RESTRICT",
            "email_verification_tokens:CASCADE:RESTRICT",
            "password_reset_tokens:CASCADE:RESTRICT",
            "refresh_tokens:CASCADE:RESTRICT",
            "security_events:CASCADE:RESTRICT");
  }

  @Test
  void everyTimeColumnIsDatetime6() {
    List<String> wrong =
        jdbc.queryForList(
            "SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME, ' ', COLUMN_TYPE) FROM"
                + " information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND (COLUMN_NAME"
                + " LIKE '%\\_at' OR DATA_TYPE IN ('datetime','timestamp')) AND TABLE_NAME <>"
                + " 'flyway_schema_history' AND COLUMN_TYPE <> 'datetime(6)'",
            String.class);
    assertThat(wrong).isEmpty();
  }
}
