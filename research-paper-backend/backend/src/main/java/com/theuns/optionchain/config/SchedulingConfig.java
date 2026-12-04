package com.theuns.optionchain.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/** Enables @Scheduled (deletion job, Step 3.5). Jobs themselves are switched by properties. */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
public class SchedulingConfig {}
