import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  bufferToBase64,
  base64ToUint8Array,
  generateRandomBytes,
  generateRecoveryKey,
  normalizeRecoveryKey,
  deriveKeyFromPassphrase,
  createKeyVerifier,
  verifyKeyWithVerifier,
  encryptText,
  decryptText,
  PBKDF2_ITERATIONS,
  SALT_BYTE_LENGTH,
} from '../lib/crypto.ts';

// Polyfill window.crypto in node test environment if needed
if (typeof window === 'undefined') {
  (global as unknown as { window: { crypto: Crypto } }).window = {
    crypto: globalThis.crypto,
  };
}

describe('Web Crypto Test Suite', () => {
  it('Base64 Encoding and Decoding round-trip', () => {
    const raw = new Uint8Array([0, 1, 2, 255, 128, 64, 32]);
    const b64 = bufferToBase64(raw);
    const decoded = base64ToUint8Array(b64);
    assert.deepEqual(Array.from(decoded), Array.from(raw));
  });

  it('Random byte generation', () => {
    const bytes1 = generateRandomBytes(16);
    const bytes2 = generateRandomBytes(16);
    assert.equal(bytes1.length, 16);
    assert.equal(bytes2.length, 16);
    // Two random generations should not match
    assert.notDeepEqual(Array.from(bytes1), Array.from(bytes2));
  });

  it('AES-GCM Key Derivation and Encryption/Decryption Round-Trip', async () => {
    const passphrase = 'SuperSecretUserPassword123!';
    const salt = generateRandomBytes(16);
    const secretJournalEntry = 'Today was intense. I finally confronted my fear of public speaking.';

    const key = await deriveKeyFromPassphrase(passphrase, salt);
    assert.ok(key, 'CryptoKey should be derived');

    // Encrypt
    const encrypted = await encryptText(secretJournalEntry, key);
    assert.ok(encrypted.ciphertext, 'Ciphertext should exist');
    assert.ok(encrypted.iv, 'IV should exist');
    assert.notEqual(encrypted.ciphertext, secretJournalEntry, 'Ciphertext must not be plaintext');

    // Decrypt
    const decrypted = await decryptText(encrypted.ciphertext, encrypted.iv, key);
    assert.equal(decrypted, secretJournalEntry, 'Decrypted text must match original plaintext exactly');
  });

  it('Decryption with incorrect key should fail', async () => {
    const salt = generateRandomBytes(16);
    const key1 = await deriveKeyFromPassphrase('PasswordA', salt);
    const key2 = await deriveKeyFromPassphrase('PasswordB', salt);

    const encrypted = await encryptText('Top secret data', key1);
    await assert.rejects(
      async () => {
        await decryptText(encrypted.ciphertext, encrypted.iv, key2);
      },
      /operation failed|OperationError/i
    );
  });

  it('uses >= 600,000 PBKDF2-SHA256 iterations, non-extractable CryptoKey, and v2-aes-gcm envelopes', async () => {
    assert.ok(PBKDF2_ITERATIONS >= 600_000, 'PBKDF2 iterations must be at least 600,000');
    assert.equal(SALT_BYTE_LENGTH, 16, 'Per-user salt must be 128 bits (16 bytes)');

    const salt = generateRandomBytes(SALT_BYTE_LENGTH);
    const key = await deriveKeyFromPassphrase('ZeroKnowledgePassphrase!2026', salt);
    assert.equal(key.extractable, false, 'Derived CryptoKey must be non-extractable');

    const payload = await encryptText('Private reflection', key);
    assert.equal(payload.version, 'v2-aes-gcm', 'New ciphertexts must use v2-aes-gcm version');

    // Rejects short salts
    await assert.rejects(
      async () => deriveKeyFromPassphrase('ValidPassphrase123', new Uint8Array(8)),
      /Salt must be at least/
    );
  });

  it('verifies derived keys with key verifier and generates unique recovery keys', async () => {
    const salt = generateRandomBytes(SALT_BYTE_LENGTH);
    const rightKey = await deriveKeyFromPassphrase('CorrectHorseBatteryStaple', salt);
    const wrongKey = await deriveKeyFromPassphrase('WrongPassphrase!', salt);

    const verifier = await createKeyVerifier(rightKey);
    assert.equal(await verifyKeyWithVerifier(rightKey, verifier), true);
    assert.equal(await verifyKeyWithVerifier(wrongKey, verifier), false);

    const r1 = generateRecoveryKey();
    const r2 = generateRecoveryKey();
    assert.match(r1, /^WF-[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);
    assert.notEqual(r1, r2);
    assert.equal(normalizeRecoveryKey(`  ${r1.toLowerCase()}  `), r1);
  });

  it('removes deterministic STATIC_APP_SECRET derivation from lib/journal-service.ts and clears keys in AuthContext.tsx', () => {
    const journalServiceSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'lib/journal-service.ts'),
      'utf8'
    );
    assert.equal(journalServiceSrc.includes('STATIC_APP_SECRET'), false);
    assert.equal(journalServiceSrc.includes('computeDeterministicSalt'), false);
    assert.equal(journalServiceSrc.includes('falling back to plaintext'), false);

    const authContextSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'context/AuthContext.tsx'),
      'utf8'
    );
    assert.equal(authContextSrc.includes('clearEncryptionKey'), true);
  });
});
