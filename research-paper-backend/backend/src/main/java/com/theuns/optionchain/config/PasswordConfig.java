package com.theuns.optionchain.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

/** Argon2id with parameters from config (CLAUDE.md B4, AUTH_DESIGN 0). */
@Configuration(proxyBeanMethods = false)
public class PasswordConfig {

  @Bean
  PasswordEncoder passwordEncoder(AuthProperties properties) {
    AuthProperties.Argon2 a = properties.argon2();
    return new Argon2PasswordEncoder(
        a.saltLength(), a.hashLength(), a.parallelism(), a.memoryKib(), a.iterations());
  }
}
