package com.theuns.optionchain.service.auth;

/** Input of {@link RegistrationService#register}; a password is set after email verification. */
public record RegisterCommand(
    String email,
    String displayName,
    String acceptedTermsVersion,
    String acceptedPrivacyVersion,
    String clientIp,
    String userAgent) {

  @Override
  public String toString() {
    return "RegisterCommand[email=" + email + "]";
  }
}
