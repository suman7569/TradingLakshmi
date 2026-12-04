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
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** email_verification_tokens (DATA_DESIGN 1.5). Only the SHA-256 hex hash is stored. */
@Entity
@Table(name = "email_verification_tokens")
public class EmailVerificationToken {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "user_id", nullable = false)
  private User user;

  @Enumerated(EnumType.STRING)
  @Column(name = "purpose", nullable = false, length = 16)
  private EmailTokenPurpose purpose;

  @JdbcTypeCode(SqlTypes.CHAR)
  @Column(name = "token_hash", nullable = false, length = 64)
  private String tokenHash;

  @Column(name = "new_email", length = 254)
  private String newEmail;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt;

  @Column(name = "expires_at", nullable = false)
  private Instant expiresAt;

  @Column(name = "used_at")
  private Instant usedAt;

  protected EmailVerificationToken() {}

  public static EmailVerificationToken verifyEmail(
      User user, String tokenHash, Instant now, Instant expiresAt) {
    return create(user, EmailTokenPurpose.VERIFY_EMAIL, tokenHash, null, now, expiresAt);
  }

  public static EmailVerificationToken changeEmail(
      User user, String tokenHash, String newEmail, Instant now, Instant expiresAt) {
    return create(
        user,
        EmailTokenPurpose.CHANGE_EMAIL,
        tokenHash,
        Objects.requireNonNull(newEmail),
        now,
        expiresAt);
  }

  private static EmailVerificationToken create(
      User user,
      EmailTokenPurpose purpose,
      String tokenHash,
      String newEmail,
      Instant now,
      Instant expiresAt) {
    EmailVerificationToken t = new EmailVerificationToken();
    t.user = Objects.requireNonNull(user);
    t.purpose = purpose;
    t.tokenHash = TokenHashes.requireHex(tokenHash);
    t.newEmail = newEmail;
    t.createdAt = Objects.requireNonNull(now);
    t.expiresAt = Objects.requireNonNull(expiresAt);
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

  public EmailTokenPurpose getPurpose() {
    return purpose;
  }

  public String getTokenHash() {
    return tokenHash;
  }

  public String getNewEmail() {
    return newEmail;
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
}
