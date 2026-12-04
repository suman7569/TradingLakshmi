package com.theuns.optionchain.common.logging;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class LogRedactorTest {

  @ParameterizedTest
  @ValueSource(
      strings = {
        "password",
        "Password",
        "newPassword",
        "PASSWORD_HASH",
        "token",
        "access_token",
        "refreshToken",
        "X-Token",
        "secret",
        "api_secret",
        "clientSecret",
        "apiKey",
        "api_key",
        "X-API-KEY",
        "authorization",
        "Authorization",
        "proxy-authorization",
        "passphrase",
        "cookie",
        "recovery_code",
        "totpSecret"
      })
  void sensitiveKeysAreDetectedCaseInsensitivelyIgnoringSeparators(String key) {
    assertThat(LogRedactor.isSensitiveKey(key)).as(key).isTrue();
  }

  @ParameterizedTest
  @ValueSource(strings = {"requestId", "email", "status", "path", "userPublicId", "message"})
  void ordinaryKeysAreKept(String key) {
    assertThat(LogRedactor.isSensitiveKey(key)).as(key).isFalse();
  }

  @Test
  void credentialShapesInFreeTextAreRedacted() {
    assertThat(LogRedactor.redactText("Authorization: Bearer abc.def.ghi"))
        .isEqualTo("Authorization: Bearer [REDACTED]");
    assertThat(LogRedactor.redactText("login password=hunter2pw ok"))
        .isEqualTo("login password=[REDACTED] ok");
    assertThat(LogRedactor.redactText("{\"refreshToken\":\"rt-123\"}"))
        .isEqualTo("{\"refreshToken\":\"[REDACTED]\"}");
    assertThat(LogRedactor.redactText("GET /verify?token=abc123&x=1"))
        .isEqualTo("GET /verify?token=[REDACTED]&x=1");
    assertThat(LogRedactor.redactText("jwt eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln end"))
        .isEqualTo("jwt [REDACTED] end");
    assertThat(LogRedactor.redactText("header token key:accesstoken sent"))
        .isEqualTo("header token [REDACTED] sent");
  }

  @org.junit.jupiter.params.ParameterizedTest
  @ValueSource(
      strings = {
        "newPassword=hunter2pw",
        "{\"newPassword\":\"hunter2pw\"}",
        "currentPassword: hunter2pw",
        "client_secret=hunter2pw",
        "api_secret=hunter2pw",
        "x-api-key: hunter2pw",
        "Authorization: Basic aHVudGVyMnB3OmZvbw==",
        "GET /callback?request_token=hunter2pw&status=success",
        "enctoken=hunter2pw",
        "totp_code=hunter2pw",
        "recovery_code=hunter2pw",
        "GET /v1beta/models?key=hunter2pw"
      })
  void prefixedKeysAndOtherShapesFoundInTheStep27ReviewAreRedacted(String text) {
    String out = LogRedactor.redactText(text);
    assertThat(out).as(text).doesNotContain("hunter2pw").doesNotContain("aHVudGVyMnB3");
    assertThat(out).contains(LogRedactor.MASK);
  }

  @Test
  void ordinaryTextIsUnchanged() {
    String text = "User registered; verification mail queued (token expires in 24h)";
    assertThat(LogRedactor.redactText(text)).isEqualTo(text);
    assertThat(LogRedactor.redactText(null)).isNull();
  }
}
