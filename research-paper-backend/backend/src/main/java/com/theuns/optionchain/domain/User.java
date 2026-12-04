package com.theuns.optionchain.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * users (DATA_DESIGN 1.3). Never returned from a controller - DTO records only (CLAUDE.md B1).
 * Times are supplied by the caller from the injected UTC clock (no DB defaults).
 */
@Entity
@Table(name = "users")
public class User {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @JdbcTypeCode(SqlTypes.BINARY)
  @Column(name = "public_id", nullable = false, updatable = false, length = 16)
  private UUID publicId;

  @Column(name = "email", nullable = false, length = 254)
  private String email;

  /** trim + lower-case (Locale.ROOT) in Java; unique with utf8mb4_0900_bin (DATA_DESIGN 1.3). */
  @Column(name = "email_normalized", nullable = false, length = 254)
  private String emailNormalized;

  @Column(name = "email_verified_at")
  private Instant emailVerifiedAt;

  /** Argon2id PHC string; null = no password (Google-only, later). */
  @Column(name = "password_hash", length = 255)
  private String passwordHash;

  @Column(name = "display_name", length = 64)
  private String displayName;

  @Enumerated(EnumType.STRING)
  @Column(name = "status", nullable = false, length = 24)
  private UserStatus status;

  /**
   * AUTH_DESIGN 5.1 'ver' claim; incremented to invalidate all access tokens. INT UNSIGNED column:
   * Connector/J reports it as Types.INTEGER, so it maps to int (Hibernate validate).
   */
  @Column(name = "token_version", nullable = false)
  private int tokenVersion;

  @Column(name = "mfa_enabled", nullable = false)
  private boolean mfaEnabled;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt;

  protected User() {}

  /** A newly registered, unverified user. */
  public static User register(
      UUID publicId, String email, String emailNormalized, String passwordHash, Instant now) {
    User u = new User();
    u.publicId = Objects.requireNonNull(publicId);
    u.email = Objects.requireNonNull(email);
    u.emailNormalized = Objects.requireNonNull(emailNormalized);
    u.passwordHash = passwordHash;
    u.status = UserStatus.PENDING_VERIFICATION;
    u.tokenVersion = 0;
    u.mfaEnabled = false;
    u.createdAt = Objects.requireNonNull(now);
    u.updatedAt = now;
    return u;
  }

  /** Optional display name (1..64, validated at the API boundary). */
  public User withDisplayName(String name, Instant now) {
    this.displayName = name == null || name.isBlank() ? null : name.strip();
    this.updatedAt = now;
    return this;
  }

  /** New password (reset or change): new hash + token_version++ (old access tokens die). */
  public void changePassword(String newHash, Instant now) {
    this.passwordHash = Objects.requireNonNull(newHash);
    incrementTokenVersion(now);
  }

  /** Confirmed email change: the new address is proven, so it is verified from now on. */
  public void changeEmail(String newEmail, String newEmailNormalized, Instant now) {
    this.email = Objects.requireNonNull(newEmail);
    this.emailNormalized = Objects.requireNonNull(newEmailNormalized);
    verifyEmail(now);
    this.updatedAt = now;
  }

  /** GRACE_PERIOD deletion requested: login refused until cancelled or deleted. */
  public void markDeletionPending(Instant now) {
    this.status = UserStatus.DELETION_PENDING;
    incrementTokenVersion(now);
  }

  /** Deletion cancelled within the grace period (only verified users can request deletion). */
  public void cancelDeletion(Instant now) {
    if (status == UserStatus.DELETION_PENDING) {
      this.status = UserStatus.ACTIVE;
      this.updatedAt = now;
    }
  }

  /** Marks the email verified and activates the account (ck_users_verified). */
  public void verifyEmail(Instant now) {
    this.emailVerifiedAt = now;
    if (status == UserStatus.PENDING_VERIFICATION) {
      this.status = UserStatus.ACTIVE;
    }
    this.updatedAt = now;
  }

  /** logout-all etc.: every outstanding access token stops validating ('ver' claim). */
  public void incrementTokenVersion(Instant now) {
    this.tokenVersion++;
    this.updatedAt = now;
  }

  /** Re-hash with current Argon2 parameters after a successful login (upgradeEncoding). */
  public void upgradePasswordHash(String newHash, Instant now) {
    this.passwordHash = newHash;
    this.updatedAt = now;
  }

  public void changePasswordHash(String newHash, Instant now) {
    this.passwordHash = newHash;
    this.tokenVersion++;
    this.updatedAt = now;
  }

  public Long getId() {
    return id;
  }

  public UUID getPublicId() {
    return publicId;
  }

  public String getEmail() {
    return email;
  }

  public String getEmailNormalized() {
    return emailNormalized;
  }

  public Instant getEmailVerifiedAt() {
    return emailVerifiedAt;
  }

  public String getPasswordHash() {
    return passwordHash;
  }

  public String getDisplayName() {
    return displayName;
  }

  public UserStatus getStatus() {
    return status;
  }

  public int getTokenVersion() {
    return tokenVersion;
  }

  public boolean isMfaEnabled() {
    return mfaEnabled;
  }

  public Instant getCreatedAt() {
    return createdAt;
  }

  public Instant getUpdatedAt() {
    return updatedAt;
  }
}
