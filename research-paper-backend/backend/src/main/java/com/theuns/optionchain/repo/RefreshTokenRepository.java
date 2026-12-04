package com.theuns.optionchain.repo;

import com.theuns.optionchain.domain.RefreshToken;
import com.theuns.optionchain.domain.RevokeReason;
import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * refresh_tokens (DATA_DESIGN 1.7, AUTH_DESIGN 5.3). All auth-critical statements are explicit
 * (CLAUDE.md B2). Callers run them inside a transaction.
 */
public interface RefreshTokenRepository extends JpaRepository<RefreshToken, Long> {

  /**
   * Rotation step 1: {@code SELECT ... WHERE token_hash = ? FOR UPDATE} - the unique index means
   * one row lock and no gap lock; a second concurrent refresh with the same token waits here.
   */
  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query("select t from RefreshToken t where t.tokenHash = :tokenHash")
  Optional<RefreshToken> findByTokenHashForUpdate(@Param("tokenHash") String tokenHash);

  /** Reuse detected / logout / revoke one session (ix_rt_family). Returns rows revoked. */
  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query(
      "update RefreshToken t set t.revokedAt = :now, t.revokeReason = :reason"
          + " where t.familyId = :familyId and t.revokedAt is null")
  int revokeFamily(
      @Param("familyId") UUID familyId,
      @Param("reason") RevokeReason reason,
      @Param("now") Instant now);

  /** Logout-all, password change/reset, account deletion (ix_rt_user_active). */
  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query(
      "update RefreshToken t set t.revokedAt = :now, t.revokeReason = :reason"
          + " where t.user.id = :userId and t.revokedAt is null")
  int revokeAllForUser(
      @Param("userId") Long userId,
      @Param("reason") RevokeReason reason,
      @Param("now") Instant now);

  /** Password change: every session except the caller's own family (ix_rt_user_active). */
  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query(
      "update RefreshToken t set t.revokedAt = :now, t.revokeReason = :reason"
          + " where t.user.id = :userId and t.revokedAt is null and t.familyId <> :keepFamilyId")
  int revokeAllForUserExcept(
      @Param("userId") Long userId,
      @Param("keepFamilyId") java.util.UUID keepFamilyId,
      @Param("reason") RevokeReason reason,
      @Param("now") Instant now);

  /**
   * Active sessions of a user = families with a current (not rotated, not revoked, not expired)
   * token (ix_rt_user_active). Newest first.
   */
  @Query(
      "select t from RefreshToken t where t.user.id = :userId and t.revokedAt is null"
          + " and t.rotatedAt is null and t.expiresAt > :now order by t.createdAt desc, t.id desc")
  List<RefreshToken> findActiveForUser(@Param("userId") Long userId, @Param("now") Instant now);

  /** Session start = the family's first token (login time; also the JWT auth_time on refresh). */
  @Query("select min(t.createdAt) from RefreshToken t where t.familyId = :familyId")
  Instant familyStartedAt(@Param("familyId") java.util.UUID familyId);

  /** One row per active session with its start time (session list). */
  @Query(
      "select t.familyId, min(t.createdAt) from RefreshToken t where t.user.id = :userId"
          + " group by t.familyId")
  List<Object[]> familyStartsForUser(@Param("userId") Long userId);

  /** Export: every token row of the user (hashes are never exported). */
  @Query("select t from RefreshToken t where t.user.id = :userId order by t.createdAt, t.id")
  List<RefreshToken> findAllForUser(@Param("userId") Long userId);

  /** The current (newest, not rotated) token of one family of one user - lock for revoke. */
  @Query(
      "select t from RefreshToken t where t.user.id = :userId and t.familyId = :familyId"
          + " and t.revokedAt is null and t.rotatedAt is null and t.expiresAt > :now")
  Optional<RefreshToken> findActiveFamilyOfUser(
      @Param("userId") Long userId,
      @Param("familyId") java.util.UUID familyId,
      @Param("now") Instant now);

  /** Owner check for "revoke this session" (404 for other users' families). */
  @Query(
      "select case when count(t) > 0 then true else false end from RefreshToken t"
          + " where t.familyId = :familyId and t.user.id = :userId")
  boolean familyBelongsToUser(@Param("familyId") UUID familyId, @Param("userId") Long userId);

  /** Purge job (ix_rt_expires). */
  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query("delete from RefreshToken t where t.expiresAt < :cutoff")
  int deleteExpiredBefore(@Param("cutoff") Instant cutoff);
}
