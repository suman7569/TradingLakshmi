package com.theuns.optionchain.service.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.support.TestAuthProperties;
import com.theuns.optionchain.web.problem.ValidationFailedException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Limit;
import org.springframework.test.util.ReflectionTestUtils;

class SecurityEventQueryServiceTest {

  static final Instant T = Instant.parse("2026-11-29T10:00:00.123456Z");
  UserRepository users = mock(UserRepository.class);
  SecurityEventRepository events = mock(SecurityEventRepository.class);
  SecurityEventQueryService service =
      new SecurityEventQueryService(
          users, events, new RateLimiter(), TestAuthProperties.defaults());
  User user = User.register(UUID.randomUUID(), "a@example.test", "a@example.test", "$h", T);

  List<SecurityEvent> rows(int n) {
    List<SecurityEvent> out = new ArrayList<>();
    for (int i = 0; i < n; i++) {
      SecurityEvent e =
          SecurityEvent.of(
              user,
              SecurityEventType.LOGIN_SUCCESS,
              T.minusSeconds(i),
              new byte[] {(byte) 203, 0, 113, 25},
              null,
              null);
      ReflectionTestUtils.setField(e, "id", 100L - i);
      out.add(e);
    }
    return out;
  }

  @Test
  void firstPageHasAMaskedIpAndACursorThatContinuesAfterTheLastRow() {
    ReflectionTestUtils.setField(user, "id", 7L);
    when(users.findByPublicId(user.getPublicId())).thenReturn(Optional.of(user));
    when(events.findFirstPage(eq(7L), any(Limit.class))).thenReturn(rows(3)); // 2 + 1 extra
    SecurityEventQueryService.Page page = service.page(user.getPublicId(), null, 2);
    assertThat(page.items()).hasSize(2);
    assertThat(page.items().get(0).ipMasked()).isEqualTo("203.0.113.x");
    assertThat(page.nextCursor()).isNotNull();

    when(events.findPageAfter(eq(7L), eq(T.minusSeconds(1)), eq(99L), any(Limit.class)))
        .thenReturn(rows(1));
    SecurityEventQueryService.Page next = service.page(user.getPublicId(), page.nextCursor(), 2);
    assertThat(next.items()).hasSize(1);
    assertThat(next.nextCursor()).isNull();
    verify(events).findPageAfter(eq(7L), eq(T.minusSeconds(1)), eq(99L), eq(Limit.of(3)));
  }

  @Test
  void cursorRoundTripsAndGarbageOrOutOfRangeLimitsAreValidationErrors() {
    SecurityEventQueryService.Cursor c = new SecurityEventQueryService.Cursor(T, 42L);
    assertThat(SecurityEventQueryService.Cursor.decode(c.encode())).isEqualTo(c);
    for (String bad : new String[] {"!!!", "bm90LWEtY3Vyc29y", "x".repeat(65)}) {
      assertThatThrownBy(() -> SecurityEventQueryService.Cursor.decode(bad))
          .isInstanceOf(ValidationFailedException.class);
    }
    for (int limit : new int[] {0, 101}) {
      assertThatThrownBy(() -> service.page(UUID.randomUUID(), null, limit))
          .isInstanceOf(ValidationFailedException.class);
    }
  }
}
