package com.theuns.optionchain.repo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.theuns.optionchain.domain.Consent;
import com.theuns.optionchain.domain.ConsentDocument;
import com.theuns.optionchain.domain.User;
import java.lang.reflect.Method;
import java.util.Arrays;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.data.repository.CrudRepository;

class ConsentRepositoryIT extends RepositoryITBase {

  @org.springframework.beans.factory.annotation.Autowired ConsentRepository consents;

  @Test
  void latestVersionPerDocument() {
    User u = newUser();
    byte[] ip = {(byte) 203, 0, 113, 7};
    consents.save(Consent.accept(u, ConsentDocument.TERMS, "2026-01", NOW, ip, "UA"));
    consents.save(
        Consent.accept(u, ConsentDocument.TERMS, "2026-11", NOW.plusSeconds(10), ip, "UA"));
    consents.save(Consent.accept(u, ConsentDocument.PRIVACY, "2026-02", NOW, null, null));
    flushAndClear();
    assertThat(consents.findLatest(u.getId(), ConsentDocument.TERMS).orElseThrow().getVersion())
        .isEqualTo("2026-11");
    assertThat(consents.findLatest(u.getId(), ConsentDocument.PRIVACY).orElseThrow().getVersion())
        .isEqualTo("2026-02");
    Consent first = consents.findAllForUser(u.getId()).get(0);
    assertThat(first.getIp()).containsExactly(ip); // VARBINARY(16) round trip
    assertThat(consents.findAllForUser(u.getId())).hasSize(3);
  }

  @Test
  void repositoryIsAppendOnly() {
    // DATA_DESIGN 1.4: no update/delete method; not a CrudRepository (which has delete*).
    assertThat(CrudRepository.class.isAssignableFrom(ConsentRepository.class)).isFalse();
    assertThat(
            Arrays.stream(ConsentRepository.class.getMethods())
                .map(Method::getName)
                .filter(n -> n.startsWith("update") || n.startsWith("delete")))
        .isEmpty();
    assertThat(Consent.class.isAnnotationPresent(org.hibernate.annotations.Immutable.class))
        .isTrue();
  }

  @Test
  void documentCheckIsCaseSensitiveAndFkRequiresAUser() {
    User u = newUser();
    flushAndClear();
    assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO consents (user_id, document, version, accepted_at) VALUES (?,"
                        + " 'terms', 'v', UTC_TIMESTAMP(6))",
                    u.getId()))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("ck_consents_document");
    assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO consents (user_id, document, version, accepted_at) VALUES"
                        + " (999999999, 'TERMS', 'v', UTC_TIMESTAMP(6))"))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("fk_consents_user");
  }

  @Test
  void latestLookupIsIndexBacked() {
    User u = newUser();
    consents.save(Consent.accept(u, ConsentDocument.TERMS, "v1", NOW, null, null));
    assertThat(
            explainKey(
                "SELECT version FROM consents WHERE user_id = ? AND document = 'TERMS'"
                    + " ORDER BY accepted_at DESC LIMIT 1",
                u.getId()))
        .isEqualTo("ix_consents_user_doc");
  }
}
