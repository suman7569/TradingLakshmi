package com.theuns.optionchain.config;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

/** Registers the validated settings records (also imported by web-slice tests). */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties({AppProperties.class, AuthProperties.class})
public class PropertiesConfig {}
