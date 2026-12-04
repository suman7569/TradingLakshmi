package com.theuns.optionchain.web.controller.auth;

import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.web.controller.auth.AuthDtos.MeResponse;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemType;
import java.util.List;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** GET /api/v1/me - the signed-in user (ACC-12). DTO only, never the entity (CLAUDE.md B1). */
@RestController
public class MeController {

  private final UserRepository users;

  public MeController(UserRepository users) {
    this.users = users;
  }

  @GetMapping(path = "/api/v1/me", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("isAuthenticated()")
  @Transactional(readOnly = true)
  public MeResponse me(@AuthenticationPrincipal Jwt jwt) {
    User user =
        users
            .findByPublicId(UUID.fromString(jwt.getSubject()))
            .orElseThrow(() -> new ApiException(ProblemType.UNAUTHORIZED, "Sign in again."));
    return new MeResponse(
        user.getPublicId(),
        user.getEmail(),
        user.getDisplayName(),
        user.getEmailVerifiedAt() != null,
        user.isMfaEnabled(),
        user.getCreatedAt(),
        List.of()); // Google linking comes later (U-6)
  }
}
