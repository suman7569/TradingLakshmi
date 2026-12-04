package com.theuns.optionchain.repo;

import static org.assertj.core.api.Assertions.assertThat;

import com.theuns.optionchain.domain.RefreshToken;
import com.theuns.optionchain.domain.User;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * AUTH_DESIGN 5.3: rotation locks the token row (SELECT ... FOR UPDATE), so a second refresh with
 * the same token waits until the first commits and then sees it rotated. Real transactions (no test
 * rollback), cleaned up afterwards.
 */
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class RefreshTokenLockingIT extends RepositoryITBase {

  @Autowired RefreshTokenRepository tokens;
  @Autowired PlatformTransactionManager txManager;

  @AfterEach
  void cleanUp() {
    jdbc.update("DELETE FROM users WHERE email_normalized LIKE 'lock-%'"); // cascades to tokens
  }

  @Test
  void secondLockerWaitsForTheFirstAndThenSeesTheRotation() throws Exception {
    TransactionTemplate tx = new TransactionTemplate(txManager);
    User u = tx.execute(s -> newUser("lock-" + UUID.randomUUID() + "@example.test"));
    tx.executeWithoutResult(
        s ->
            tokens.save(
                RefreshToken.startFamily(
                    u,
                    UUID.randomUUID(),
                    hash("lock-t1"),
                    NOW,
                    plus(7, ChronoUnit.DAYS),
                    plus(30, ChronoUnit.DAYS),
                    null,
                    null,
                    null)));

    CountDownLatch firstHoldsLock = new CountDownLatch(1);
    ExecutorService pool = Executors.newFixedThreadPool(2);
    try {
      Future<?> first =
          pool.submit(
              () ->
                  tx.executeWithoutResult(
                      s -> {
                        RefreshToken t =
                            tokens.findByTokenHashForUpdate(hash("lock-t1")).orElseThrow();
                        firstHoldsLock.countDown();
                        sleep(1500); // hold the row lock
                        tokens.save(
                            t.rotate(
                                hash("lock-t2"), NOW.plusSeconds(1), plus(7, ChronoUnit.DAYS)));
                      }));
      assertThat(firstHoldsLock.await(10, TimeUnit.SECONDS)).isTrue();
      long started = System.nanoTime();
      Future<Boolean> second =
          pool.submit(
              () ->
                  tx.execute(
                      s ->
                          tokens
                              .findByTokenHashForUpdate(hash("lock-t1"))
                              .orElseThrow()
                              .isUsable(NOW.plusSeconds(2))));
      first.get(20, TimeUnit.SECONDS);
      boolean secondSawUsable = second.get(20, TimeUnit.SECONDS);
      long waitedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
      assertThat(waitedMs).as("second locker was blocked by the row lock").isGreaterThan(1000);
      assertThat(secondSawUsable).as("after waiting it sees the token already rotated").isFalse();
    } finally {
      pool.shutdownNow();
    }
  }

  private static void sleep(long ms) {
    try {
      Thread.sleep(ms);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
  }
}
