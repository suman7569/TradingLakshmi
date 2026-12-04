package com.theuns.optionchain.email;

import com.theuns.optionchain.config.AppProperties;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeMessage;
import java.nio.charset.StandardCharsets;
import org.springframework.mail.MailSendException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;

/** SMTP adapter (spring-boot-starter-mail; provider from config - Mailpit locally, U-9 later). */
@Service
public class SmtpEmailService implements EmailService {

  private final JavaMailSender sender;
  private final String from;

  public SmtpEmailService(JavaMailSender sender, AppProperties properties) {
    this.sender = sender;
    this.from = properties.mail().from();
  }

  @Override
  public void send(EmailMessage message) {
    try {
      MimeMessage mime = sender.createMimeMessage();
      MimeMessageHelper helper = new MimeMessageHelper(mime, true, StandardCharsets.UTF_8.name());
      helper.setFrom(from);
      helper.setTo(message.to());
      helper.setSubject(message.subject());
      helper.setText(message.text(), message.html());
      sender.send(mime);
    } catch (MessagingException e) {
      throw new MailSendException("Could not build mail", e);
    }
  }
}
