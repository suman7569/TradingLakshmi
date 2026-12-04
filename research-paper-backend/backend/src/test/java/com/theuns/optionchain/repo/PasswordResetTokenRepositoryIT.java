package com.theuns.optionchain.repo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.theuns.optionchain.domain.PasswordResetToken;
import com.theuns.optionchain.domain.User;
import java.time.temporal.ChronoUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;

class PasswordResetTokenRepositoryIT extends RepositoryITBase {

  @Autowired PasswordResetTokenRepository tokens;

  @Test
  void findsByHashAndSupersedesOnlyThatUsersUnusedTokens() {
    User a = newUser();
    User b = newUser();
    byte[] ip = new byte[16]; // IPv6 fits VARBINARY(16)
    ip[15] = 1;
    tokens.save(PasswordResetToken.issue(a, hash("a1"), NOW, plus(1, ChronoUnit.HOURS), ip));
    tokens.save(PasswordResetToken.issue(a, hash("a2"), NOW, plus(1, ChronoUnit.HOURS), null));
    tokens.save(PasswordResetToken.issue(b, hash("b1"), NOW, plus(1, ChronoUnit.HOURS), null));
    em.flush();
    assertThat(tokens.supersedeUnused(a.getId(), NOW.plusSeconds(1))).isEqualTo(2);
    assertThat(tokens.findByTokenHash(hash("b1")).orElseThrow().getUsedAt()).isNull();
    assertThat(tokens.findByTokenHash(hash("a1")).orElseThrow().getRequestedIp())
        .containsExactly(ip);
  }

  @Test
  void duplicateHashIsRejectedAndExpiredArePurged() {
    User u = newUser();
    tokens.saveAndFlush(PasswordResetToken.issue(u, hash("x"), NOW, NOW.plusSeconds(1), null));
    assertThat(tokens.deleteExpiredBefore(plus(1, ChronoUnit.MINUTES))).isEqualTo(1);
    tokens.saveAndFlush(
        PasswordResetToken.issue(u, hash("y"), NOW, plus(1, ChronoUnit.HOURS), null));
    assertThatThrownBy(
            () ->
                tokens.saveAndFlush(
                    PasswordResetToken.issue(u, hash("y"), NOW, plus(1, ChronoUnit.HOURS), null)))
        .isInstanceOf(DataIntegrityViolationException.class)
        .hasStackTraceContaining("uq_prt_token_hash");
  }

  @Test
  void lookupsAreIndexBacked() {
    User u = newUser();
    tokens.save(PasswordResetToken.issue(u, hash("ix"), NOW, plus(1, ChronoUnit.HOURS), null));
    assertThat(explainKey("SELECT id FROM password_reset_tokens WHERE token_hash = ?", hash("ix")))
        .isEqualTo("uq_prt_token_hash");
    assertThat(
            explainKey(
                "SELECT id FROM password_reset_tokens WHERE user_id = ? AND used_at IS NULL",
                u.getId()))
        .isEqualTo("ix_prt_user_used");
  }
}
