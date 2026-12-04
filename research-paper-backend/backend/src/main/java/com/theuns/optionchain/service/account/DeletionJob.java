package com.theuns.optionchain.service.account;

import com.theuns.optionchain.config.AuthProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Runs due GRACE_PERIOD deletions (AUTH_DESIGN 10). Single instance today (ADR-018); even with more
 * instances each request row is claimed with FOR UPDATE SKIP LOCKED, so no request is processed
 * twice - no ShedLock needed (ADR-037). Off in the test profile (ITs call {@link #runOnce()}).
 */
@Component
@ConditionalOnProperty(
    name = "app.auth.deletion.job-enabled",
    havingValue = "true",
    matchIfMissing = false)
public class DeletionJob {

  private static final Logger log = LoggerFactory.getLogger(DeletionJob.class);

  private final DeletionService deletions;
  private final AuthProperties auth;

  public DeletionJob(DeletionService deletions, AuthProperties auth) {
    this.deletions = deletions;
    this.auth = auth;
  }

  @Scheduled(
      fixedDelayString = "${app.auth.deletion.job-delay}",
      initialDelayString = "${app.auth.deletion.job-delay}")
  public void runScheduled() {
    try {
      runOnce();
    } catch (RuntimeException e) {
      log.error("deletion job failed; will retry on the next run", e);
    }
  }

  /** Up to job-batch-size deletions, one transaction each. Returns how many were done. */
  public int runOnce() {
    int done = 0;
    while (done < auth.deletion().jobBatchSize() && deletions.processOneDue()) {
      done++;
    }
    if (done > 0) {
      log.info("deletion job: {} account(s) deleted", done);
    }
    return done;
  }
}
