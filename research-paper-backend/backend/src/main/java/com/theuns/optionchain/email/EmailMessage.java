package com.theuns.optionchain.email;

import java.util.Objects;

/** One transactional mail with a plain-text and an HTML part (multipart/alternative). */
public record EmailMessage(String to, String subject, String text, String html) {
  public EmailMessage {
    Objects.requireNonNull(to);
    Objects.requireNonNull(subject);
    Objects.requireNonNull(text);
    Objects.requireNonNull(html);
  }
}
