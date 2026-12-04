package com.theuns.optionchain.repo;

import com.theuns.optionchain.domain.User;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * users. Auth-critical lookups are explicit JPQL (CLAUDE.md B2) and always use {@code
 * email_normalized} (uq_users_email_normalized) or {@code public_id} (uq_users_public_id).
 */
public interface UserRepository extends JpaRepository<User, Long> {

  /** Login / register / forgot-password / change-email. Argument must already be normalised. */
  @Query("select u from User u where u.emailNormalized = :emailNormalized")
  Optional<User> findByEmailNormalized(@Param("emailNormalized") String emailNormalized);

  @Query(
      "select case when count(u) > 0 then true else false end from User u"
          + " where u.emailNormalized = :emailNormalized")
  boolean existsByEmailNormalized(@Param("emailNormalized") String emailNormalized);

  /** JWT {@code sub} -> user. */
  /** Account deletion: the DB cascades to every child table (DATA_DESIGN 5.1). */
  @org.springframework.data.jpa.repository.Modifying(
      flushAutomatically = true,
      clearAutomatically = true)
  @Query("delete from User u where u.id = :id")
  int deleteByIdNow(@Param("id") Long id);

  @Query("select u from User u where u.publicId = :publicId")
  Optional<User> findByPublicId(@Param("publicId") UUID publicId);
}
