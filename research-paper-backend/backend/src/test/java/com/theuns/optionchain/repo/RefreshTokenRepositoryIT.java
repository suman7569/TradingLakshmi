package com.theuns.optionchain.repo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.theuns.optionchain.domain.RefreshToken;
import com.theuns.optionchain.domain.RevokeReason;
import com.theuns.optionchain.domain.User;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataIntegrityViolationException;

class RefreshTokenRepositoryIT extends RepositoryITBase {

  @Autowired RefreshTokenRepository tokens;

  RefreshToken start(User u, UUID family, String seed) {
    return tokens.save(
        RefreshToken.startFamily(
            u,
            family,
            hash(seed),
            NOW,
            plus(7, ChronoUnit.DAYS),
            plus(30, ChronoUnit.DAYS),
            "Chrome on Linux",
            new byte[] {10, 0, 0, 1},
            "UA"));
  }

  @Test
  void rotationKeepsTheFamilyAndCapsExpiryAtTheFamilyEnd() {
    User u = newUser();
    UUID family = UUID.randomUUID();
    RefreshToken first = start(u, family, "t1");
    em.flush();
    RefreshToken locked = tokens.findByTokenHashForUpdate(hash("t1")).orElseThrow();
    Instant later = plus(29, ChronoUnit.DAYS);
    RefreshToken next =
        tokens.save(locked.rotate(hash("t2"), later, later.plus(7, ChronoUnit.DAYS)));
    flushAndClear();
    RefreshToken old = tokens.findById(first.getId()).orElseThrow();
    assertThat(old.getRotatedAt()).isEqualTo(later);
    assertThat(old.isUsable(later)).isFalse();
    RefreshToken reloaded = tokens.findById(next.getId()).orElseThrow();
    assertThat(reloaded.getFamilyId()).isEqualTo(family); // BINARY(16) UUID round trip
    assertThat(reloaded.getExpiresAt()).isEqualTo(plus(30, ChronoUnit.DAYS)); // capped
    assertThat(reloaded.isUsable(later)).isTrue();
  }

  @Test
  void revokeFamilyRevokesOnlyThatFamilysOpenTokens() {
    User u = newUser();
    UUID f1 = UUID.randomUUID();
    UUID f2 = UUID.randomUUID();
    start(u, f1, "f1a");
    start(u, f1, "f1b");
    start(u, f2, "f2a");
    em.flush();
    assertThat(tokens.revokeFamily(f1, RevokeReason.REUSE, NOW.plusSeconds(1))).isEqualTo(2);
    // second call: already revoked rows keep their first reason
    assertThat(tokens.revokeFamily(f1, RevokeReason.LOGOUT, NOW.plusSeconds(2))).isZero();
    RefreshToken r = tokens.findByTokenHashForUpdate(hash("f1a")).orElseThrow();
    assertThat(r.getRevokeReason()).isEqualTo(RevokeReason.REUSE);
    assertThat(tokens.findByTokenHashForUpdate(hash("f2a")).orElseThrow().getRevokedAt()).isNull();
  }

  @Test
  void revokeAllForUserAndActiveSessions() {
    User a = newUser();
    User b = newUser();
    start(a, UUID.randomUUID(), "a1");
    RefreshToken rotated = start(a, UUID.randomUUID(), "a2");
    start(b, UUID.randomUUID(), "b1");
    em.flush();
    rotated.rotate(hash("a2next"), NOW.plusSeconds(1), plus(7, ChronoUnit.DAYS));
    em.flush();
    // only a1 is a current session: a2 is rotated (its successor is not saved in this test)
    assertThat(tokens.findActiveForUser(a.getId(), NOW.plusSeconds(2))).hasSize(1);
    assertThat(tokens.revokeAllForUser(a.getId(), RevokeReason.LOGOUT_ALL, NOW.plusSeconds(3)))
        .isEqualTo(2);
    assertThat(tokens.findActiveForUser(a.getId(), NOW.plusSeconds(4))).isEmpty();
    assertThat(tokens.findActiveForUser(b.getId(), NOW.plusSeconds(4))).hasSize(1);
    assertThat(tokens.findActiveForUser(b.getId(), plus(8, ChronoUnit.DAYS))).isEmpty(); // expired
  }

  @Test
  void familyOwnershipCheck() {
    User a = newUser();
    User b = newUser();
    UUID f = UUID.randomUUID();
    start(a, f, "own");
    em.flush();
    assertThat(tokens.familyBelongsToUser(f, a.getId())).isTrue();
    assertThat(tokens.familyBelongsToUser(f, b.getId())).isFalse();
  }

  @Test
  void duplicateHashAndInvalidReasonAreRejected() {
    User u = newUser();
    start(u, UUID.randomUUID(), "dup");
    em.flush();
    assertThatThrownBy(
            () ->
                tokens.saveAndFlush(
                    RefreshToken.startFamily(
                        u,
                        UUID.randomUUID(),
                        hash("dup"),
                        NOW,
                        plus(1, ChronoUnit.DAYS),
                        plus(2, ChronoUnit.DAYS),
                        null,
                        null,
                        null)))
        .isInstanceOf(DataIntegrityViolationException.class)
        .hasStackTraceContaining("uq_rt_token_hash");
  }

  @Test
  void revokeReasonCheckIsCaseSensitive() {
    User u = newUser();
    start(u, UUID.randomUUID(), "rr");
    em.flush();
    assertThatThrownBy(
            () ->
                jdbc.update(
                    "UPDATE refresh_tokens SET revoke_reason = 'logout' WHERE token_hash = ?",
                    hash("rr")))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("ck_rt_reason");
  }

  @Test
  void purgeRemovesExpiredTokens() {
    User u = newUser();
    tokens.save(
        RefreshToken.startFamily(
            u,
            UUID.randomUUID(),
            hash("exp"),
            NOW,
            NOW.plusSeconds(1),
            NOW.plusSeconds(1),
            null,
            null,
            null));
    start(u, UUID.randomUUID(), "keep");
    em.flush();
    assertThat(tokens.deleteExpiredBefore(plus(1, ChronoUnit.DAYS))).isEqualTo(1);
  }

  @Test
  void authLookupsAreIndexBacked() {
    User u = newUser();
    UUID f = UUID.randomUUID();
    start(u, f, "ix1");
    start(u, f, "ix2");
    assertThat(
            explainKey(
                "SELECT id FROM refresh_tokens WHERE token_hash = ? FOR UPDATE", hash("ix1")))
        .isEqualTo("uq_rt_token_hash");
    assertThat(
            explainKey(
                "SELECT id FROM refresh_tokens WHERE family_id = UNHEX(?) AND revoked_at IS NULL",
                f.toString().replace("-", "")))
        .isEqualTo("ix_rt_family");
    assertThat(
            explainKey(
                "SELECT id FROM refresh_tokens WHERE user_id = ? AND revoked_at IS NULL",
                u.getId()))
        .isEqualTo("ix_rt_user_active");
  }
}
