package com.theuns.optionchain.common.web;

import com.theuns.optionchain.config.AuthProperties;
import jakarta.servlet.http.HttpServletRequest;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * Client IP for rate limits and consent/security records (AUTH_DESIGN 12): the socket address,
 * unless it is a configured trusted proxy - then the right-most X-Forwarded-For entry that is not
 * itself a trusted proxy. Never trusts the header from an arbitrary client (spoofing).
 */
@Component
public class ClientIpResolver {

  private final Set<String> trustedProxies;

  public ClientIpResolver(AuthProperties properties) {
    this.trustedProxies =
        Set.copyOf(
            properties.trustedProxies().stream()
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList());
  }

  public String resolve(HttpServletRequest request) {
    String remote = request.getRemoteAddr();
    if (!trustedProxies.contains(remote)) {
      return remote;
    }
    String forwarded = request.getHeader("X-Forwarded-For");
    if (forwarded == null || forwarded.isBlank()) {
      return remote;
    }
    List<String> hops = List.of(forwarded.split(","));
    for (int i = hops.size() - 1; i >= 0; i--) {
      String hop = hops.get(i).trim();
      if (!hop.isEmpty() && !trustedProxies.contains(hop) && isIpLiteral(hop)) {
        return hop;
      }
    }
    return remote;
  }

  /** IP bytes for VARBINARY(16) columns (4 bytes IPv4, 16 bytes IPv6), or null. */
  public static byte[] toBytes(String ip) {
    if (ip == null || !isIpLiteral(ip)) {
      return null;
    }
    try {
      return InetAddress.getByName(ip).getAddress();
    } catch (UnknownHostException e) {
      return null;
    }
  }

  /**
   * Rate-limit key for a client address (Step 3.9): IPv4 as is, IPv6 by its /64 prefix - one
   * customer usually owns a whole /64, so per-address buckets would be trivially bypassed.
   */
  public static String rateLimitKey(String ip) {
    byte[] bytes = toBytes(ip);
    if (bytes == null || bytes.length != 16) {
      return String.valueOf(ip);
    }
    StringBuilder prefix = new StringBuilder();
    for (int i = 0; i < 8; i += 2) {
      prefix
          .append(Integer.toHexString(((bytes[i] & 0xff) << 8) | (bytes[i + 1] & 0xff)))
          .append(':');
    }
    return prefix.append(":/64").toString();
  }

  /** Stored bytes -> text (export: it is the user's own data). Null-safe. */
  public static String toText(byte[] ip) {
    if (ip == null || (ip.length != 4 && ip.length != 16)) {
      return null;
    }
    try {
      return InetAddress.getByAddress(ip).getHostAddress();
    } catch (UnknownHostException e) {
      return null;
    }
  }

  /**
   * Masked for API lists (AUTH_DESIGN 13): IPv4 keeps 3 octets ({@code 203.0.113.x}), IPv6 keeps
   * the first 3 groups ({@code 2001:db8:85a3::x}).
   */
  public static String mask(byte[] ip) {
    if (ip == null) {
      return null;
    }
    if (ip.length == 4) {
      return (ip[0] & 0xff) + "." + (ip[1] & 0xff) + "." + (ip[2] & 0xff) + ".x";
    }
    if (ip.length == 16) {
      return String.format(
              "%x:%x:%x",
              ((ip[0] & 0xff) << 8) | (ip[1] & 0xff),
              ((ip[2] & 0xff) << 8) | (ip[3] & 0xff),
              ((ip[4] & 0xff) << 8) | (ip[5] & 0xff))
          + "::x";
    }
    return null;
  }

  /** Literal check without DNS lookups. */
  static boolean isIpLiteral(String value) {
    return value.matches("^[0-9]{1,3}(\\.[0-9]{1,3}){3}$")
        || value.matches("^[0-9a-fA-F:.]{2,45}$") && value.contains(":");
  }
}
