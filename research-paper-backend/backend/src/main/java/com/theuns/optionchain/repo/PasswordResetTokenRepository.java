package com.theuns.optionchain.repo;

import com.theuns.optionchain.domain.PasswordResetToken;
import java.time.Instant;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** password_reset_tokens (DATA_DESIGN 1.6). Explicit JPQL for every lookup (B2). */
public interface PasswordResetTokenRepository extends JpaRepository<PasswordResetToken, Long> {

  @Query("select t from PasswordResetToken t where t.tokenHash = :tokenHash")
  Optional<PasswordResetToken> findByTokenHash(@Param("tokenHash") String tokenHash);

  /** Reset: row lock so two parallel submits of one token cannot both succeed (replay). */
  @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
  @Query("select t from PasswordResetToken t where t.tokenHash = :tokenHash")
  Optional<PasswordResetToken> findByTokenHashForUpdate(@Param("tokenHash") String tokenHash);

  /** Export: the user's reset requests (hashes are never exported). */
  @Query("select t from PasswordResetToken t where t.user.id = :userId order by t.createdAt, t.id")
  java.util.List<PasswordResetToken> findAllForUser(@Param("userId") Long userId);

  /** A new reset request invalidates older unused ones (ix_prt_user_used). */
  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query(
      "update PasswordResetToken t set t.usedAt = :now"
          + " where t.user.id = :userId and t.usedAt is null")
  int supersedeUnused(@Param("userId") Long userId, @Param("now") Instant now);

  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query("delete from PasswordResetToken t where t.expiresAt < :cutoff")
  int deleteExpiredBefore(@Param("cutoff") Instant cutoff);
}
