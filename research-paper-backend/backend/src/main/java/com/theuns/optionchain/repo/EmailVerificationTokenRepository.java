package com.theuns.optionchain.repo;

import com.theuns.optionchain.domain.EmailTokenPurpose;
import com.theuns.optionchain.domain.EmailVerificationToken;
import java.time.Instant;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** email_verification_tokens (DATA_DESIGN 1.5). Explicit JPQL for every lookup (B2). */
public interface EmailVerificationTokenRepository
    extends JpaRepository<EmailVerificationToken, Long> {

  /** Landing page submits the token -> sha256 hex (uq_evt_token_hash). */
  @Query("select t from EmailVerificationToken t where t.tokenHash = :tokenHash")
  Optional<EmailVerificationToken> findByTokenHash(@Param("tokenHash") String tokenHash);

  /** Email-change confirm: row lock so one token cannot be applied twice in parallel. */
  @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
  @Query("select t from EmailVerificationToken t where t.tokenHash = :tokenHash")
  Optional<EmailVerificationToken> findByTokenHashForUpdate(@Param("tokenHash") String tokenHash);

  /**
   * "Only the latest token works": marks the user's older unused tokens used (ix_evt_user_purpose).
   */
  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query(
      "update EmailVerificationToken t set t.usedAt = :now"
          + " where t.user.id = :userId and t.purpose = :purpose and t.usedAt is null")
  int supersedeUnused(
      @Param("userId") Long userId,
      @Param("purpose") EmailTokenPurpose purpose,
      @Param("now") Instant now);

  /** Export: the user's email tokens (purpose, new address, times - never the hash). */
  @Query(
      "select t from EmailVerificationToken t where t.user.id = :userId order by t.createdAt, t.id")
  java.util.List<EmailVerificationToken> findAllForUser(@Param("userId") Long userId);

  /** Purge job (ix_evt_expires). */
  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query("delete from EmailVerificationToken t where t.expiresAt < :cutoff")
  int deleteExpiredBefore(@Param("cutoff") Instant cutoff);
}
