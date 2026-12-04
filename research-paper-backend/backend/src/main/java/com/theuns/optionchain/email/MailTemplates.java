package com.theuns.optionchain.email;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;
import org.springframework.web.util.HtmlUtils;

/**
 * Tiny template renderer for mail (classpath:templates/mail/NAME.html and NAME.txt). Placeholders
 * are {@code {{name}}}; values are HTML-escaped in the HTML part. Deliberately minimal - no
 * expression language, no template engine dependency (W8).
 */
@Component
public class MailTemplates {

  private final Map<String, String> cache = new ConcurrentHashMap<>();

  public EmailMessage render(String name, String to, String subject, Map<String, String> values) {
    return new EmailMessage(
        to,
        subject,
        fill(load(name + ".txt"), values, false),
        fill(load(name + ".html"), values, true));
  }

  static String fill(String template, Map<String, String> values, boolean html) {
    String out = template;
    for (Map.Entry<String, String> e : values.entrySet()) {
      String value = html ? HtmlUtils.htmlEscape(e.getValue()) : e.getValue();
      out = out.replace("{{" + e.getKey() + "}}", value);
    }
    if (out.contains("{{")) {
      throw new IllegalStateException("Unfilled placeholder in mail template");
    }
    return out;
  }

  private String load(String file) {
    return cache.computeIfAbsent(
        file,
        f -> {
          try (InputStream in = MailTemplates.class.getResourceAsStream("/templates/mail/" + f)) {
            if (in == null) {
              throw new IllegalStateException("Mail template missing: " + f);
            }
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
          } catch (IOException e) {
            throw new UncheckedIOException(e);
          }
        });
  }
}
