package com.theuns.optionchain.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** password_reset_tokens (DATA_DESIGN 1.6). Only the SHA-256 hex hash is stored. */
@Entity
@Table(name = "password_reset_tokens")
public class PasswordResetToken {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "user_id", nullable = false)
  private User user;

  @JdbcTypeCode(SqlTypes.CHAR)
  @Column(name = "token_hash", nullable = false, length = 64)
  private String tokenHash;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt;

  @Column(name = "expires_at", nullable = false)
  private Instant expiresAt;

  @Column(name = "used_at")
  private Instant usedAt;

  @JdbcTypeCode(SqlTypes.VARBINARY)
  @Column(name = "requested_ip", length = 16)
  private byte[] requestedIp;

  protected PasswordResetToken() {}

  public static PasswordResetToken issue(
      User user, String tokenHash, Instant now, Instant expiresAt, byte[] requestedIp) {
    PasswordResetToken t = new PasswordResetToken();
    t.user = Objects.requireNonNull(user);
    t.tokenHash = TokenHashes.requireHex(tokenHash);
    t.createdAt = Objects.requireNonNull(now);
    t.expiresAt = Objects.requireNonNull(expiresAt);
    t.requestedIp = requestedIp == null ? null : requestedIp.clone();
    return t;
  }

  public void markUsed(Instant now) {
    this.usedAt = now;
  }

  public Long getId() {
    return id;
  }

  public User getUser() {
    return user;
  }

  public String getTokenHash() {
    return tokenHash;
  }

  public Instant getCreatedAt() {
    return createdAt;
  }

  public Instant getExpiresAt() {
    return expiresAt;
  }

  public Instant getUsedAt() {
    return usedAt;
  }

  public byte[] getRequestedIp() {
    return requestedIp == null ? null : requestedIp.clone();
  }
}
