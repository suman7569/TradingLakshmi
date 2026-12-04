import rawConfig from '../config/analytics.v1.json' with { type: 'json' };
import { AnalyticsConfigSchema } from './schema';

export const ANALYTICS_CONFIG = AnalyticsConfigSchema.parse(rawConfig);
