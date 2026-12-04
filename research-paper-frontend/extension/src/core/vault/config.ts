// Vault configuration (KITE_INTEGRATION_DESIGN 2.2-2.4). Defaults are the design values;
// they move into the versioned config files in the config step (IMPLEMENTATION_PLAN 4.0d).
import { z } from 'zod';

/** OWASP Password Storage Cheat Sheet (read 2026-11-29): PBKDF2-HMAC-SHA256 600,000. */
export const PBKDF2_ITERATIONS_FLOOR = 600_000;

export const VaultConfigSchema = z
  .strictObject({
    /** Floor enforced by zod: a config can raise the count, never lower it below 600,000. */
    iterations: z.int().min(PBKDF2_ITERATIONS_FLOOR).max(10_000_000),
    minPassphraseLength: z.int().min(8).max(1024),
    autoLock: z.strictObject({
      idleMinutes: z
        .int()
        .min(1)
        .max(24 * 60),
      maxHours: z
        .int()
        .min(1)
        .max(7 * 24),
      /** Step 4.5: idle times the user may pick (minutes) [TA]; the default must be one of them. */
      idleChoicesMinutes: z
        .array(
          z
            .int()
            .min(1)
            .max(24 * 60),
        )
        .min(1)
        .max(12)
        .default([5, 15, 30, 60, 120, 240]),
    }),
    attempts: z.strictObject({
      free: z.int().min(1).max(100),
      /** Wait after each further failure; the last value repeats (cap). */
      waitsSeconds: z
        .array(
          z
            .int()
            .min(1)
            .max(24 * 3600),
        )
        .min(1)
        .max(20),
    }),
  })
  .refine((c) => c.autoLock.idleChoicesMinutes.includes(c.autoLock.idleMinutes), {
    message: 'autoLock.idleMinutes must be one of idleChoicesMinutes',
  })
  .brand<'VaultConfig'>();

/** A config that passed the schema (incl. the iteration floor). */
export type VaultConfig = z.infer<typeof VaultConfigSchema>;

export const DEFAULT_VAULT_CONFIG: VaultConfig = VaultConfigSchema.parse({
  iterations: PBKDF2_ITERATIONS_FLOOR,
  minPassphraseLength: 12,
  autoLock: { idleMinutes: 60, maxHours: 12 },
  attempts: { free: 5, waitsSeconds: [30, 60, 300, 900] },
});

export function parseVaultConfig(input: unknown): VaultConfig {
  return VaultConfigSchema.parse(input);
}
