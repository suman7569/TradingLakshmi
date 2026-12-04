package com.theuns.optionchain.common.logging;

import com.fasterxml.jackson.core.JsonStreamContext;
import net.logstash.logback.mask.ValueMasker;

/**
 * JSON logs: redacts credential shapes inside every string value - the log message, exception
 * messages and stack traces included. Wired in logback-spring.xml.
 */
public class SensitiveValueMasker implements ValueMasker {

  @Override
  public Object mask(JsonStreamContext context, Object value) {
    if (value instanceof CharSequence text) {
      String original = text.toString();
      String redacted = LogRedactor.redactText(original);
      return redacted.equals(original) ? null : redacted;
    }
    return null;
  }
}
