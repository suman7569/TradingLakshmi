package com.theuns.optionchain.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.ViewControllerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Clean URL for the verification landing page linked from the email (AUTH_DESIGN 3). */
@Configuration(proxyBeanMethods = false)
public class WebConfig implements WebMvcConfigurer {

  @Override
  public void addViewControllers(ViewControllerRegistry registry) {
    registry.addViewController("/app/verify-email").setViewName("forward:/app/verify-email.html");
    registry
        .addViewController("/app/reset-password")
        .setViewName("forward:/app/reset-password.html");
    registry.addViewController("/app/confirm-email").setViewName("forward:/app/confirm-email.html");
  }
}
