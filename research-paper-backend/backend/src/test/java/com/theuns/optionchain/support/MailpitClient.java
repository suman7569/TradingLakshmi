package com.theuns.optionchain.support;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.springframework.web.client.RestClient;

/** Reads mail captured by Mailpit through its REST API (/api/v1/messages, /api/v1/message/{id}). */
public final class MailpitClient {

  public record Mail(String to, String subject, String text, String html) {}

  private final RestClient http;
  private final ObjectMapper json = new ObjectMapper();

  public MailpitClient(String baseUrl) {
    this.http = RestClient.create(baseUrl);
  }

  public List<Mail> messagesTo(String address) {
    JsonNode list =
        read(http.get().uri("/api/v1/messages?limit=500").retrieve().body(String.class));
    List<Mail> out = new ArrayList<>();
    for (JsonNode m : list.path("messages")) {
      for (JsonNode to : m.path("To")) {
        if (address.equalsIgnoreCase(to.path("Address").asText())) {
          JsonNode full =
              read(
                  http.get()
                      .uri("/api/v1/message/" + m.path("ID").asText())
                      .retrieve()
                      .body(String.class));
          out.add(
              new Mail(
                  address,
                  full.path("Subject").asText(),
                  full.path("Text").asText(),
                  full.path("HTML").asText()));
        }
      }
    }
    return out;
  }

  /** Mail is sent asynchronously after commit: poll until it arrives (or give up). */
  public List<Mail> awaitMessagesTo(String address, int count, Duration timeout) {
    long deadline = System.nanoTime() + timeout.toNanos();
    List<Mail> found = List.of();
    while (System.nanoTime() < deadline) {
      found = messagesTo(address);
      if (found.size() >= count) {
        return found;
      }
      try {
        Thread.sleep(200);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        break;
      }
    }
    return found;
  }

  public static Optional<String> tokenFrom(Mail mail) {
    java.util.regex.Matcher m =
        java.util.regex.Pattern.compile("#token=([A-Za-z0-9_-]{43})").matcher(mail.text());
    return m.find() ? Optional.of(m.group(1)) : Optional.empty();
  }

  private JsonNode read(String body) {
    try {
      return json.readTree(body);
    } catch (java.io.IOException e) {
      throw new IllegalStateException(e);
    }
  }
}
