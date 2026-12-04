package com.theuns.optionchain.repo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.domain.UserStatus;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataIntegrityViolationException;

class UserRepositoryIT extends RepositoryITBase {

  @Test
  void savesAndFindsByNormalisedEmailAndPublicId() {
    User saved = newUser("asha@example.test");
    flushAndClear();
    User byEmail = users.findByEmailNormalized("asha@example.test").orElseThrow();
    assertThat(byEmail.getId()).isEqualTo(saved.getId());
    assertThat(byEmail.getStatus()).isEqualTo(UserStatus.PENDING_VERIFICATION);
    assertThat(byEmail.getCreatedAt()).isEqualTo(NOW); // microseconds survive DATETIME(6) UTC
    assertThat(users.findByPublicId(saved.getPublicId())).isPresent();
    assertThat(users.existsByEmailNormalized("asha@example.test")).isTrue();
    assertThat(users.existsByEmailNormalized("nobody@example.test")).isFalse();
    assertThat(users.findByEmailNormalized("nobody@example.test")).isEmpty();
  }

  @Test
  void verifyEmailActivatesAndChangePasswordBumpsTokenVersion() {
    User u = newUser();
    u.verifyEmail(NOW.plusSeconds(60));
    u.changePasswordHash("$argon2id$new", NOW.plusSeconds(120));
    users.saveAndFlush(u);
    flushAndClear();
    User reloaded = users.findById(u.getId()).orElseThrow();
    assertThat(reloaded.getStatus()).isEqualTo(UserStatus.ACTIVE);
    assertThat(reloaded.getEmailVerifiedAt()).isEqualTo(NOW.plusSeconds(60));
    assertThat(reloaded.getTokenVersion()).isEqualTo(1);
  }

  @Test
  void duplicateNormalisedEmailIsRejected() {
    newUser("dup@example.test");
    assertThatThrownBy(() -> newUser("dup@example.test"))
        .isInstanceOf(DataIntegrityViolationException.class)
        .hasStackTraceContaining("uq_users_email_normalized");
  }

  @Test
  void emailCollationIsBinaryOnlyExactNormalisedBytesCollide() {
    // DATA_DESIGN 1.3: Java lower-cases; the DB compares bytes (utf8mb4_0900_bin).
    newUser("a@x.test");
    newUser("á@x.test"); // accent differs -> different account (would collide under ai_ci)
    newUser("A@X.TEST"); // the DB itself does not fold case - normalisation is the app's job
    assertThat(users.findByEmailNormalized("a@x.test")).isPresent();
    assertThat(users.findByEmailNormalized("á@x.test")).isPresent();
    assertThat(users.findByEmailNormalized("A@X.TEST")).isPresent();
    assertThat(count("users")).isEqualTo(3);
  }

  @Test
  void duplicatePublicIdIsRejected() {
    UUID id = UUID.randomUUID();
    users.saveAndFlush(User.register(id, "p1@example.test", "p1@example.test", null, NOW));
    assertThatThrownBy(
            () ->
                users.saveAndFlush(
                    User.register(id, "p2@example.test", "p2@example.test", null, NOW)))
        .isInstanceOf(DataIntegrityViolationException.class)
        .hasStackTraceContaining("uq_users_public_id");
  }

  @Test
  void statusCheckAndVerifiedCheckHold() {
    assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO users (public_id, email, email_normalized, status, token_version,"
                        + " mfa_enabled, created_at, updated_at) VALUES"
                        + " (UNHEX(REPLACE(UUID(),'-','')), 'c@t.test', 'c@t.test', 'ACTIVE', 0,"
                        + " FALSE, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))"))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("ck_users_verified");
  }

  @Test
  void authLookupsAreIndexBacked() {
    User u = newUser("idx@example.test");
    assertThat(explainKey("SELECT id FROM users WHERE email_normalized = ?", "idx@example.test"))
        .isEqualTo("uq_users_email_normalized");
    assertThat(
            explainKey(
                "SELECT id FROM users WHERE public_id = UNHEX(?)",
                u.getPublicId().toString().replace("-", "")))
        .isEqualTo("uq_users_public_id");
  }
}
