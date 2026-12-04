package com.theuns.optionchain.web.controller.account;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** DTOs of /api/v1/account (Step 3.5). Never entities (CLAUDE.md B1). */
public final class AccountDtos {

  private AccountDtos() {}

  public record SessionDto(
      UUID id,
      String deviceLabel,
      Instant createdAt,
      Instant lastUsedAt,
      Instant expiresAt,
      boolean current) {}

  public record SecurityEventDto(String type, Instant occurredAt, String ipMasked) {}

  public record SecurityEventPage(List<SecurityEventDto> items, String nextCursor) {}

  /** confirm must be exactly "DELETE" (typed by the user; AUTH_DESIGN 7). */
  public record DeleteAccountRequest(
      @NotNull @Size(max = 1024) String currentPassword,
      @NotNull @Pattern(regexp = "^DELETE$") String confirm) {
    @Override
    public String toString() {
      return "DeleteAccountRequest[currentPassword=<redacted>]";
    }
  }

  public record DeletionResponse(String status, Instant effectiveAt) {}
}
