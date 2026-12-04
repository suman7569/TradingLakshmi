package com.theuns.optionchain.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * deletion_requests (DATA_DESIGN 1.15). After completion the user link and IP are removed and only
 * an anonymous record (mode, status, times) remains (U-8 default).
 */
@Entity
@Table(name = "deletion_requests")
public class DeletionRequest {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @JdbcTypeCode(SqlTypes.BINARY)
  @Column(name = "public_id", nullable = false, updatable = false, length = 16)
  private UUID publicId;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "user_id")
  private User user;

  @Enumerated(EnumType.STRING)
  @Column(name = "mode", nullable = false, length = 16)
  private DeletionMode mode;

  @Enumerated(EnumType.STRING)
  @Column(name = "status", nullable = false, length = 16)
  private DeletionStatus status;

  @Column(name = "requested_at", nullable = false)
  private Instant requestedAt;

  @Column(name = "effective_at", nullable = false)
  private Instant effectiveAt;

  @Column(name = "cancelled_at")
  private Instant cancelledAt;

  @Column(name = "completed_at")
  private Instant completedAt;

  @JdbcTypeCode(SqlTypes.VARBINARY)
  @Column(name = "requested_ip", length = 16)
  private byte[] requestedIp;

  protected DeletionRequest() {}

  public static DeletionRequest request(
      UUID publicId,
      User user,
      DeletionMode mode,
      Instant now,
      Instant effectiveAt,
      byte[] requestedIp) {
    DeletionRequest r = new DeletionRequest();
    r.publicId = Objects.requireNonNull(publicId);
    r.user = Objects.requireNonNull(user);
    r.mode = Objects.requireNonNull(mode);
    r.status = DeletionStatus.PENDING;
    r.requestedAt = Objects.requireNonNull(now);
    r.effectiveAt = Objects.requireNonNull(effectiveAt);
    r.requestedIp = requestedIp == null ? null : requestedIp.clone();
    return r;
  }

  public void cancel(Instant now) {
    requirePending();
    this.status = DeletionStatus.CANCELLED;
    this.cancelledAt = now;
  }

  /** Anonymise: no user link, no IP (DATA_DESIGN 5.1). */
  public void complete(Instant now) {
    requirePending();
    this.status = DeletionStatus.COMPLETED;
    this.completedAt = now;
    this.user = null;
    this.requestedIp = null;
  }

  private void requirePending() {
    if (status != DeletionStatus.PENDING) {
      throw new IllegalStateException("deletion request is " + status);
    }
  }

  public Long getId() {
    return id;
  }

  public UUID getPublicId() {
    return publicId;
  }

  public User getUser() {
    return user;
  }

  public DeletionMode getMode() {
    return mode;
  }

  public DeletionStatus getStatus() {
    return status;
  }

  public Instant getRequestedAt() {
    return requestedAt;
  }

  public Instant getEffectiveAt() {
    return effectiveAt;
  }

  public Instant getCancelledAt() {
    return cancelledAt;
  }

  public Instant getCompletedAt() {
    return completedAt;
  }

  public byte[] getRequestedIp() {
    return requestedIp == null ? null : requestedIp.clone();
  }
}
