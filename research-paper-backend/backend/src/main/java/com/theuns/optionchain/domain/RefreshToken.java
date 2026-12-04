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
 * refresh_tokens (DATA_DESIGN 1.7). One row per issued token; a session is the token family ({@code
 * familyId}, the session id shown in the API). Only the SHA-256 hex hash is stored.
 */
@Entity
@Table(name = "refresh_tokens")
public class RefreshToken {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "user_id", nullable = false)
  private User user;

  @JdbcTypeCode(SqlTypes.BINARY)
  @Column(name = "family_id", nullable = false, length = 16)
  private UUID familyId;

  @JdbcTypeCode(SqlTypes.CHAR)
  @Column(name = "token_hash", nullable = false, length = 64)
  private String tokenHash;

  @Column(name = "device_label", length = 80)
  private String deviceLabel;

  @JdbcTypeCode(SqlTypes.VARBINARY)
  @Column(name = "ip", length = 16)
  private byte[] ip;

  @Column(name = "user_agent", length = 255)
  private String userAgent;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt;

  @Column(name = "last_used_at")
  private Instant lastUsedAt;

  /** min(familyExpiresAt, issue time + idle timeout). */
  @Column(name = "expires_at", nullable = false)
  private Instant expiresAt;

  @Column(name = "family_expires_at", nullable = false)
  private Instant familyExpiresAt;

  @Column(name = "rotated_at")
  private Instant rotatedAt;

  @Column(name = "revoked_at")
  private Instant revokedAt;

  @Enumerated(EnumType.STRING)
  @Column(name = "revoke_reason", length = 24)
  private RevokeReason revokeReason;

  protected RefreshToken() {}

  /** First token of a new session (login). */
  public static RefreshToken startFamily(
      User user,
      UUID familyId,
      String tokenHash,
      Instant now,
      Instant expiresAt,
      Instant familyExpiresAt,
      String deviceLabel,
      byte[] ip,
      String userAgent) {
    RefreshToken t = new RefreshToken();
    t.user = Objects.requireNonNull(user);
    t.familyId = Objects.requireNonNull(familyId);
    t.tokenHash = TokenHashes.requireHex(tokenHash);
    t.createdAt = Objects.requireNonNull(now);
    t.expiresAt = Objects.requireNonNull(expiresAt);
    t.familyExpiresAt = Objects.requireNonNull(familyExpiresAt);
    if (expiresAt.isAfter(familyExpiresAt)) {
      throw new IllegalArgumentException("token cannot outlive its family");
    }
    t.deviceLabel = deviceLabel;
    t.ip = ip == null ? null : ip.clone();
    t.userAgent = userAgent;
    return t;
  }

  /** Next token of the same family (refresh); marks this one rotated. */
  public RefreshToken rotate(String newTokenHash, Instant now, Instant newExpiresAt) {
    this.rotatedAt = now;
    this.lastUsedAt = now;
    Instant capped = newExpiresAt.isAfter(familyExpiresAt) ? familyExpiresAt : newExpiresAt;
    return startFamily(
        user, familyId, newTokenHash, now, capped, familyExpiresAt, deviceLabel, ip, userAgent);
  }

  public boolean isUsable(Instant now) {
    return rotatedAt == null && revokedAt == null && expiresAt.isAfter(now);
  }

  public Long getId() {
    return id;
  }

  public User getUser() {
    return user;
  }

  public UUID getFamilyId() {
    return familyId;
  }

  public String getTokenHash() {
    return tokenHash;
  }

  public String getDeviceLabel() {
    return deviceLabel;
  }

  public byte[] getIp() {
    return ip == null ? null : ip.clone();
  }

  public String getUserAgent() {
    return userAgent;
  }

  public Instant getCreatedAt() {
    return createdAt;
  }

  public Instant getLastUsedAt() {
    return lastUsedAt;
  }

  public Instant getExpiresAt() {
    return expiresAt;
  }

  public Instant getFamilyExpiresAt() {
    return familyExpiresAt;
  }

  public Instant getRotatedAt() {
    return rotatedAt;
  }

  public Instant getRevokedAt() {
    return revokedAt;
  }

  public RevokeReason getRevokeReason() {
    return revokeReason;
  }
}
