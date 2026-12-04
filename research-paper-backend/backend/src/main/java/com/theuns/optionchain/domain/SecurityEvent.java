package com.theuns.optionchain.domain;

import com.theuns.optionchain.common.logging.LogRedactor;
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
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import org.hibernate.annotations.Immutable;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * security_events (DATA_DESIGN 1.12). Append-only (@Immutable). Metadata is small and can never
 * contain a secret: keys that look sensitive are refused at construction (ACC-14).
 */
@Entity
@Immutable
@Table(name = "security_events")
public class SecurityEvent {

  /** ck_se_metadata_size: JSON_LENGTH(metadata) <= 16. */
  public static final int MAX_METADATA_KEYS = 16;

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "user_id", nullable = false)
  private User user;

  @Enumerated(EnumType.STRING)
  @Column(name = "type", nullable = false, length = 48)
  private SecurityEventType type;

  @JdbcTypeCode(SqlTypes.VARBINARY)
  @Column(name = "ip", length = 16)
  private byte[] ip;

  @Column(name = "user_agent", length = 255)
  private String userAgent;

  @JdbcTypeCode(SqlTypes.JSON)
  @Column(name = "metadata")
  private Map<String, Object> metadata;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt;

  protected SecurityEvent() {}

  public static SecurityEvent of(
      User user,
      SecurityEventType type,
      Instant now,
      byte[] ip,
      String userAgent,
      Map<String, ?> metadata) {
    SecurityEvent e = new SecurityEvent();
    e.user = Objects.requireNonNull(user);
    e.type = Objects.requireNonNull(type);
    e.createdAt = Objects.requireNonNull(now);
    e.ip = ip == null ? null : ip.clone();
    e.userAgent = userAgent;
    if (metadata != null && !metadata.isEmpty()) {
      if (metadata.size() > MAX_METADATA_KEYS) {
        throw new IllegalArgumentException("too many metadata keys");
      }
      for (String key : metadata.keySet()) {
        // DATA_DESIGN 1.12: no password/token/secret/api_key/access_token - and no "code" key.
        if (LogRedactor.isSensitiveKey(key)
            || key.toLowerCase(java.util.Locale.ROOT).contains("code")) {
          throw new IllegalArgumentException("metadata key not allowed: " + key);
        }
      }
      e.metadata = new LinkedHashMap<>(metadata);
    }
    return e;
  }

  public Long getId() {
    return id;
  }

  public User getUser() {
    return user;
  }

  public SecurityEventType getType() {
    return type;
  }

  public byte[] getIp() {
    return ip == null ? null : ip.clone();
  }

  public String getUserAgent() {
    return userAgent;
  }

  public Map<String, Object> getMetadata() {
    return metadata == null ? Map.of() : Map.copyOf(metadata);
  }

  public Instant getCreatedAt() {
    return createdAt;
  }
}
