import { z } from 'zod';
import rawGuardConfig from '../../../config/ai-guard.v1.json';

export const GuardConfigSchema = z.strictObject({
  version: z.string().regex(/^guard-[0-9]+$/),
  adviceWords: z.array(z.string().min(1).max(40)).min(1),
  adviceRequestPatterns: z.array(z.string().min(1)).min(1),
  adviceOutputPatterns: z.array(z.string().min(1)).min(1),
  allowPhrases: z.array(z.string().min(1).max(100)),
  flags: z.literal('iu'),
});

export const GUARD_CONFIG = GuardConfigSchema.parse(rawGuardConfig);
export type GuardConfig = z.infer<typeof GuardConfigSchema>;
