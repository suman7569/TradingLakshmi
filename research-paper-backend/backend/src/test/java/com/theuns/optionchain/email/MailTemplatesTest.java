package com.theuns.optionchain.email;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;
import org.junit.jupiter.api.Test;

class MailTemplatesTest {

  @Test
  void rendersBothPartsAndEscapesHtml() {
    EmailMessage m =
        new MailTemplates()
            .render(
                "verify-email",
                "a@example.test",
                "Confirm",
                Map.of("link", "https://x.test/app/verify-email#token=abc&<b>"));
    assertThat(m.text()).contains("https://x.test/app/verify-email#token=abc&<b>");
    assertThat(m.html()).contains("token=abc&amp;&lt;b&gt;").doesNotContain("<b>\"");
    assertThat(m.html()).doesNotContain("{{");
  }

  @Test
  void unfilledPlaceholderFailsInsteadOfSendingABrokenMail() {
    assertThatThrownBy(() -> MailTemplates.fill("Hi {{name}}", Map.of(), false))
        .isInstanceOf(IllegalStateException.class);
  }

  @Test
  void verificationMailTextNeverContainsTheEventTokenInToString() {
    assertThat(new MailEvents.VerificationMail("a@b.test", "SECRET-TOKEN").toString())
        .doesNotContain("SECRET-TOKEN");
  }

  @Test
  void step34TemplatesRenderCompletelyAndNoticesCarryNoToken() {
    MailTemplates t = new MailTemplates();
    Map<String, Map<String, String>> templates =
        Map.of(
            "reset-password",
                Map.of("link", "https://x.test/app/reset-password#token=abc", "minutes", "60"),
            "password-changed", Map.of(),
            "confirm-email-change", Map.of("link", "https://x.test/app/confirm-email#token=abc"),
            "email-change-requested", Map.of(),
            "email-change-in-use", Map.of(),
            "email-changed", Map.of());
    templates.forEach(
        (name, values) -> {
          EmailMessage m = t.render(name, "a@example.test", "Subject", values);
          assertThat(m.text()).as(name).doesNotContain("{{").isNotBlank();
          assertThat(m.html()).as(name).doesNotContain("{{").contains("<h1");
          if (values.isEmpty()) {
            assertThat(m.text()).as(name).doesNotContain("token");
          }
        });
    assertThat(new MailEvents.PasswordResetMail("a@b.test", "SECRET-TOKEN", 60).toString())
        .doesNotContain("SECRET-TOKEN");
    assertThat(new MailEvents.EmailChangeConfirmMail("a@b.test", "SECRET-TOKEN").toString())
        .doesNotContain("SECRET-TOKEN");
  }
}
