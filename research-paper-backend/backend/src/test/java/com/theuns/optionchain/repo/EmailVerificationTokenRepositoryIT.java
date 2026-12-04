package com.theuns.optionchain.repo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.theuns.optionchain.domain.EmailTokenPurpose;
import com.theuns.optionchain.domain.EmailVerificationToken;
import com.theuns.optionchain.domain.User;
import java.time.temporal.ChronoUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataIntegrityViolationException;

class EmailVerificationTokenRepositoryIT extends RepositoryITBase {

  @Autowired EmailVerificationTokenRepository tokens;

  @Test
  void findsByHashAndKeepsChangeEmailTarget() {
    User u = newUser();
    tokens.save(EmailVerificationToken.verifyEmail(u, hash("v1"), NOW, plus(24, ChronoUnit.HOURS)));
    tokens.save(
        EmailVerificationToken.changeEmail(
            u, hash("c1"), "new@example.test", NOW, plus(24, ChronoUnit.HOURS)));
    flushAndClear();
    EmailVerificationToken v = tokens.findByTokenHash(hash("v1")).orElseThrow();
    assertThat(v.getPurpose()).isEqualTo(EmailTokenPurpose.VERIFY_EMAIL);
    assertThat(v.getNewEmail()).isNull();
    assertThat(tokens.findByTokenHash(hash("c1")).orElseThrow().getNewEmail())
        .isEqualTo("new@example.test");
    assertThat(tokens.findByTokenHash(hash("unknown"))).isEmpty();
  }

  @Test
  void duplicateHashIsRejected() {
    User u = newUser();
    tokens.saveAndFlush(
        EmailVerificationToken.verifyEmail(u, hash("same"), NOW, plus(1, ChronoUnit.HOURS)));
    assertThatThrownBy(
            () ->
                tokens.saveAndFlush(
                    EmailVerificationToken.verifyEmail(
                        u, hash("same"), NOW, plus(1, ChronoUnit.HOURS))))
        .isInstanceOf(DataIntegrityViolationException.class)
        .hasStackTraceContaining("uq_evt_token_hash");
  }

  @Test
  void supersedeTouchesOnlyThatUsersUnusedTokensOfThatPurpose() {
    User a = newUser();
    User b = newUser();
    tokens.save(EmailVerificationToken.verifyEmail(a, hash("a1"), NOW, plus(1, ChronoUnit.DAYS)));
    tokens.save(EmailVerificationToken.verifyEmail(a, hash("a2"), NOW, plus(1, ChronoUnit.DAYS)));
    tokens.save(
        EmailVerificationToken.changeEmail(
            a, hash("a3"), "x@example.test", NOW, plus(1, ChronoUnit.DAYS)));
    tokens.save(EmailVerificationToken.verifyEmail(b, hash("b1"), NOW, plus(1, ChronoUnit.DAYS)));
    em.flush();
    int n = tokens.supersedeUnused(a.getId(), EmailTokenPurpose.VERIFY_EMAIL, NOW.plusSeconds(5));
    assertThat(n).isEqualTo(2);
    assertThat(tokens.findByTokenHash(hash("a1")).orElseThrow().getUsedAt()).isNotNull();
    assertThat(tokens.findByTokenHash(hash("a3")).orElseThrow().getUsedAt()).isNull();
    assertThat(tokens.findByTokenHash(hash("b1")).orElseThrow().getUsedAt()).isNull();
  }

  @Test
  void deleteExpiredBeforeRemovesOnlyExpired() {
    User u = newUser();
    tokens.save(EmailVerificationToken.verifyEmail(u, hash("old"), NOW, NOW.plusSeconds(1)));
    tokens.save(EmailVerificationToken.verifyEmail(u, hash("new"), NOW, plus(2, ChronoUnit.DAYS)));
    em.flush();
    assertThat(tokens.deleteExpiredBefore(plus(1, ChronoUnit.DAYS))).isEqualTo(1);
    assertThat(tokens.findByTokenHash(hash("new"))).isPresent();
  }

  @Test
  void checksHold() {
    User u = newUser();
    flushAndClear();
    String insert =
        "INSERT INTO email_verification_tokens (user_id, purpose, token_hash, new_email,"
            + " created_at, expires_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))";
    assertThatThrownBy(() -> jdbc.update(insert, u.getId(), "CHANGE_EMAIL", hash("n1"), null))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("ck_evt_new_email");
    assertThatThrownBy(() -> jdbc.update(insert, u.getId(), "verify_email", hash("n2"), null))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("ck_evt_purpose");
  }

  @Test
  void lookupsAreIndexBacked() {
    User u = newUser();
    tokens.save(EmailVerificationToken.verifyEmail(u, hash("ix"), NOW, plus(1, ChronoUnit.DAYS)));
    assertThat(
            explainKey("SELECT id FROM email_verification_tokens WHERE token_hash = ?", hash("ix")))
        .isEqualTo("uq_evt_token_hash");
    assertThat(
            explainKey(
                "SELECT id FROM email_verification_tokens WHERE user_id = ? AND purpose ="
                    + " 'VERIFY_EMAIL' AND used_at IS NULL",
                u.getId()))
        .isEqualTo("ix_evt_user_purpose");
  }
}
