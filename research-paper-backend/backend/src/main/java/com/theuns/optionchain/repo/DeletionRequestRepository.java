package com.theuns.optionchain.repo;

import com.theuns.optionchain.domain.DeletionRequest;
import com.theuns.optionchain.domain.DeletionStatus;
import jakarta.persistence.LockModeType;
import jakarta.persistence.QueryHint;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.QueryHints;
import org.springframework.data.repository.query.Param;

/** deletion_requests (DATA_DESIGN 1.15). Explicit JPQL (B2). */
public interface DeletionRequestRepository extends JpaRepository<DeletionRequest, Long> {

  /** The user's open request (uq_dr_one_pending allows one), locked for cancel/complete. */
  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query("select r from DeletionRequest r where r.user.id = :userId and r.status = :status")
  Optional<DeletionRequest> findForUserForUpdate(
      @Param("userId") Long userId, @Param("status") DeletionStatus status);

  /**
   * Due requests for the deletion job, {@code FOR UPDATE SKIP LOCKED} (lock timeout -2 = skip
   * locked in Hibernate): two job runs - or two instances - never process the same row
   * (ix_dr_status_effective). This is the "shedlock-style guard" without an extra library.
   */
  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @QueryHints(@QueryHint(name = "jakarta.persistence.lock.timeout", value = "-2"))
  @Query(
      "select r from DeletionRequest r where r.status = :status and r.effectiveAt <= :now"
          + " order by r.effectiveAt, r.id")
  List<DeletionRequest> findDueForUpdateSkipLocked(
      @Param("status") DeletionStatus status, @Param("now") Instant now, Limit limit);

  /** Export: every request of the user, newest first (ix_dr_user via the FK index). */
  @Query("select r from DeletionRequest r where r.user.id = :userId order by r.requestedAt desc")
  List<DeletionRequest> findAllForUser(@Param("userId") Long userId);
}
