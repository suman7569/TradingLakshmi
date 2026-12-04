package com.theuns.optionchain.repo;

import com.theuns.optionchain.domain.SecurityEvent;
import java.time.Instant;
import java.util.List;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

/** security_events (DATA_DESIGN 1.12): append-only; insert, keyset page, retention purge. */
public interface SecurityEventRepository extends Repository<SecurityEvent, Long> {

  SecurityEvent save(SecurityEvent event);

  /** Export: every event of the user, oldest first (ix_se_user_created). */
  @Query("select e from SecurityEvent e where e.user.id = :userId order by e.createdAt, e.id")
  List<SecurityEvent> findAllForUser(@Param("userId") Long userId);

  /** First page, newest first (ix_se_user_created). */
  @Query(
      "select e from SecurityEvent e where e.user.id = :userId"
          + " order by e.createdAt desc, e.id desc")
  List<SecurityEvent> findFirstPage(@Param("userId") Long userId, Limit limit);

  /** Next page after the cursor (createdAt, id) - keyset pagination, no OFFSET. */
  @Query(
      "select e from SecurityEvent e where e.user.id = :userId and (e.createdAt < :createdAt"
          + " or (e.createdAt = :createdAt and e.id < :id)) order by e.createdAt desc, e.id desc")
  List<SecurityEvent> findPageAfter(
      @Param("userId") Long userId,
      @Param("createdAt") Instant createdAt,
      @Param("id") Long id,
      Limit limit);

  /** Retention purge (ix_se_created). */
  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query("delete from SecurityEvent e where e.createdAt < :cutoff")
  int deleteCreatedBefore(@Param("cutoff") Instant cutoff);
}
