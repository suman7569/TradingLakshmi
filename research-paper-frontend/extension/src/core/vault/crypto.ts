// WebCrypto helpers for the vault (KITE_INTEGRATION_DESIGN 2.1): PBKDF2-HMAC-SHA-256 ->
// AES-GCM-256, fresh 12-byte IV per encryption, AAD binds a ciphertext to its slot.
// Works in the service worker, offscreen page, workers and Node 22 (globalThis.crypto).

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toB64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64Url(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function randomBytes(cryptoImpl: Crypto, length: number): Uint8Array<ArrayBuffer> {
  return cryptoImpl.getRandomValues(new Uint8Array(length));
}

/** NFKC so the same passphrase typed on different keyboards/IMEs derives the same key. */
export function normalisePassphrase(passphrase: string): string {
  return passphrase.normalize('NFKC');
}

/** Derives an extractable AES-GCM key (raw bytes go to storage.session, DATA_DESIGN 4.1). */
export async function deriveKey(
  cryptoImpl: Crypto,
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<CryptoKey> {
  const base = await cryptoImpl.subtle.importKey(
    'raw',
    encoder.encode(normalisePassphrase(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return cryptoImpl.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

export async function exportRawKey(cryptoImpl: Crypto, key: CryptoKey): Promise<string> {
  return toB64Url(new Uint8Array(await cryptoImpl.subtle.exportKey('raw', key)));
}

/** Re-imports the session key as NON-extractable: the only key object code keeps using. */
export function importRawKey(cryptoImpl: Crypto, keyB64: string): Promise<CryptoKey> {
  return cryptoImpl.subtle.importKey('raw', fromB64Url(keyB64), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export interface Sealed {
  iv: string;
  ct: string;
}

export async function seal(
  cryptoImpl: Crypto,
  key: CryptoKey,
  plaintext: string,
  aad: string,
): Promise<Sealed> {
  const iv = randomBytes(cryptoImpl, 12);
  const ct = await cryptoImpl.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(aad), tagLength: 128 },
    key,
    encoder.encode(plaintext),
  );
  return { iv: toB64Url(iv), ct: toB64Url(new Uint8Array(ct)) };
}

/** Throws (OperationError) on wrong key, changed ciphertext/IV, or wrong AAD. */
export async function open(
  cryptoImpl: Crypto,
  key: CryptoKey,
  sealed: Sealed,
  aad: string,
): Promise<string> {
  const pt = await cryptoImpl.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: fromB64Url(sealed.iv),
      additionalData: encoder.encode(aad),
      tagLength: 128,
    },
    key,
    fromB64Url(sealed.ct),
  );
  return decoder.decode(pt);
}
