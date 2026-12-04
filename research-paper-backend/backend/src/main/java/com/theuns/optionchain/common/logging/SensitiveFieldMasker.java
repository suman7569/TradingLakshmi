package com.theuns.optionchain.common.logging;

import com.fasterxml.jackson.core.JsonStreamContext;
import net.logstash.logback.mask.FieldMasker;

/**
 * JSON logs: masks the whole value of any field whose name is sensitive (MDC entries, structured
 * arguments, nested objects). Wired in logback-spring.xml.
 */
public class SensitiveFieldMasker implements FieldMasker {

  @Override
  public Object mask(JsonStreamContext context) {
    return LogRedactor.isSensitiveKey(context.getCurrentName()) ? LogRedactor.MASK : null;
  }
}
