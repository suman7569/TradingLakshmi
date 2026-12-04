package com.theuns.optionchain.common.web;

import static org.assertj.core.api.Assertions.assertThat;

import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.support.TestAuthProperties;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class ClientIpResolverTest {

  static AuthProperties withProxies(List<String> proxies) {
    AuthProperties d = TestAuthProperties.defaults();
    return new AuthProperties(
        d.argon2(),
        d.password(),
        d.emailToken(),
        d.rateLimits(),
        d.accessToken(),
        d.refreshToken(),
        d.lockout(),
        d.deletion(),
        d.recentAuthWindow(),
        proxies);
  }

  static MockHttpServletRequest request(String remote, String xff) {
    MockHttpServletRequest r = new MockHttpServletRequest();
    r.setRemoteAddr(remote);
    if (xff != null) {
      r.addHeader("X-Forwarded-For", xff);
    }
    return r;
  }

  @Test
  void ignoresForwardedForFromAnUntrustedClient() {
    ClientIpResolver resolver = new ClientIpResolver(withProxies(List.of()));
    assertThat(resolver.resolve(request("203.0.113.9", "1.1.1.1"))).isEqualTo("203.0.113.9");
  }

  @Test
  void usesTheRightMostUntrustedHopBehindATrustedProxy() {
    ClientIpResolver resolver = new ClientIpResolver(withProxies(List.of("10.0.0.2", "10.0.0.3")));
    assertThat(resolver.resolve(request("10.0.0.2", "198.51.100.1, 203.0.113.7, 10.0.0.3")))
        .isEqualTo("203.0.113.7");
    assertThat(resolver.resolve(request("10.0.0.2", "not-an-ip"))).isEqualTo("10.0.0.2");
  }

  @Test
  void ipBytesForStorage() {
    assertThat(ClientIpResolver.toBytes("203.0.113.7")).containsExactly(203, 0, 113, 7);
    assertThat(ClientIpResolver.toBytes("::1")).hasSize(16);
    assertThat(ClientIpResolver.toBytes("example.test")).isNull(); // never a DNS lookup
  }

  @org.junit.jupiter.api.Test
  void masksAndPrintsStoredAddresses() {
    byte[] v4 = ClientIpResolver.toBytes("203.0.113.25");
    byte[] v6 = ClientIpResolver.toBytes("2001:db8:85a3::8a2e:370:7334");
    org.assertj.core.api.Assertions.assertThat(ClientIpResolver.mask(v4)).isEqualTo("203.0.113.x");
    org.assertj.core.api.Assertions.assertThat(ClientIpResolver.mask(v6))
        .isEqualTo("2001:db8:85a3::x");
    org.assertj.core.api.Assertions.assertThat(ClientIpResolver.toText(v4))
        .isEqualTo("203.0.113.25");
    org.assertj.core.api.Assertions.assertThat(ClientIpResolver.mask(null)).isNull();
    org.assertj.core.api.Assertions.assertThat(ClientIpResolver.toText(new byte[3])).isNull();
  }

  @org.junit.jupiter.api.Test
  void rateLimitKeysGroupIpv6By64() {
    org.assertj.core.api.Assertions.assertThat(
            ClientIpResolver.rateLimitKey("2001:db8:1:2:aaaa::1"))
        .isEqualTo(ClientIpResolver.rateLimitKey("2001:db8:1:2:bbbb:cccc:dddd:eeee"))
        .isEqualTo("2001:db8:1:2::/64");
    org.assertj.core.api.Assertions.assertThat(ClientIpResolver.rateLimitKey("2001:db8:1:3::1"))
        .isNotEqualTo(ClientIpResolver.rateLimitKey("2001:db8:1:2::1"));
    org.assertj.core.api.Assertions.assertThat(ClientIpResolver.rateLimitKey("203.0.113.7"))
        .isEqualTo("203.0.113.7");
  }
}
