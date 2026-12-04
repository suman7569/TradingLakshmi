package com.theuns.optionchain.email;

/**
 * Port for sending transactional mail (ADR-017). The SMTP adapter is the production implementation;
 * locally SMTP points at Mailpit. Callers never send inside a DB transaction - see {@link
 * MailEvents}.
 */
public interface EmailService {

  void send(EmailMessage message);
}
