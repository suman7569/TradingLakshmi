package com.theuns.optionchain;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.security.servlet.UserDetailsServiceAutoConfiguration;

/**
 * Backend for user accounts and user-owned, non-market data only (CLAUDE.md A1). Kite/Gemini keys,
 * tokens and market data never reach this application.
 */
// No default in-memory user with a generated password (Step 2.7 review); real accounts come
// with the auth steps.
@SpringBootApplication(exclude = UserDetailsServiceAutoConfiguration.class)
public class OptionChainApplication {

  public static void main(String[] args) {
    SpringApplication.run(OptionChainApplication.class, args);
  }
}
