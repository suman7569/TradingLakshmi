package com.theuns.optionchain.service.auth;

/**
 * Input of {@link RegistrationService#register}; {@code password} is never logged or stored raw.
 */
public record RegisterCommand(
    String email,
    String password,
    String displayName,
    String acceptedTermsVersion,
    String acceptedPrivacyVersion,
    String clientIp,
    String userAgent) {

  @Override
  public String toString() {
    return "RegisterCommand[email=" + email + ", password=<redacted>]";
  }
}
