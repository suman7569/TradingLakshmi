package com.theuns.optionchain.config;

import java.util.concurrent.Executor;
import org.slf4j.MDC;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.task.TaskDecorator;
import org.springframework.scheduling.annotation.EnableAsync;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

/** Small bounded executor for mail; carries the request id (MDC) into the mail thread. */
@Configuration(proxyBeanMethods = false)
@EnableAsync
public class AsyncConfig {

  @Bean(name = "mailExecutor")
  Executor mailExecutor() {
    ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
    executor.setCorePoolSize(2);
    executor.setMaxPoolSize(4);
    executor.setQueueCapacity(500);
    executor.setThreadNamePrefix("mail-");
    executor.setTaskDecorator(mdcPropagating());
    executor.initialize();
    return executor;
  }

  static TaskDecorator mdcPropagating() {
    return task -> {
      var context = MDC.getCopyOfContextMap();
      return () -> {
        if (context != null) {
          MDC.setContextMap(context);
        }
        try {
          task.run();
        } finally {
          MDC.clear();
        }
      };
    };
  }
}
