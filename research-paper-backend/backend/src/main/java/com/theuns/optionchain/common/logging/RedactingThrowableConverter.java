package com.theuns.optionchain.common.logging;

import ch.qos.logback.classic.pattern.ThrowableProxyConverter;
import ch.qos.logback.classic.spi.IThrowableProxy;

/**
 * Plain-text logs (local profile): {@code %redactedEx} prints exceptions and stack traces with
 * credential shapes redacted (Step 2.7 review: {@code %ex} printed them unredacted).
 */
public class RedactingThrowableConverter extends ThrowableProxyConverter {

  @Override
  protected String throwableProxyToString(IThrowableProxy tp) {
    return LogRedactor.redactText(super.throwableProxyToString(tp));
  }
}
