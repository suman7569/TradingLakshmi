package com.theuns.optionchain.repo;

import com.theuns.optionchain.domain.Consent;
import com.theuns.optionchain.domain.ConsentDocument;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

/**
 * consents - append-only (DATA_DESIGN 1.4): only insert and read; no update or delete method exists
 * (rows go with the user via ON DELETE CASCADE). The entity is @Immutable as well.
 */
public interface ConsentRepository extends Repository<Consent, Long> {

  Consent save(Consent consent);

  /** Latest accepted version of one document (ix_consents_user_doc). */
  @Query(
      "select c from Consent c where c.user.id = :userId and c.document = :document"
          + " order by c.acceptedAt desc, c.id desc")
  List<Consent> findLatest(
      @Param("userId") Long userId, @Param("document") ConsentDocument document, Limit limit);

  default Optional<Consent> findLatest(Long userId, ConsentDocument document) {
    return findLatest(userId, document, Limit.of(1)).stream().findFirst();
  }

  @Query("select c from Consent c where c.user.id = :userId order by c.acceptedAt, c.id")
  List<Consent> findAllForUser(@Param("userId") Long userId);
}
