// Vault storage shapes (KITE_INTEGRATION_DESIGN 2, DATA_DESIGN 4). Everything that is
// written to chrome.storage is declared here with its zod schema.
import { z } from 'zod';
import { defineStorageKey } from '../storage/chromeStorage';

const B64Url = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .max(16_384);

export const KDF_ALG = 'PBKDF2-SHA-256' as const;

export const KdfParams = z.strictObject({
  alg: z.literal(KDF_ALG),
  /** Stored per vault so the count can be raised later (KITE 2.2 upgrade path). */
  iterations: z.int().min(1).max(10_000_000),
  /** 16 random bytes, base64url. */
  salt: B64Url.length(22),
});
export type KdfParams = z.infer<typeof KdfParams>;

/** AES-GCM output: 12-byte IV (base64url, 16 chars) + ciphertext with 16-byte tag. */
const Sealed = { iv: B64Url.length(16), ct: B64Url.min(22) };

/** storage.local `vault.meta`: KDF parameters + an encrypted check value (Step 2.3, ADR-028). */
export const VaultMeta = z.strictObject({
  v: z.literal(1),
  kdf: KdfParams,
  check: z.strictObject(Sealed),
  createdAt: z.int().nonnegative(),
});
export type VaultMeta = z.infer<typeof VaultMeta>;

/** storage.local `vault.kite` / `vault.gemini` (DATA_DESIGN 4.2 shape). */
export const VaultBlob = z.strictObject({ v: z.literal(1), kdf: KdfParams, ...Sealed });
export type VaultBlob = z.infer<typeof VaultBlob>;

/** storage.local `vault.attempts` (KITE 2.4). */
export const VaultAttempts = z.strictObject({
  v: z.literal(1),
  failures: z.int().nonnegative(),
  lastFailureAt: z.int().nonnegative(),
  waitUntil: z.int().nonnegative(),
});
export type VaultAttempts = z.infer<typeof VaultAttempts>;

/** storage.session `vault.unlocked` (DATA_DESIGN 4.1): raw 256-bit key, memory-only area. */
export const VaultUnlocked = z.strictObject({
  v: z.literal(1),
  keyB64: B64Url.length(43),
  unlockedAt: z.int().nonnegative(),
  autoLockAt: z.int().nonnegative(),
});
export type VaultUnlocked = z.infer<typeof VaultUnlocked>;

/** Plaintext inside each slot. */
export const SLOT_SCHEMAS = {
  kite: z.strictObject({
    apiKey: z.string().min(1).max(256),
    apiSecret: z.string().min(1).max(256),
  }),
  gemini: z.strictObject({ apiKey: z.string().min(1).max(256) }),
} as const;
export type VaultSlot = keyof typeof SLOT_SCHEMAS;
export type SlotValue<S extends VaultSlot> = z.infer<(typeof SLOT_SCHEMAS)[S]>;
export const VAULT_SLOTS = Object.keys(SLOT_SCHEMAS) as VaultSlot[];

/** storage.local `vault.settings` (Step 4.5): the user's auto-lock choice. No secret. */
export const VaultSettings = z.strictObject({
  v: z.literal(1),
  idleMinutes: z
    .int()
    .min(1)
    .max(24 * 60),
});
export type VaultSettings = z.infer<typeof VaultSettings>;

export const VAULT_KEYS = {
  meta: defineStorageKey('local', 'vault.meta', VaultMeta),
  settings: defineStorageKey('local', 'vault.settings', VaultSettings),
  attempts: defineStorageKey('local', 'vault.attempts', VaultAttempts),
  unlocked: defineStorageKey('session', 'vault.unlocked', VaultUnlocked),
  slots: {
    kite: defineStorageKey('local', 'vault.kite', VaultBlob),
    gemini: defineStorageKey('local', 'vault.gemini', VaultBlob),
  },
} as const;

/** Additional data bound into each ciphertext: a blob cannot be moved to another slot. */
export const aadFor = (slot: VaultSlot | 'check'): string => `vault.${slot}:v1`;
