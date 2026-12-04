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
import org.hibernate.annotations.Immutable;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** consents (DATA_DESIGN 1.4). Append-only: @Immutable - Hibernate never issues an UPDATE. */
@Entity
@Immutable
@Table(name = "consents")
public class Consent {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "user_id", nullable = false)
  private User user;

  @Enumerated(EnumType.STRING)
  @Column(name = "document", nullable = false, length = 16)
  private ConsentDocument document;

  @Column(name = "version", nullable = false, length = 32)
  private String version;

  @Column(name = "accepted_at", nullable = false)
  private Instant acceptedAt;

  @JdbcTypeCode(SqlTypes.VARBINARY)
  @Column(name = "ip", length = 16)
  private byte[] ip;

  @Column(name = "user_agent", length = 255)
  private String userAgent;

  protected Consent() {}

  public static Consent accept(
      User user,
      ConsentDocument document,
      String version,
      Instant now,
      byte[] ip,
      String userAgent) {
    Consent c = new Consent();
    c.user = Objects.requireNonNull(user);
    c.document = Objects.requireNonNull(document);
    c.version = Objects.requireNonNull(version);
    c.acceptedAt = Objects.requireNonNull(now);
    c.ip = ip == null ? null : ip.clone();
    c.userAgent = userAgent;
    return c;
  }

  public Long getId() {
    return id;
  }

  public User getUser() {
    return user;
  }

  public ConsentDocument getDocument() {
    return document;
  }

  public String getVersion() {
    return version;
  }

  public Instant getAcceptedAt() {
    return acceptedAt;
  }

  public byte[] getIp() {
    return ip == null ? null : ip.clone();
  }

  public String getUserAgent() {
    return userAgent;
  }
}
