/**
 * Client-Side Zero-Knowledge Web Crypto Encryption Utility
 * Provides 256-bit AES-GCM encryption & decryption with PBKDF2 key derivation.
 * Data is encrypted in the browser BEFORE sending to Firestore, ensuring zero-knowledge at rest.
 */

// Helper to convert ArrayBuffer / Uint8Array to Base64 string
export function bufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

// Helper to convert Base64 string to Uint8Array
export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Checks if the Web Crypto API (crypto.subtle) is available in the current browser environment.
 */
export function isWebCryptoSupported(): boolean {
  return typeof window !== 'undefined' && Boolean(window.crypto?.subtle);
}

/**
 * Generates cryptographically secure random bytes for Salt or IV.
 */
export function generateRandomBytes(length: number): Uint8Array {
  if (typeof window === 'undefined' || !window.crypto?.getRandomValues) {
    throw new Error('CRYPTO_UNAVAILABLE: Cryptographically secure RNG is only supported in browser runtime.');
  }
  const bytes = new Uint8Array(length);
  window.crypto.getRandomValues(bytes);
  return bytes;
}

export const PBKDF2_ITERATIONS = 600_000;
export const LEGACY_V1_PBKDF2_ITERATIONS = 100_000;
export const SALT_BYTE_LENGTH = 16; // 128-bit per-user random salt
export const KEY_VERIFIER_PLAINTEXT = 'write-frankly-zk-verifier-v2';

export type CiphertextVersion = 'v1-aes-gcm' | 'v2-aes-gcm';

/**
 * Derives a non-extractable 256-bit AES-GCM CryptoKey from a user passphrase and per-user salt
 * using PBKDF2-HMAC-SHA256 with 600,000 iterations by default.
 */
export async function deriveKeyFromPassphrase(
  passphrase: string,
  salt: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not supported in this browser environment');
  }
  if (!passphrase) {
    throw new Error('Passphrase is required for key derivation');
  }
  if (!salt || salt.byteLength < SALT_BYTE_LENGTH) {
    throw new Error(`Salt must be at least ${SALT_BYTE_LENGTH} bytes`);
  }
  if (!Number.isInteger(iterations) || iterations < LEGACY_V1_PBKDF2_ITERATIONS) {
    throw new Error('PBKDF2 iteration count is below minimum security threshold');
  }

  const enc = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
  salt?: string;
  version: CiphertextVersion;
}

/**
 * Generates a 128-bit cryptographically random recovery key formatted for user backup.
 * Format: WF-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX
 */
export function generateRecoveryKey(): string {
  const bytes = generateRandomBytes(16);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  const groups = hex.match(/.{1,4}/g) ?? [hex];
  return `WF-${groups.join('-')}`;
}

/**
 * Normalizes a user-entered recovery key before key derivation.
 */
export function normalizeRecoveryKey(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, '');
}

/**
 * Creates an authenticated verifier ciphertext to confirm a passphrase unlocks the right key
 * without ever storing the passphrase or raw key material.
 */
export async function createKeyVerifier(key: CryptoKey): Promise<EncryptedPayload> {
  return encryptText(KEY_VERIFIER_PLAINTEXT, key);
}

/**
 * Verifies a derived CryptoKey against a stored EncryptedPayload verifier.
 */
export async function verifyKeyWithVerifier(
  key: CryptoKey,
  verifier: EncryptedPayload
): Promise<boolean> {
  try {
    const decrypted = await decryptText(verifier.ciphertext, verifier.iv, key);
    return decrypted === KEY_VERIFIER_PLAINTEXT;
  } catch {
    return false;
  }
}

/**
 * Encrypts a plaintext string using AES-GCM 256-bit (v2-aes-gcm envelope).
 * Returns Base64-encoded ciphertext and IV.
 */
export async function encryptText(plainText: string, key: CryptoKey): Promise<EncryptedPayload> {
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not supported in this browser environment');
  }

  const enc = new TextEncoder();
  const iv = generateRandomBytes(12); // Standard 96-bit IV for AES-GCM

  const ciphertextBuffer = await window.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as BufferSource,
    },
    key,
    enc.encode(plainText)
  );

  return {
    ciphertext: bufferToBase64(ciphertextBuffer),
    iv: bufferToBase64(iv),
    version: 'v2-aes-gcm',
  };
}

/**
 * Decrypts an encrypted payload using AES-GCM 256-bit and the provided CryptoKey.
 */
export async function decryptText(ciphertextBase64: string, ivBase64: string, key: CryptoKey): Promise<string> {
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not supported in this browser environment');
  }

  const ciphertext = base64ToUint8Array(ciphertextBase64);
  const iv = base64ToUint8Array(ivBase64);

  const decryptedBuffer = await window.crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as BufferSource,
    },
    key,
    ciphertext as unknown as BufferSource
  );

  const dec = new TextDecoder();
  return dec.decode(decryptedBuffer);
}
