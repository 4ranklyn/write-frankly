import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  deleteDoc,
  updateDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  startAfter,
  Unsubscribe,
  QueryDocumentSnapshot,
  DocumentData,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import { JournalEntry, ChatMessage, UserPreferences, AIPersonality, normalizePersonality } from '@/types/journal';
import { sanitizePayload } from './sanitizer';
import {
  base64ToUint8Array,
  bufferToBase64,
  createKeyVerifier,
  decryptText,
  deriveKeyFromPassphrase,
  EncryptedPayload,
  encryptText,
  generateRandomBytes,
  generateRawDataKey,
  generateRecoveryKey,
  importDataKey,
  isWebCryptoSupported,
  normalizeRecoveryKey,
  PBKDF2_ITERATIONS,
  SALT_BYTE_LENGTH,
  unwrapDataKey,
  unwrapDataKeyRaw,
  verifyKeyWithVerifier,
  wrapDataKey,
} from './crypto';
import { migrateUserV1EntriesToV2, reencryptUserEntriesToNewKey } from './legacy-migration';

export type CloudSyncOperation =
  | 'save'
  | 'updateMessages'
  | 'delete'
  | 'savePreferences';

/**
 * Typed error thrown when a cloud Firestore write/delete fails after localStorage
 * has already been updated. Guest mode remains strictly local and never throws this error.
 */
export class CloudSyncError extends Error {
  public readonly operation: CloudSyncOperation;
  public readonly isLocallySaved = true as const;
  public readonly cause?: unknown;

  constructor(operation: CloudSyncOperation, message: string, cause?: unknown) {
    super(message);
    this.name = 'CloudSyncError';
    this.operation = operation;
    this.cause = cause;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface UserEncryptionMetadata {
  version: 2 | 3;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  verifier: EncryptedPayload;
  recoverySalt?: string;
  recoveryPayload?: EncryptedPayload;
  wrappedDek?: EncryptedPayload;
  recoveryWrappedDek?: EncryptedPayload;
  createdAt: number;
  updatedAt: number;
  migratedFromV1At?: number;
  upgradedToV3At?: number;
}

export interface EncryptionMetadataResult {
  metadata: UserEncryptionMetadata | null;
  source: 'remote' | 'cache' | 'none';
}

const ENCRYPTION_METADATA_CACHE_PREFIX = 'frankly_enc_meta_';

function isValidEncryptionMetadata(data: unknown): data is UserEncryptionMetadata {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Partial<UserEncryptionMetadata>;
  if (typeof candidate.salt !== 'string' || !candidate.verifier) return false;
  if (candidate.version === 2) return true;
  if (candidate.version === 3) {
    return Boolean(
      candidate.wrappedDek &&
        typeof candidate.wrappedDek.ciphertext === 'string' &&
        typeof candidate.wrappedDek.iv === 'string'
    );
  }
  return false;
}

function getMetadataCacheKey(userId: string): string {
  return `${ENCRYPTION_METADATA_CACHE_PREFIX}${userId}`;
}

/**
 * Reads cached public encryption metadata (salt, verifier, wrapped DEK) from localStorage for offline unlock.
 * Never contains plaintext passphrases, recovery keys, or raw DEK bytes.
 */
export function getCachedEncryptionMetadata(userId: string): UserEncryptionMetadata | null {
  if (typeof window === 'undefined' || !userId || userId.startsWith('guest_')) {
    return null;
  }
  try {
    const raw = localStorage.getItem(getMetadataCacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isValidEncryptionMetadata(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Mirrors public encryption metadata to user-scoped localStorage so offline reloads can unlock local entries.
 */
export function cacheEncryptionMetadata(userId: string, metadata: UserEncryptionMetadata): void {
  if (typeof window === 'undefined' || !userId || userId.startsWith('guest_')) {
    return;
  }
  try {
    localStorage.setItem(getMetadataCacheKey(userId), JSON.stringify(metadata));
  } catch {
    // Ignore storage quota errors for metadata mirror
  }
}

/**
 * Clears cached encryption metadata for a specific userId.
 */
export function clearCachedEncryptionMetadata(userId: string): void {
  if (typeof window === 'undefined' || !userId || userId.startsWith('guest_')) {
    return;
  }
  try {
    localStorage.removeItem(getMetadataCacheKey(userId));
  } catch {
    // Ignore
  }
}

function assertOnlineForVaultMutation(): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'OFFLINE_REQUIRED: An active internet connection is required to update your vault security settings.'
    );
  }
}

// In-memory CryptoKey cache strictly scoped to a single authenticated userId.
// Never persisted to localStorage, cookies, or Firestore.
let activeKeyEntry: { userId: string; key: CryptoKey } | null = null;

/**
 * Stores a non-extractable CryptoKey in memory scoped to a specific authenticated userId.
 */
export function setEncryptionKey(userId: string, key: CryptoKey): void {
  if (!userId || userId.startsWith('guest_')) {
    throw new Error('Cannot set encryption key for empty or guest user');
  }
  activeKeyEntry = { userId, key };
}

/**
 * Returns true if an unlocked encryption key is currently cached in memory for the given userId.
 */
export function hasEncryptionKey(userId: string): boolean {
  if (!userId || !activeKeyEntry) return false;
  return activeKeyEntry.userId === userId;
}

/**
 * Immediately clears any cached in-memory CryptoKey.
 * Must be called on sign-out and auth state transitions.
 */
export function clearEncryptionKey(): void {
  activeKeyEntry = null;
}

/**
 * Retrieves the active in-memory CryptoKey for userId, failing closed if absent or mismatched.
 */
export function getActiveEncryptionKey(userId: string): CryptoKey {
  if (!userId || !activeKeyEntry || activeKeyEntry.userId !== userId) {
    throw new Error(
      'ENCRYPTION_KEY_LOCKED: No unlocked zero-knowledge encryption key is available for this user.'
    );
  }
  return activeKeyEntry.key;
}

/**
 * Fetches a user's zero-knowledge encryption metadata (salt, KDF params, verifier, wrapped DEK)
 * from Firestore, falling back to user-scoped localStorage cache when Firestore is unreachable.
 */
export async function getUserEncryptionMetadataWithSource(
  userId: string
): Promise<EncryptionMetadataResult> {
  if (!userId || userId.startsWith('guest_')) {
    return { metadata: null, source: 'none' };
  }

  try {
    const ref = doc(db, 'users', userId, 'settings', 'encryption');
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      clearCachedEncryptionMetadata(userId);
      return { metadata: null, source: 'none' };
    }
    const data = snap.data();
    if (!isValidEncryptionMetadata(data)) {
      return { metadata: null, source: 'none' };
    }
    cacheEncryptionMetadata(userId, data);
    return { metadata: data, source: 'remote' };
  } catch (err) {
    const cached = getCachedEncryptionMetadata(userId);
    if (cached) {
      return { metadata: cached, source: 'cache' };
    }
    throw err;
  }
}

/**
 * Fetches a user's zero-knowledge encryption metadata (salt, KDF params, verifier) from Firestore
 * or local offline cache if Firestore is unreachable.
 */
export async function getUserEncryptionMetadata(
  userId: string
): Promise<UserEncryptionMetadata | null> {
  const result = await getUserEncryptionMetadataWithSource(userId);
  return result.metadata;
}

/**
 * First-time passphrase setup for an authenticated user (version 3 envelope encryption).
 * Generates a random 256-bit DEK, derives passphrase and recovery KEKs concurrently via Promise.all
 * (600,000 PBKDF2-SHA256 iterations each), wraps the DEK twice, stores only public KDF metadata
 * and ciphertext in Firestore + local offline cache, and migrates any legacy v1-aes-gcm entries.
 */
export async function setupUserPassphrase(
  userId: string,
  passphrase: string
): Promise<{ recoveryKey: string; migratedCount: number }> {
  if (!userId || userId.startsWith('guest_')) {
    throw new Error('Authenticated user is required to set up encryption');
  }
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not available in this browser');
  }
  if (!passphrase || passphrase.length < 8) {
    throw new Error('Passphrase must be at least 8 characters long');
  }
  assertOnlineForVaultMutation();

  // Generate all random inputs synchronously upfront so both 600k PBKDF2 derivations run concurrently
  const salt = generateRandomBytes(SALT_BYTE_LENGTH);
  const recoveryKey = generateRecoveryKey();
  const recoverySalt = generateRandomBytes(SALT_BYTE_LENGTH);
  const rawDekBytes = generateRawDataKey();

  let dek: CryptoKey;
  let verifier: EncryptedPayload;
  let wrappedDek: EncryptedPayload;
  let recoveryWrappedDek: EncryptedPayload;

  try {
    const [passphraseKek, recoveryKek] = await Promise.all([
      deriveKeyFromPassphrase(passphrase, salt, PBKDF2_ITERATIONS),
      deriveKeyFromPassphrase(normalizeRecoveryKey(recoveryKey), recoverySalt, PBKDF2_ITERATIONS),
    ]);

    dek = await importDataKey(rawDekBytes);

    [verifier, wrappedDek, recoveryWrappedDek] = await Promise.all([
      createKeyVerifier(dek),
      wrapDataKey(rawDekBytes, passphraseKek),
      wrapDataKey(rawDekBytes, recoveryKek),
    ]);
  } finally {
    rawDekBytes.fill(0);
  }

  const now = Date.now();
  const metadata: UserEncryptionMetadata = {
    version: 3,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bufferToBase64(salt),
    verifier,
    wrappedDek,
    recoverySalt: bufferToBase64(recoverySalt),
    recoveryWrappedDek,
    createdAt: now,
    updatedAt: now,
  };

  const ref = doc(db, 'users', userId, 'settings', 'encryption');
  await setDoc(ref, sanitizePayload(metadata), { merge: true });
  cacheEncryptionMetadata(userId, metadata);

  setEncryptionKey(userId, dek);

  let migratedCount = 0;
  try {
    const migration = await migrateUserV1EntriesToV2(userId, dek);
    migratedCount = migration.migratedCount;
    const migratedAt = Date.now();
    await setDoc(
      ref,
      { migratedFromV1At: migratedAt, updatedAt: migratedAt },
      { merge: true }
    );
    cacheEncryptionMetadata(userId, {
      ...metadata,
      migratedFromV1At: migratedAt,
      updatedAt: migratedAt,
    });
  } catch (err) {
    console.warn('Legacy v1 migration notice:', err);
  }

  return { recoveryKey, migratedCount };
}

/**
 * Unlocks an authenticated user's journal session (supports both v2 and v3 vaults, online or offline
 * via cached metadata) by deriving the key from their passphrase and verifying against the verifier.
 */
export async function unlockUserPassphrase(
  userId: string,
  passphrase: string
): Promise<{ migratedCount: number; offline?: boolean; version?: 2 | 3 }> {
  if (!userId || userId.startsWith('guest_')) {
    throw new Error('Authenticated user is required to unlock encryption');
  }
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not available in this browser');
  }
  if (!passphrase) {
    throw new Error('Passphrase is required');
  }

  const { metadata, source } = await getUserEncryptionMetadataWithSource(userId);
  if (!metadata) {
    throw new Error('ENCRYPTION_NOT_CONFIGURED: No encryption metadata found for this account.');
  }

  const salt = base64ToUint8Array(metadata.salt);
  const iterations = metadata.iterations || PBKDF2_ITERATIONS;
  const derivedKey = await deriveKeyFromPassphrase(passphrase, salt, iterations);

  let activeKey: CryptoKey;
  if (metadata.version === 3 && metadata.wrappedDek) {
    try {
      activeKey = await unwrapDataKey(metadata.wrappedDek, derivedKey);
    } catch {
      throw new Error('INVALID_PASSPHRASE: Incorrect passphrase. Please try again.');
    }
  } else {
    activeKey = derivedKey;
  }

  const valid = await verifyKeyWithVerifier(activeKey, metadata.verifier);
  if (!valid) {
    throw new Error('INVALID_PASSPHRASE: Incorrect passphrase. Please try again.');
  }

  setEncryptionKey(userId, activeKey);

  let migratedCount = 0;
  if (source === 'remote' && !metadata.migratedFromV1At) {
    try {
      const migration = await migrateUserV1EntriesToV2(userId, activeKey);
      migratedCount = migration.migratedCount;
      const migratedAt = Date.now();
      const ref = doc(db, 'users', userId, 'settings', 'encryption');
      await setDoc(
        ref,
        { migratedFromV1At: migratedAt, updatedAt: migratedAt },
        { merge: true }
      );
      cacheEncryptionMetadata(userId, {
        ...metadata,
        migratedFromV1At: migratedAt,
        updatedAt: migratedAt,
      });
    } catch (err) {
      console.warn('Legacy v1 migration notice:', err);
    }
  }

  return { migratedCount, offline: source === 'cache', version: metadata.version };
}

/**
 * Recovers and unlocks an authenticated user's session using their one-time recovery key.
 * Supports both v3 (recoveryWrappedDek) and legacy v2 (recoveryPayload) vaults.
 */
export async function recoverWithRecoveryKey(
  userId: string,
  recoveryKeyInput: string
): Promise<{ migratedCount: number; version?: 2 | 3 }> {
  if (!userId || userId.startsWith('guest_')) {
    throw new Error('Authenticated user is required for recovery');
  }
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not available in this browser');
  }

  const { metadata, source } = await getUserEncryptionMetadataWithSource(userId);
  const hasV3Recovery = Boolean(metadata?.version === 3 && metadata.recoverySalt && metadata.recoveryWrappedDek);
  const hasV2Recovery = Boolean(metadata?.version === 2 && metadata.recoverySalt && metadata.recoveryPayload);

  if (!metadata || (!hasV3Recovery && !hasV2Recovery)) {
    throw new Error('RECOVERY_UNAVAILABLE: Recovery key metadata is not configured for this account.');
  }

  const normalized = normalizeRecoveryKey(recoveryKeyInput);
  if (!normalized) {
    throw new Error('Recovery key is required');
  }

  const recoverySalt = base64ToUint8Array(metadata.recoverySalt!);
  const iterations = metadata.iterations || PBKDF2_ITERATIONS;
  const recoveryWrappingKey = await deriveKeyFromPassphrase(normalized, recoverySalt, iterations);

  let activeKey: CryptoKey;
  if (metadata.version === 3 && metadata.recoveryWrappedDek) {
    try {
      activeKey = await unwrapDataKey(metadata.recoveryWrappedDek, recoveryWrappingKey);
    } catch {
      throw new Error('INVALID_RECOVERY_KEY: Invalid recovery key. Please check and try again.');
    }
  } else {
    let recoveredPassphrase: string;
    try {
      recoveredPassphrase = await decryptText(
        metadata.recoveryPayload!.ciphertext,
        metadata.recoveryPayload!.iv,
        recoveryWrappingKey
      );
    } catch {
      throw new Error('INVALID_RECOVERY_KEY: Invalid recovery key. Please check and try again.');
    }
    const salt = base64ToUint8Array(metadata.salt);
    activeKey = await deriveKeyFromPassphrase(recoveredPassphrase, salt, iterations);
  }

  const valid = await verifyKeyWithVerifier(activeKey, metadata.verifier);
  if (!valid) {
    throw new Error('INVALID_RECOVERY_KEY: Recovery key verification failed.');
  }

  setEncryptionKey(userId, activeKey);

  let migratedCount = 0;
  if (source === 'remote' && !metadata.migratedFromV1At) {
    try {
      const migration = await migrateUserV1EntriesToV2(userId, activeKey);
      migratedCount = migration.migratedCount;
      const migratedAt = Date.now();
      const ref = doc(db, 'users', userId, 'settings', 'encryption');
      await setDoc(
        ref,
        { migratedFromV1At: migratedAt, updatedAt: migratedAt },
        { merge: true }
      );
      cacheEncryptionMetadata(userId, {
        ...metadata,
        migratedFromV1At: migratedAt,
        updatedAt: migratedAt,
      });
    } catch (err) {
      console.warn('Legacy v1 migration notice:', err);
    }
  }

  return { migratedCount, version: metadata.version };
}

/**
 * Fetches live Firestore encryption metadata (requiring online connectivity) for vault security updates.
 */
async function fetchRemoteEncryptionMetadataForMutation(
  userId: string
): Promise<UserEncryptionMetadata> {
  assertOnlineForVaultMutation();
  const ref = doc(db, 'users', userId, 'settings', 'encryption');
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    throw new Error('ENCRYPTION_NOT_CONFIGURED: No encryption metadata found for this account.');
  }
  const data = snap.data();
  if (!isValidEncryptionMetadata(data)) {
    throw new Error('ENCRYPTION_NOT_CONFIGURED: Invalid encryption metadata for this account.');
  }
  return data;
}

/**
 * Resets a user's passphrase after verifying their recovery key and rotates the recovery key.
 * - On v3 vaults: re-wraps the existing random DEK in one atomic metadata write (0 entry rewrites).
 * - On v2 vaults: transparently upgrades the vault to v3 by re-encrypting entries under a new random DEK.
 */
export async function resetPassphraseWithRecoveryKey(
  userId: string,
  recoveryKeyInput: string,
  newPassphrase: string
): Promise<{ recoveryKey: string; upgradedFromV2: boolean }> {
  if (!userId || userId.startsWith('guest_')) {
    throw new Error('Authenticated user is required to reset passphrase');
  }
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not available in this browser');
  }
  if (!newPassphrase || newPassphrase.length < 8) {
    throw new Error('Passphrase must be at least 8 characters long');
  }

  const normalized = normalizeRecoveryKey(recoveryKeyInput);
  if (!normalized) {
    throw new Error('Recovery key is required');
  }

  const metadata = await fetchRemoteEncryptionMetadataForMutation(userId);
  const iterations = metadata.iterations || PBKDF2_ITERATIONS;
  const ref = doc(db, 'users', userId, 'settings', 'encryption');

  if (metadata.version === 3 && metadata.recoverySalt && metadata.recoveryWrappedDek) {
    const oldRecoverySalt = base64ToUint8Array(metadata.recoverySalt);
    const oldRecoveryKek = await deriveKeyFromPassphrase(normalized, oldRecoverySalt, iterations);

    let rawDekBytes: Uint8Array;
    try {
      rawDekBytes = await unwrapDataKeyRaw(metadata.recoveryWrappedDek, oldRecoveryKek);
    } catch {
      throw new Error('INVALID_RECOVERY_KEY: Invalid recovery key. Please check and try again.');
    }

    const newSalt = generateRandomBytes(SALT_BYTE_LENGTH);
    const newRecoveryKey = generateRecoveryKey();
    const newRecoverySalt = generateRandomBytes(SALT_BYTE_LENGTH);

    let dek: CryptoKey;
    let wrappedDek: EncryptedPayload;
    let recoveryWrappedDek: EncryptedPayload;

    try {
      dek = await importDataKey(rawDekBytes);
      const valid = await verifyKeyWithVerifier(dek, metadata.verifier);
      if (!valid) {
        throw new Error('INVALID_RECOVERY_KEY: Recovery key verification failed.');
      }

      const [newPassphraseKek, newRecoveryKek] = await Promise.all([
        deriveKeyFromPassphrase(newPassphrase, newSalt, PBKDF2_ITERATIONS),
        deriveKeyFromPassphrase(
          normalizeRecoveryKey(newRecoveryKey),
          newRecoverySalt,
          PBKDF2_ITERATIONS
        ),
      ]);

      [wrappedDek, recoveryWrappedDek] = await Promise.all([
        wrapDataKey(rawDekBytes, newPassphraseKek),
        wrapDataKey(rawDekBytes, newRecoveryKek),
      ]);
    } finally {
      rawDekBytes.fill(0);
    }

    const now = Date.now();
    const nextMetadata: UserEncryptionMetadata = {
      ...metadata,
      version: 3,
      kdf: 'PBKDF2-SHA256',
      iterations: PBKDF2_ITERATIONS,
      salt: bufferToBase64(newSalt),
      wrappedDek,
      recoverySalt: bufferToBase64(newRecoverySalt),
      recoveryWrappedDek,
      updatedAt: now,
    };

    await setDoc(ref, sanitizePayload(nextMetadata), { merge: true });
    cacheEncryptionMetadata(userId, nextMetadata);
    setEncryptionKey(userId, dek);

    return { recoveryKey: newRecoveryKey, upgradedFromV2: false };
  }

  // Transparent v2 -> v3 upgrade during recovery reset
  if (metadata.version === 2 && metadata.recoverySalt && metadata.recoveryPayload) {
    const oldRecoverySalt = base64ToUint8Array(metadata.recoverySalt);
    const oldRecoveryKek = await deriveKeyFromPassphrase(normalized, oldRecoverySalt, iterations);
    let oldPassphrase: string;
    try {
      oldPassphrase = await decryptText(
        metadata.recoveryPayload.ciphertext,
        metadata.recoveryPayload.iv,
        oldRecoveryKek
      );
    } catch {
      throw new Error('INVALID_RECOVERY_KEY: Invalid recovery key. Please check and try again.');
    }

    const oldSalt = base64ToUint8Array(metadata.salt);
    const oldV2Key = await deriveKeyFromPassphrase(oldPassphrase, oldSalt, iterations);
    const valid = await verifyKeyWithVerifier(oldV2Key, metadata.verifier);
    if (!valid) {
      throw new Error('INVALID_RECOVERY_KEY: Recovery key verification failed.');
    }

    const upgraded = await upgradeV2VaultToV3(userId, oldV2Key, newPassphrase, metadata);
    return { recoveryKey: upgraded.recoveryKey, upgradedFromV2: true };
  }

  throw new Error('RECOVERY_UNAVAILABLE: Recovery key metadata is not configured for this account.');
}

/**
 * Changes the passphrase for an authenticated user after verifying their current passphrase.
 * - On v3 vaults: re-wraps the existing random DEK under the new passphrase in one atomic metadata write.
 * - On v2 vaults: transparently upgrades the vault to v3 and returns a freshly rotated recovery key.
 */
export async function changeUserPassphrase(
  userId: string,
  currentPassphrase: string,
  newPassphrase: string
): Promise<{ upgradedFromV2: boolean; recoveryKey?: string }> {
  if (!userId || userId.startsWith('guest_')) {
    throw new Error('Authenticated user is required to change passphrase');
  }
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not available in this browser');
  }
  if (!currentPassphrase) {
    throw new Error('Current passphrase is required');
  }
  if (!newPassphrase || newPassphrase.length < 8) {
    throw new Error('New passphrase must be at least 8 characters long');
  }

  const metadata = await fetchRemoteEncryptionMetadataForMutation(userId);
  const oldSalt = base64ToUint8Array(metadata.salt);
  const iterations = metadata.iterations || PBKDF2_ITERATIONS;
  const currentKey = await deriveKeyFromPassphrase(currentPassphrase, oldSalt, iterations);
  const ref = doc(db, 'users', userId, 'settings', 'encryption');

  if (metadata.version === 3 && metadata.wrappedDek) {
    let rawDekBytes: Uint8Array;
    try {
      rawDekBytes = await unwrapDataKeyRaw(metadata.wrappedDek, currentKey);
    } catch {
      throw new Error('INVALID_PASSPHRASE: Current passphrase is incorrect.');
    }

    const newSalt = generateRandomBytes(SALT_BYTE_LENGTH);
    let dek: CryptoKey;
    let newWrappedDek: EncryptedPayload;

    try {
      dek = await importDataKey(rawDekBytes);
      const valid = await verifyKeyWithVerifier(dek, metadata.verifier);
      if (!valid) {
        throw new Error('INVALID_PASSPHRASE: Current passphrase is incorrect.');
      }

      const newPassphraseKek = await deriveKeyFromPassphrase(
        newPassphrase,
        newSalt,
        PBKDF2_ITERATIONS
      );
      newWrappedDek = await wrapDataKey(rawDekBytes, newPassphraseKek);
    } finally {
      rawDekBytes.fill(0);
    }

    const now = Date.now();
    const nextMetadata: UserEncryptionMetadata = {
      ...metadata,
      version: 3,
      kdf: 'PBKDF2-SHA256',
      iterations: PBKDF2_ITERATIONS,
      salt: bufferToBase64(newSalt),
      wrappedDek: newWrappedDek,
      updatedAt: now,
    };

    await setDoc(ref, sanitizePayload(nextMetadata), { merge: true });
    cacheEncryptionMetadata(userId, nextMetadata);
    setEncryptionKey(userId, dek);

    return { upgradedFromV2: false };
  }

  // Legacy v2 vault: verify current passphrase and transparently upgrade to v3
  const valid = await verifyKeyWithVerifier(currentKey, metadata.verifier);
  if (!valid) {
    throw new Error('INVALID_PASSPHRASE: Current passphrase is incorrect.');
  }

  const upgraded = await upgradeV2VaultToV3(userId, currentKey, newPassphrase, metadata);
  return { upgradedFromV2: true, recoveryKey: upgraded.recoveryKey };
}

/**
 * Rotates the recovery key for an authenticated user after verifying their current passphrase.
 * - On v3 vaults: re-wraps the existing random DEK under a fresh recovery key in one atomic metadata write.
 * - On v2 vaults: transparently upgrades the vault to v3 under the current passphrase + new recovery key.
 */
export async function rotateUserRecoveryKey(
  userId: string,
  currentPassphrase: string
): Promise<{ recoveryKey: string; upgradedFromV2: boolean }> {
  if (!userId || userId.startsWith('guest_')) {
    throw new Error('Authenticated user is required to rotate recovery key');
  }
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not available in this browser');
  }
  if (!currentPassphrase) {
    throw new Error('Current passphrase is required');
  }

  const metadata = await fetchRemoteEncryptionMetadataForMutation(userId);
  const oldSalt = base64ToUint8Array(metadata.salt);
  const iterations = metadata.iterations || PBKDF2_ITERATIONS;
  const currentKey = await deriveKeyFromPassphrase(currentPassphrase, oldSalt, iterations);
  const ref = doc(db, 'users', userId, 'settings', 'encryption');

  if (metadata.version === 3 && metadata.wrappedDek) {
    let rawDekBytes: Uint8Array;
    try {
      rawDekBytes = await unwrapDataKeyRaw(metadata.wrappedDek, currentKey);
    } catch {
      throw new Error('INVALID_PASSPHRASE: Current passphrase is incorrect.');
    }

    const newRecoveryKey = generateRecoveryKey();
    const newRecoverySalt = generateRandomBytes(SALT_BYTE_LENGTH);
    let dek: CryptoKey;
    let newRecoveryWrappedDek: EncryptedPayload;

    try {
      dek = await importDataKey(rawDekBytes);
      const valid = await verifyKeyWithVerifier(dek, metadata.verifier);
      if (!valid) {
        throw new Error('INVALID_PASSPHRASE: Current passphrase is incorrect.');
      }

      const newRecoveryKek = await deriveKeyFromPassphrase(
        normalizeRecoveryKey(newRecoveryKey),
        newRecoverySalt,
        PBKDF2_ITERATIONS
      );
      newRecoveryWrappedDek = await wrapDataKey(rawDekBytes, newRecoveryKek);
    } finally {
      rawDekBytes.fill(0);
    }

    const now = Date.now();
    const nextMetadata: UserEncryptionMetadata = {
      ...metadata,
      version: 3,
      recoverySalt: bufferToBase64(newRecoverySalt),
      recoveryWrappedDek: newRecoveryWrappedDek,
      updatedAt: now,
    };

    await setDoc(ref, sanitizePayload(nextMetadata), { merge: true });
    cacheEncryptionMetadata(userId, nextMetadata);
    setEncryptionKey(userId, dek);

    return { recoveryKey: newRecoveryKey, upgradedFromV2: false };
  }

  // Legacy v2 vault: verify current passphrase and transparently upgrade to v3
  const valid = await verifyKeyWithVerifier(currentKey, metadata.verifier);
  if (!valid) {
    throw new Error('INVALID_PASSPHRASE: Current passphrase is incorrect.');
  }

  const upgraded = await upgradeV2VaultToV3(userId, currentKey, currentPassphrase, metadata);
  return { recoveryKey: upgraded.recoveryKey, upgradedFromV2: true };
}

/**
 * Transparently upgrades a version 2 vault to version 3 envelope encryption:
 * generates a random 256-bit DEK, re-encrypts all Firestore entries in batched parallel writes,
 * clears stale v2-key local mirror entries, and atomically writes v3 metadata.
 */
async function upgradeV2VaultToV3(
  userId: string,
  oldV2Key: CryptoKey,
  nextPassphrase: string,
  previousMetadata: UserEncryptionMetadata
): Promise<{ recoveryKey: string }> {
  const newSalt = generateRandomBytes(SALT_BYTE_LENGTH);
  const newRecoveryKey = generateRecoveryKey();
  const newRecoverySalt = generateRandomBytes(SALT_BYTE_LENGTH);
  const rawDekBytes = generateRawDataKey();

  let newDek: CryptoKey;
  let verifier: EncryptedPayload;
  let wrappedDek: EncryptedPayload;
  let recoveryWrappedDek: EncryptedPayload;

  try {
    const [passphraseKek, recoveryKek] = await Promise.all([
      deriveKeyFromPassphrase(nextPassphrase, newSalt, PBKDF2_ITERATIONS),
      deriveKeyFromPassphrase(
        normalizeRecoveryKey(newRecoveryKey),
        newRecoverySalt,
        PBKDF2_ITERATIONS
      ),
    ]);

    newDek = await importDataKey(rawDekBytes);
    [verifier, wrappedDek, recoveryWrappedDek] = await Promise.all([
      createKeyVerifier(newDek),
      wrapDataKey(rawDekBytes, passphraseKek),
      wrapDataKey(rawDekBytes, recoveryKek),
    ]);
  } finally {
    rawDekBytes.fill(0);
  }

  await reencryptUserEntriesToNewKey(userId, oldV2Key, newDek);

  const now = Date.now();
  const nextMetadata: UserEncryptionMetadata = {
    version: 3,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bufferToBase64(newSalt),
    verifier,
    wrappedDek,
    recoverySalt: bufferToBase64(newRecoverySalt),
    recoveryWrappedDek,
    createdAt: previousMetadata.createdAt || now,
    updatedAt: now,
    migratedFromV1At: previousMetadata.migratedFromV1At ?? now,
    upgradedToV3At: now,
  };

  const ref = doc(db, 'users', userId, 'settings', 'encryption');
  await setDoc(ref, sanitizePayload(nextMetadata));
  clearAuthenticatedLocalMirror(userId);
  cacheEncryptionMetadata(userId, nextMetadata);
  setEncryptionKey(userId, newDek);

  return { recoveryKey: newRecoveryKey };
}

/**
 * Encrypts a string using the active userId-scoped AES-256-GCM key.
 * Fails closed: throws an error if no key is unlocked or if Web Crypto fails.
 */
export async function encryptString(text: string, userId: string): Promise<string> {
  if (!text) return text;
  const key = getActiveEncryptionKey(userId);
  const enc = await encryptText(text, key);
  return `ENC:${JSON.stringify(enc)}`;
}

/**
 * Encrypts a tags array into a single authenticated `ENC:` ciphertext string.
 * Fails closed on missing key or encryption error.
 */
export async function encryptTags(tags: string[], userId: string): Promise<string> {
  const safeTags = Array.isArray(tags) ? tags : [];
  return encryptString(JSON.stringify(safeTags), userId);
}

/**
 * Decrypts an `ENC:` ciphertext string using the active userId-scoped AES-256-GCM key.
 */
export async function decryptString(text: string, userId: string): Promise<string> {
  if (!text || !text.startsWith('ENC:')) return text;
  try {
    const payload = JSON.parse(text.slice(4)) as EncryptedPayload;
    const key = getActiveEncryptionKey(userId);
    return await decryptText(payload.ciphertext, payload.iv, key);
  } catch (err) {
    console.warn('Decryption failed', err);
    return '[[Decryption Failed]]';
  }
}

/**
 * Decrypts encrypted tags (`ENC:` JSON array string) or legacy tag arrays.
 */
export async function decryptTags(rawTags: unknown, userId: string): Promise<string[]> {
  if (typeof rawTags === 'string' && rawTags.startsWith('ENC:')) {
    const decrypted = await decryptString(rawTags, userId);
    if (decrypted === '[[Decryption Failed]]') {
      return [];
    }
    try {
      const parsed = JSON.parse(decrypted);
      if (Array.isArray(parsed)) {
        return parsed.filter((t): t is string => typeof t === 'string');
      }
    } catch {
      return [];
    }
    return [];
  }

  if (Array.isArray(rawTags)) {
    const results = await Promise.all(
      rawTags.map(async (item) => {
        if (typeof item !== 'string') return null;
        if (item.startsWith('ENC:')) {
          const dec = await decryptString(item, userId);
          return dec === '[[Decryption Failed]]' ? null : dec;
        }
        return item;
      })
    );
    return results.filter((t): t is string => t !== null);
  }

  return [];
}

/**
 * Decrypts a raw Firestore (or local mirror) entry document into a plaintext JournalEntry.
 * All encrypted fields (messages, title, initialThought, location, summary, mood, tags)
 * are decrypted concurrently to minimize per-document latency.
 */
export async function decryptEntryDocument(
  docId: string,
  data: Record<string, unknown>,
  userId: string
): Promise<JournalEntry> {
  const rawMessages = Array.isArray(data.messages) ? data.messages : [];

  const [
    decryptedMessages,
    rawTitle,
    decryptedInitialThought,
    decryptedLocation,
    decryptedSummary,
    rawMood,
    decryptedTags,
  ] = await Promise.all([
    Promise.all(
      rawMessages.map(async (msg: ChatMessage) => ({
        ...msg,
        content: await decryptString(msg.content, userId),
      }))
    ),
    typeof data.title === 'string' && data.title
      ? decryptString(data.title, userId)
      : Promise.resolve(''),
    typeof data.initialThought === 'string' && data.initialThought
      ? decryptString(data.initialThought, userId)
      : Promise.resolve(''),
    typeof data.location === 'string' && data.location
      ? decryptString(data.location, userId)
      : Promise.resolve(undefined),
    typeof data.summary === 'string' && data.summary
      ? decryptString(data.summary, userId)
      : Promise.resolve(''),
    typeof data.mood === 'string' && data.mood
      ? decryptString(data.mood, userId)
      : Promise.resolve(''),
    decryptTags(data.tags, userId),
  ]);

  const cleanTitle = rawTitle === 'Untitled Reflection' || !rawTitle ? '' : rawTitle;
  const decryptedMood: JournalEntry['mood'] =
    rawMood && rawMood !== '[[Decryption Failed]]'
      ? (rawMood as JournalEntry['mood'])
      : 'thoughtful';

  return {
    id: docId,
    userId: (typeof data.userId === 'string' && data.userId) || userId,
    title: cleanTitle,
    initialThought: decryptedInitialThought,
    summary: decryptedSummary,
    mood: decryptedMood,
    tags: decryptedTags,
    messages: decryptedMessages,
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : Date.now(),
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
    isFinalized: Boolean(data.isFinalized),
    location: decryptedLocation,
  };
}

export const GUEST_ID_STORAGE_KEY = 'reflect_guest_id';
export const MAX_LOCAL_MIRROR_ENTRIES = 30;

interface LocalMirrorIndexRecord {
  id: string;
  updatedAt: number;
}

function getLocalEntries(userId: string): Record<string, unknown>[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`reflect_entries_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalEntries(userId: string, entries: Record<string, unknown>[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(`reflect_entries_${userId}`, JSON.stringify(entries));
  } catch {
    // ignore
  }
}

function getAuthenticatedMirrorIndexKey(userId: string): string {
  return `reflect_entries_index_${userId}`;
}

function getAuthenticatedMirrorEntryKey(userId: string, entryId: string): string {
  return `reflect_entry_${userId}_${entryId}`;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: string; code?: number; message?: string };
  return (
    candidate.name === 'QuotaExceededError' ||
    candidate.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    candidate.code === 22 ||
    candidate.code === 1014 ||
    (typeof candidate.message === 'string' && /quota/i.test(candidate.message))
  );
}

function writeAuthenticatedMirrorIndex(userId: string, index: LocalMirrorIndexRecord[]): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(getAuthenticatedMirrorIndexKey(userId), JSON.stringify(index));
}

function readRawAuthenticatedMirrorIndex(userId: string): LocalMirrorIndexRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getAuthenticatedMirrorIndexKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is LocalMirrorIndexRecord =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof (item as LocalMirrorIndexRecord).id === 'string' &&
              (item as LocalMirrorIndexRecord).id.length > 0
          )
      )
      .map((item) => ({
        id: item.id,
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : 0,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

/**
 * Lazily migrates any legacy monolithic `reflect_entries_${userId}` array into bounded per-entry keys
 * + `reflect_entries_index_${userId}`, then removes the legacy key so existing offline data is preserved.
 */
function migrateLegacyAuthenticatedMirrorIfPresent(userId: string): LocalMirrorIndexRecord[] {
  const existingIndex = readRawAuthenticatedMirrorIndex(userId);
  if (typeof window === 'undefined') return existingIndex;

  const legacyKey = `reflect_entries_${userId}`;
  const rawLegacy = localStorage.getItem(legacyKey);
  if (!rawLegacy) {
    return existingIndex;
  }

  let legacyEntries: Record<string, unknown>[] = [];
  try {
    const parsed = JSON.parse(rawLegacy);
    if (Array.isArray(parsed)) {
      legacyEntries = parsed.filter(
        (item): item is Record<string, unknown> =>
          Boolean(item && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'string')
      );
    }
  } catch {
    // Corrupted legacy payload: remove and continue with existing index
    try {
      localStorage.removeItem(legacyKey);
    } catch {
      // ignore
    }
    return existingIndex;
  }

  const mergedById = new Map<string, { updatedAt: number; payload?: Record<string, unknown> }>();
  for (const rec of existingIndex) {
    mergedById.set(rec.id, { updatedAt: rec.updatedAt });
  }
  for (const item of legacyEntries) {
    const id = item.id as string;
    const updatedAt = typeof item.updatedAt === 'number' ? item.updatedAt : 0;
    const prev = mergedById.get(id);
    if (!prev || updatedAt >= prev.updatedAt) {
      mergedById.set(id, { updatedAt, payload: item });
    }
  }

  const sorted = Array.from(mergedById.entries())
    .map(([id, info]) => ({ id, updatedAt: info.updatedAt, payload: info.payload }))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const kept = sorted.slice(0, MAX_LOCAL_MIRROR_ENTRIES);
  const evicted = sorted.slice(MAX_LOCAL_MIRROR_ENTRIES);

  // Remove legacy monolithic key first to reclaim quota before writing per-entry keys
  try {
    localStorage.removeItem(legacyKey);
  } catch {
    // ignore
  }

  for (const ev of evicted) {
    try {
      localStorage.removeItem(getAuthenticatedMirrorEntryKey(userId, ev.id));
    } catch {
      // ignore
    }
  }

  const finalIndex: LocalMirrorIndexRecord[] = [];
  for (const item of kept) {
    if (item.payload) {
      try {
        localStorage.setItem(
          getAuthenticatedMirrorEntryKey(userId, item.id),
          JSON.stringify(item.payload)
        );
        finalIndex.push({ id: item.id, updatedAt: item.updatedAt });
      } catch {
        // Stop adding older entries if storage quota is tight
      }
    } else {
      finalIndex.push({ id: item.id, updatedAt: item.updatedAt });
    }
  }

  try {
    writeAuthenticatedMirrorIndex(userId, finalIndex);
  } catch {
    // ignore
  }

  return finalIndex;
}

function readAuthenticatedLocalEntry(
  userId: string,
  entryId: string
): Record<string, unknown> | null {
  if (typeof window === 'undefined') return null;
  migrateLegacyAuthenticatedMirrorIfPresent(userId);
  try {
    const raw = localStorage.getItem(getAuthenticatedMirrorEntryKey(userId, entryId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function upsertAuthenticatedLocalEntry(
  userId: string,
  entryId: string,
  payload: Record<string, unknown>,
  updatedAt: number
): void {
  if (typeof window === 'undefined') return;

  const index = migrateLegacyAuthenticatedMirrorIfPresent(userId).filter(
    (rec) => rec.id !== entryId
  );
  index.unshift({ id: entryId, updatedAt });
  index.sort((a, b) => b.updatedAt - a.updatedAt);

  // Enforce bounded LRU window (MAX_LOCAL_MIRROR_ENTRIES = 30)
  while (index.length > MAX_LOCAL_MIRROR_ENTRIES) {
    const oldest = index.pop();
    if (oldest) {
      try {
        localStorage.removeItem(getAuthenticatedMirrorEntryKey(userId, oldest.id));
      } catch {
        // ignore
      }
    }
  }

  const entryKey = getAuthenticatedMirrorEntryKey(userId, entryId);
  const serializedEntry = JSON.stringify(payload);

  // Write entry + index with bounded LRU eviction retry on QuotaExceededError
  const maxEvictionAttempts = index.length + 1;
  for (let attempt = 0; attempt < maxEvictionAttempts; attempt++) {
    try {
      localStorage.setItem(entryKey, serializedEntry);
      writeAuthenticatedMirrorIndex(userId, index);
      return;
    } catch (err) {
      if (!isQuotaExceededError(err)) {
        return;
      }
      // Evict the oldest cached entry (other than the entry currently being written)
      const victimIdx = index.length - 1;
      if (victimIdx <= 0 || index[victimIdx].id === entryId) {
        return;
      }
      const victim = index.pop();
      if (victim) {
        try {
          localStorage.removeItem(getAuthenticatedMirrorEntryKey(userId, victim.id));
        } catch {
          // ignore
        }
      }
    }
  }
}

function deleteAuthenticatedLocalEntry(userId: string, entryId: string): void {
  if (typeof window === 'undefined') return;
  const index = migrateLegacyAuthenticatedMirrorIfPresent(userId).filter(
    (rec) => rec.id !== entryId
  );
  try {
    localStorage.removeItem(getAuthenticatedMirrorEntryKey(userId, entryId));
  } catch {
    // ignore
  }
  try {
    writeAuthenticatedMirrorIndex(userId, index);
  } catch {
    // ignore
  }
}

function clearAuthenticatedLocalMirror(userId: string): void {
  if (typeof window === 'undefined') return;
  const index = readRawAuthenticatedMirrorIndex(userId);
  for (const rec of index) {
    try {
      localStorage.removeItem(getAuthenticatedMirrorEntryKey(userId, rec.id));
    } catch {
      // ignore
    }
  }
  try {
    localStorage.removeItem(getAuthenticatedMirrorIndexKey(userId));
    localStorage.removeItem(`reflect_entries_${userId}`);
  } catch {
    // ignore
  }
}

function getBoundedAuthenticatedLocalEntries(
  userId: string,
  maxEntries: number
): Record<string, unknown>[] {
  if (typeof window === 'undefined') return [];
  const index = migrateLegacyAuthenticatedMirrorIfPresent(userId);
  const bounded = index.slice(0, Math.max(1, maxEntries));
  const results: Record<string, unknown>[] = [];
  for (const rec of bounded) {
    try {
      const raw = localStorage.getItem(getAuthenticatedMirrorEntryKey(userId, rec.id));
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        results.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Skip malformed cached entry
    }
  }
  return results;
}

/**
 * Returns true if a guest draft contains meaningful user content (non-empty title,
 * initial thought, or at least one non-empty message). Empty placeholder drafts are skipped.
 */
export function isGuestDraftNonEmpty(entry: JournalEntry | null | undefined): boolean {
  if (!entry) return false;
  const trimmedTitle = typeof entry.title === 'string' ? entry.title.trim() : '';
  const hasTitle = Boolean(trimmedTitle && trimmedTitle !== 'Untitled Reflection');
  const hasInitialThought = Boolean(
    typeof entry.initialThought === 'string' && entry.initialThought.trim().length > 0
  );
  const hasMessages =
    Array.isArray(entry.messages) &&
    entry.messages.some(
      (msg) => msg && typeof msg.content === 'string' && msg.content.trim().length > 0
    );
  return hasTitle || hasInitialThought || hasMessages;
}

/**
 * Loads the most recently updated guest draft from localStorage for a given guestId.
 */
export function loadGuestDraft(guestId: string | null | undefined): JournalEntry | null {
  if (!guestId || !guestId.startsWith('guest_')) return null;
  const rawList = getLocalEntries(guestId) as unknown as JournalEntry[];
  if (!rawList.length) return null;
  const validEntries = rawList.filter(
    (item): item is JournalEntry =>
      Boolean(item && typeof item === 'object' && typeof item.id === 'string' && item.id.length > 0)
  );
  if (!validEntries.length) return null;
  validEntries.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return validEntries[0];
}

/**
 * Clears persisted guest draft entries from localStorage for a given guestId.
 * Must only be called after Firestore confirms a migrated write succeeded (or on explicit delete).
 */
export function clearGuestDraftStorage(guestId: string | null | undefined): void {
  if (typeof window === 'undefined' || !guestId || !guestId.startsWith('guest_')) return;
  try {
    localStorage.removeItem(`reflect_entries_${guestId}`);
  } catch {
    // ignore
  }
}

/**
 * Deterministically migrates a non-empty pending guest draft from localStorage to the
 * authenticated user's encrypted Firestore collection. Skips empty placeholder drafts and
 * clears guest localStorage only after Firestore confirms the write succeeded.
 */
export async function migrateGuestDraftToUser(
  userId: string,
  options?: { guestId?: string | null; fallbackEntry?: JournalEntry | null }
): Promise<{ migrated: boolean; entry?: JournalEntry }> {
  if (!userId || userId.startsWith('guest_')) {
    return { migrated: false };
  }

  const resolvedGuestId =
    options?.guestId ??
    (typeof window !== 'undefined' ? localStorage.getItem(GUEST_ID_STORAGE_KEY) : null);

  const storedDraft = loadGuestDraft(resolvedGuestId);
  const candidate = storedDraft ?? options?.fallbackEntry ?? null;

  if (!isGuestDraftNonEmpty(candidate) || !candidate) {
    return { migrated: false };
  }

  const entryToMigrate: JournalEntry = {
    ...candidate,
    userId,
  };

  await saveJournalEntry(userId, entryToMigrate, { requireRemote: true });

  if (resolvedGuestId) {
    clearGuestDraftStorage(resolvedGuestId);
  }

  return { migrated: true, entry: entryToMigrate };
}

export const DEFAULT_ENTRIES_PAGE_SIZE = 30;

export type JournalEntriesCursor = QueryDocumentSnapshot<DocumentData>;

export interface SubscribeEntriesMeta {
  lastVisible: JournalEntriesCursor | null;
  hasMore: boolean;
  pageSize: number;
}

export interface SubscribeEntriesOptions {
  pageSize?: number;
}

export interface JournalEntriesPage {
  entries: JournalEntry[];
  lastVisible: JournalEntriesCursor | null;
  hasMore: boolean;
}

/**
 * Merges realtime entries with paginated older entries, deduplicating by entry ID
 * (giving precedence to realtime updates and any active pendingSyncEntry) and
 * returning entries in strict descending `updatedAt` order.
 */
export function mergeJournalEntries(
  realtimeEntries: JournalEntry[],
  olderEntries: JournalEntry[],
  pendingSyncEntry?: JournalEntry | null
): JournalEntry[] {
  const byId = new Map<string, JournalEntry>();
  for (const entry of olderEntries) {
    byId.set(entry.id, entry);
  }
  for (const entry of realtimeEntries) {
    byId.set(entry.id, entry);
  }
  if (pendingSyncEntry) {
    byId.set(pendingSyncEntry.id, pendingSyncEntry);
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Subscribes to realtime updates of the most recent page of journal entries for an authenticated user.
 * Isolated strictly to /users/{userId}/entries, bounded by `limit(pageSize)`, and decrypts only
 * `snapshot.docChanges()` incrementally with a per-subscription cache and sequence guard.
 */
export function subscribeToUserEntries(
  userId: string,
  onData: (entries: JournalEntry[], meta?: SubscribeEntriesMeta) => void,
  onError: (error: Error) => void,
  options?: SubscribeEntriesOptions
): Unsubscribe {
  const pageSize = Math.max(1, Math.floor(options?.pageSize ?? DEFAULT_ENTRIES_PAGE_SIZE));

  if (!userId) {
    onData([], { lastVisible: null, hasMore: false, pageSize });
    return () => {};
  }

  // If guest mode, serve from localStorage
  if (userId.startsWith('guest_')) {
    const loadGuest = () => {
      const list = (getLocalEntries(userId) as unknown as JournalEntry[]).sort(
        (a, b) => b.updatedAt - a.updatedAt
      );
      onData(list, { lastVisible: null, hasMore: false, pageSize });
    };
    loadGuest();

    const handleStorage = (e: StorageEvent) => {
      if (e.key === `reflect_entries_${userId}`) {
        loadGuest();
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }

  const loadDecryptedLocalFallback = async () => {
    const rawList = getBoundedAuthenticatedLocalEntries(userId, pageSize);
    const decrypted = await Promise.all(
      rawList.map((raw) =>
        decryptEntryDocument(
          typeof raw.id === 'string' ? raw.id : '',
          raw,
          userId
        )
      )
    );
    return decrypted.sort((a, b) => b.updatedAt - a.updatedAt);
  };

  try {
    const entriesRef = collection(db, 'users', userId, 'entries');
    const q = query(entriesRef, orderBy('updatedAt', 'desc'), limit(pageSize));
    const decryptedCache = new Map<string, JournalEntry>();
    let latestSeq = 0;
    let isUnsubscribed = false;

    const unsubscribe = onSnapshot(
      q,
      async (snapshot) => {
        const seq = ++latestSeq;
        const changes = typeof snapshot.docChanges === 'function' ? snapshot.docChanges() : null;
        const toDecrypt: Array<{ id: string; data: Record<string, unknown> }> = [];
        const toDecryptIds = new Set<string>();
        const removedIds: string[] = [];

        if (changes) {
          for (const change of changes) {
            if (change.type === 'removed') {
              removedIds.push(change.doc.id);
            } else if (!toDecryptIds.has(change.doc.id)) {
              toDecrypt.push({
                id: change.doc.id,
                data: change.doc.data() as Record<string, unknown>,
              });
              toDecryptIds.add(change.doc.id);
            }
          }
        }

        // Ensure any doc in snapshot.docs not yet cached (e.g. if an earlier snapshot
        // is still in flight or docChanges was unavailable) is decrypted.
        for (const docSnapshot of snapshot.docs) {
          if (!decryptedCache.has(docSnapshot.id) && !toDecryptIds.has(docSnapshot.id)) {
            toDecrypt.push({
              id: docSnapshot.id,
              data: docSnapshot.data() as Record<string, unknown>,
            });
            toDecryptIds.add(docSnapshot.id);
          }
        }

        const decryptedUpdates = await Promise.all(
          toDecrypt.map((item) => decryptEntryDocument(item.id, item.data, userId))
        );

        // Guard against out-of-order async snapshot resolution or post-unsubscribe delivery
        if (isUnsubscribed || seq !== latestSeq) {
          return;
        }

        for (const id of removedIds) {
          decryptedCache.delete(id);
        }
        for (const entry of decryptedUpdates) {
          decryptedCache.set(entry.id, entry);
        }

        const orderedEntries: JournalEntry[] = [];
        const activeIds = new Set<string>();
        for (const docSnapshot of snapshot.docs) {
          const cached = decryptedCache.get(docSnapshot.id);
          if (cached) {
            orderedEntries.push(cached);
            activeIds.add(docSnapshot.id);
          }
        }

        // Prune any cache entries no longer present in the bounded realtime window
        for (const cachedId of Array.from(decryptedCache.keys())) {
          if (!activeIds.has(cachedId)) {
            decryptedCache.delete(cachedId);
          }
        }

        const lastVisible =
          snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
        const hasMore = snapshot.docs.length >= pageSize;

        onData(orderedEntries, { lastVisible, hasMore, pageSize });
      },
      async (err) => {
        console.error('Error fetching Firestore user entries:', err);
        const list = await loadDecryptedLocalFallback();
        if (!isUnsubscribed) {
          onData(list, { lastVisible: null, hasMore: false, pageSize });
          onError(err);
        }
      }
    );

    return () => {
      isUnsubscribed = true;
      decryptedCache.clear();
      unsubscribe();
    };
  } catch (err: unknown) {
    console.error('Firestore init error:', err);
    void loadDecryptedLocalFallback().then((list) =>
      onData(list, { lastVisible: null, hasMore: false, pageSize })
    );
    return () => {};
  }
}

/**
 * Fetches the next page of older journal entries for an authenticated user using
 * cursor-based pagination (`orderBy('updatedAt', 'desc')`, `startAfter(cursor)`, `limit(pageSize)`).
 */
export async function fetchOlderUserEntries(
  userId: string,
  cursor: JournalEntriesCursor | null,
  pageSize: number = DEFAULT_ENTRIES_PAGE_SIZE
): Promise<JournalEntriesPage> {
  if (!userId || userId.startsWith('guest_') || !cursor) {
    return { entries: [], lastVisible: null, hasMore: false };
  }

  const safePageSize = Math.max(1, Math.floor(pageSize));
  const entriesRef = collection(db, 'users', userId, 'entries');
  const q = query(
    entriesRef,
    orderBy('updatedAt', 'desc'),
    startAfter(cursor),
    limit(safePageSize)
  );

  const snapshot = await getDocs(q);
  const entries = await Promise.all(
    snapshot.docs.map((docSnapshot) =>
      decryptEntryDocument(
        docSnapshot.id,
        docSnapshot.data() as Record<string, unknown>,
        userId
      )
    )
  );

  const lastVisible =
    snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
  const hasMore = snapshot.docs.length >= safePageSize;

  return { entries, lastVisible, hasMore };
}

/**
 * Saves or updates a journal entry in Firestore with guaranteed undefined-stripping.
 * Fails closed for authenticated users if no unlocked encryption key exists or encryption fails.
 */
export async function saveJournalEntry(
  userId: string,
  entry: JournalEntry,
  options?: { requireRemote?: boolean }
): Promise<void> {
  if (!userId || !entry.id) {
    throw new Error('User ID and Entry ID are required to save');
  }

  const isGuest = userId.startsWith('guest_');

  if (isGuest) {
    const cleanGuestPayload = sanitizePayload({
      ...entry,
      userId,
      updatedAt: Date.now(),
    }) as Record<string, unknown>;

    const localList = getLocalEntries(userId);
    const existingIdx = localList.findIndex((item) => item.id === entry.id);
    if (existingIdx >= 0) {
      localList[existingIdx] = cleanGuestPayload;
    } else {
      localList.unshift(cleanGuestPayload);
    }
    saveLocalEntries(userId, localList);
    return;
  }

  // Fail closed immediately if no unlocked zero-knowledge key exists for this userId
  getActiveEncryptionKey(userId);

  // Encrypt all sensitive fields before touching local mirror or Firestore
  const encryptedMessages = await Promise.all(
    (entry.messages || []).map(async (msg) => ({
      ...msg,
      content: await encryptString(msg.content, userId),
    }))
  );

  const encryptedTitle = entry.title ? await encryptString(entry.title, userId) : entry.title;
  const encryptedInitialThought = entry.initialThought
    ? await encryptString(entry.initialThought, userId)
    : entry.initialThought;
  const encryptedLocation = entry.location
    ? await encryptString(entry.location, userId)
    : entry.location;
  const encryptedSummary = entry.summary
    ? await encryptString(entry.summary, userId)
    : entry.summary;
  const encryptedMood = entry.mood
    ? await encryptString(entry.mood, userId)
    : entry.mood;
  const encryptedTags = await encryptTags(entry.tags || [], userId);

  const now = Date.now();
  const cleanPayload = sanitizePayload({
    ...entry,
    title: encryptedTitle,
    initialThought: encryptedInitialThought,
    location: encryptedLocation,
    summary: encryptedSummary,
    mood: encryptedMood,
    tags: encryptedTags,
    messages: encryptedMessages,
    userId,
    updatedAt: now,
  }) as Record<string, unknown>;

  // Update bounded per-entry local mirror with ciphertext (O(1) entry write + small LRU index)
  upsertAuthenticatedLocalEntry(userId, entry.id, cleanPayload, now);

  try {
    const entryRef = doc(db, 'users', userId, 'entries', entry.id);
    await setDoc(entryRef, cleanPayload, { merge: true });
  } catch (err) {
    console.warn('Firestore setDoc notice (saved locally):', err);
    void options?.requireRemote;
    throw new CloudSyncError(
      'save',
      err instanceof Error ? err.message : 'Failed to sync reflection to Firestore.',
      err
    );
  }
}

/**
 * Appends messages or updates summary of an existing journal entry.
 * Fails closed for authenticated users if no unlocked encryption key exists or encryption fails.
 */
export async function updateEntryMessages(
  userId: string,
  entryId: string,
  messages: ChatMessage[],
  summary?: string
): Promise<void> {
  if (!userId || !entryId) {
    throw new Error('User ID and Entry ID are required to update messages');
  }

  if (userId.startsWith('guest_')) {
    const localList = getLocalEntries(userId);
    const target = localList.find((item) => item.id === entryId);
    if (target) {
      target.messages = messages;
      target.updatedAt = Date.now();
      if (summary !== undefined) {
        target.summary = summary;
      }
      saveLocalEntries(userId, localList);
    }
    return;
  }

  // Fail closed immediately if no unlocked zero-knowledge key exists for this userId
  getActiveEncryptionKey(userId);

  // Encrypt outside Firestore try/catch so encryption errors always reject
  const encryptedMessages = await Promise.all(
    messages.map(async (msg) => ({
      ...msg,
      content: await encryptString(msg.content, userId),
    }))
  );

  const encryptedSummary =
    summary !== undefined
      ? summary
        ? await encryptString(summary, userId)
        : summary
      : undefined;

  const now = Date.now();
  const existingLocal = readAuthenticatedLocalEntry(userId, entryId);
  if (existingLocal) {
    const updatedLocal: Record<string, unknown> = {
      ...existingLocal,
      messages: encryptedMessages,
      updatedAt: now,
      ...(encryptedSummary !== undefined ? { summary: encryptedSummary } : {}),
    };
    upsertAuthenticatedLocalEntry(userId, entryId, updatedLocal, now);
  }

  const updateData: Record<string, unknown> = {
    messages: encryptedMessages,
    updatedAt: now,
  };

  if (encryptedSummary !== undefined) {
    updateData.summary = encryptedSummary;
  }

  const cleanPayload = sanitizePayload(updateData) as Record<string, unknown>;

  try {
    const entryRef = doc(db, 'users', userId, 'entries', entryId);
    await updateDoc(entryRef, cleanPayload);
  } catch (err) {
    console.warn('Firestore updateDoc notice (updated locally):', err);
    throw new CloudSyncError(
      'updateMessages',
      err instanceof Error ? err.message : 'Failed to sync reflection messages to Firestore.',
      err
    );
  }
}

/**
 * Deletes a journal entry from Firestore / local storage.
 */
export async function deleteJournalEntry(
  userId: string,
  entryId: string
): Promise<void> {
  if (!userId || !entryId) {
    throw new Error('User ID and Entry ID are required for deletion');
  }

  if (userId.startsWith('guest_')) {
    const localList = getLocalEntries(userId).filter((item) => item.id !== entryId);
    saveLocalEntries(userId, localList);
    return;
  }

  deleteAuthenticatedLocalEntry(userId, entryId);

  try {
    const entryRef = doc(db, 'users', userId, 'entries', entryId);
    await deleteDoc(entryRef);
  } catch (err) {
    console.warn('Firestore deleteDoc notice (removed locally):', err);
    throw new CloudSyncError(
      'delete',
      err instanceof Error ? err.message : 'Failed to delete reflection from Firestore.',
      err
    );
  }
}

const VALID_PERSONALITIES: AIPersonality[] = [
  'warm_confidant',
  'pragmatic_coach',
  'stoic_philosopher',
  'socratic_inquirer',
];

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  personality: 'warm_confidant',
  customToneDirective: '',
  emailNotifications: false,
};

/**
 * Retrieves user preferences from localStorage (fast sync) and falls back to defaults.
 */
export function getStoredUserPreferences(userId?: string): UserPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_USER_PREFERENCES };
  try {
    const key = userId ? `frankly_prefs_${userId}` : 'frankly_prefs_global';
    const raw = localStorage.getItem(key) || localStorage.getItem('frankly_prefs_global');
    if (raw) {
      const parsed = JSON.parse(raw);
      const personality: AIPersonality = normalizePersonality(parsed.personality);
      return {
        personality,
        customToneDirective: typeof parsed.customToneDirective === 'string' ? parsed.customToneDirective : '',
        emailNotifications: Boolean(parsed.emailNotifications),
        emailAddress: typeof parsed.emailAddress === 'string' ? parsed.emailAddress : '',
        reminderTime: typeof parsed.reminderTime === 'string' ? parsed.reminderTime : '',
      };
    }
  } catch (err) {
    console.warn('Error reading stored user preferences:', err);
  }
  return { ...DEFAULT_USER_PREFERENCES };
}

/**
 * Loads preferences directly from localStorage, bypassing remote Firestore queries.
 */
export function loadLocalPreferences(userId?: string): UserPreferences {
  return getStoredUserPreferences(userId);
}

/**
 * Loads preferences from Firestore if available, otherwise returns local/default.
 */
export async function loadUserPreferences(userId?: string): Promise<UserPreferences> {
  const isGuest = !userId || userId.startsWith('guest_');

  // Guard the Client Fetch: In your preferences hook/service, skip calling Firestore when in guest mode or when auth.currentUser is null:
  if (!auth.currentUser || isGuest) {
    // Load directly from localStorage, do not query Firestore
    return loadLocalPreferences(userId);
  }

  const local = loadLocalPreferences(userId);

  try {
    const settingsRef = doc(db, 'users', userId, 'settings', 'preferences');
    const snap = await getDoc(settingsRef);
    if (snap.exists()) {
      const data = snap.data();
      const personality: AIPersonality = normalizePersonality(data.personality);
      const remotePrefs: UserPreferences = {
        personality,
        customToneDirective: typeof data.customToneDirective === 'string' ? data.customToneDirective : local.customToneDirective,
        emailNotifications: data.emailNotifications ?? local.emailNotifications,
        emailAddress: data.emailAddress ?? local.emailAddress,
        reminderTime: data.reminderTime ?? local.reminderTime,
      };
      // Keep local mirrors in sync
      if (typeof window !== 'undefined') {
        localStorage.setItem(`frankly_prefs_${userId}`, JSON.stringify(remotePrefs));
        localStorage.setItem('frankly_prefs_global', JSON.stringify(remotePrefs));
      }
      return remotePrefs;
    }
  } catch (err) {
    console.warn('Firestore loadUserPreferences notice (using local):', err);
  }
  return local;
}

/**
 * Saves user preferences to both localStorage and Firestore.
 */
export async function saveUserPreferences(userId?: string, prefs: UserPreferences = DEFAULT_USER_PREFERENCES): Promise<void> {
  const sanitized = sanitizePayload({
    ...prefs,
    personality: normalizePersonality(prefs.personality),
    customToneDirective: prefs.customToneDirective || '',
  }) as UserPreferences;

  if (typeof window !== 'undefined') {
    try {
      if (userId) {
        localStorage.setItem(`frankly_prefs_${userId}`, JSON.stringify(sanitized));
      }
      localStorage.setItem('frankly_prefs_global', JSON.stringify(sanitized));
    } catch (e) {
      console.warn('Local preference storage error:', e);
    }
  }

  const isGuest = !userId || userId.startsWith('guest_');
  if (!auth.currentUser || isGuest) {
    return;
  }

  try {
    const settingsRef = doc(db, 'users', userId, 'settings', 'preferences');
    await setDoc(settingsRef, sanitized, { merge: true });
  } catch (err) {
    console.warn('Firestore saveUserPreferences notice (persisted locally):', err);
    throw new CloudSyncError(
      'savePreferences',
      err instanceof Error ? err.message : 'Failed to sync preferences to Firestore.',
      err
    );
  }
}
