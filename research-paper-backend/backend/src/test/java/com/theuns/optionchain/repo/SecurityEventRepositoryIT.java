package com.theuns.optionchain.repo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.data.domain.Limit;

class SecurityEventRepositoryIT extends RepositoryITBase {

  @Autowired SecurityEventRepository events;

  @Test
  void storesTypeIpAndJsonMetadata() {
    User u = newUser();
    SecurityEvent e =
        events.save(
            SecurityEvent.of(
                u,
                SecurityEventType.LOGIN_SUCCESS,
                NOW,
                new byte[] {1, 2, 3, 4},
                "UA",
                Map.of("familyId", "019ad0a0-0000-7000-8000-000000000001", "amr", List.of("pwd"))));
    flushAndClear();
    SecurityEvent loaded = events.findFirstPage(u.getId(), Limit.of(10)).get(0);
    assertThat(loaded.getId()).isEqualTo(e.getId());
    assertThat(loaded.getType()).isEqualTo(SecurityEventType.LOGIN_SUCCESS);
    assertThat(loaded.getMetadata()).containsEntry("amr", List.of("pwd"));
    assertThat(loaded.getIp()).containsExactly(1, 2, 3, 4);
  }

  @Test
  void keysetPaginationIsNewestFirstWithoutGapsOrOverlap() {
    User u = newUser();
    User other = newUser();
    IntStream.range(0, 7)
        .forEach(
            i ->
                events.save(
                    SecurityEvent.of(
                        u,
                        SecurityEventType.LOGIN_FAILED,
                        NOW.plus(i / 2, ChronoUnit.MINUTES),
                        null,
                        null,
                        null))); // equal timestamps on purpose
    events.save(SecurityEvent.of(other, SecurityEventType.LOGIN_FAILED, NOW, null, null, null));
    flushAndClear();
    List<SecurityEvent> page1 = events.findFirstPage(u.getId(), Limit.of(3));
    SecurityEvent last1 = page1.get(2);
    List<SecurityEvent> page2 =
        events.findPageAfter(u.getId(), last1.getCreatedAt(), last1.getId(), Limit.of(3));
    SecurityEvent last2 = page2.get(2);
    List<SecurityEvent> page3 =
        events.findPageAfter(u.getId(), last2.getCreatedAt(), last2.getId(), Limit.of(3));
    List<Long> ids =
        java.util.stream.Stream.of(page1, page2, page3)
            .flatMap(List::stream)
            .map(SecurityEvent::getId)
            .collect(Collectors.toList());
    assertThat(ids).hasSize(7).doesNotHaveDuplicates();
    assertThat(page3).hasSize(1);
    for (int i = 1; i < 7; i++) {
      SecurityEvent prev =
          java.util.stream.Stream.of(page1, page2, page3).flatMap(List::stream).toList().get(i - 1);
      SecurityEvent cur =
          java.util.stream.Stream.of(page1, page2, page3).flatMap(List::stream).toList().get(i);
      assertThat(
              prev.getCreatedAt().isAfter(cur.getCreatedAt())
                  || (prev.getCreatedAt().equals(cur.getCreatedAt()) && prev.getId() > cur.getId()))
          .isTrue();
    }
  }

  @Test
  void metadataSizeCheckHoldsInTheDatabaseToo() {
    User u = newUser();
    flushAndClear();
    String big =
        IntStream.range(0, 17)
            .mapToObj(i -> "\"k" + i + "\":1")
            .collect(Collectors.joining(",", "{", "}"));
    assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO security_events (user_id, type, metadata, created_at) VALUES (?,"
                        + " 'LOGIN_FAILED', CAST(? AS JSON), UTC_TIMESTAMP(6))",
                    u.getId(),
                    big))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("ck_se_metadata_size");
  }

  @Test
  void retentionPurgeAndIndexes() {
    User u = newUser();
    events.save(SecurityEvent.of(u, SecurityEventType.LOGOUT, NOW, null, null, null));
    events.save(
        SecurityEvent.of(u, SecurityEventType.LOGOUT, plus(10, ChronoUnit.DAYS), null, null, null));
    em.flush();
    assertThat(
            explainKey(
                "SELECT id FROM security_events WHERE user_id = ? ORDER BY created_at DESC, id DESC"
                    + " LIMIT 20",
                u.getId()))
        .isEqualTo("ix_se_user_created");
    assertThat(events.deleteCreatedBefore(plus(1, ChronoUnit.DAYS))).isEqualTo(1);
  }
}
