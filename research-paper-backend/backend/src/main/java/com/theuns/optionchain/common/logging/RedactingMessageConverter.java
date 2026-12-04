package com.theuns.optionchain.common.logging;

import ch.qos.logback.classic.pattern.MessageConverter;
import ch.qos.logback.classic.spi.ILoggingEvent;

/**
 * Plain-text logs (local profile): {@code %redactedMsg} prints the message with credential shapes
 * redacted. Registered as a conversion rule in logback-spring.xml.
 */
public class RedactingMessageConverter extends MessageConverter {

  @Override
  public String convert(ILoggingEvent event) {
    return LogRedactor.redactText(super.convert(event));
  }
}
