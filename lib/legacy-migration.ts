import {
  collection,
  doc,
  getDocs,
  setDoc,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  decryptText,
  encryptText,
  EncryptedPayload,
  isWebCryptoSupported,
  LEGACY_V1_PBKDF2_ITERATIONS,
} from './crypto';
import { sanitizePayload } from './sanitizer';

const LEGACY_V1_SALT_SUFFIX = 'ai-studio-journal-secure-salt-v1';

/**
 * Parses an `ENC:` string envelope, returning null if not a valid encrypted envelope.
 */
export function parseEncryptedEnvelope(value: unknown): EncryptedPayload | null {
  if (typeof value !== 'string' || !value.startsWith('ENC:')) {
    return null;
  }
  try {
    const parsed = JSON.parse(value.slice(4)) as EncryptedPayload;
    if (
      parsed &&
      typeof parsed.ciphertext === 'string' &&
      typeof parsed.iv === 'string' &&
      (parsed.version === 'v1-aes-gcm' || parsed.version === 'v2-aes-gcm')
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function isV1EncryptedString(value: unknown): boolean {
  const envelope = parseEncryptedEnvelope(value);
  return envelope?.version === 'v1-aes-gcm';
}

/**
 * Checks whether a Firestore entry document contains any legacy v1-aes-gcm ciphertext
 * or unencrypted summary/tags that should be migrated to v2-aes-gcm.
 */
export function entryNeedsV1Migration(data: Record<string, unknown>): boolean {
  const stringFields = ['title', 'initialThought', 'location', 'summary', 'mood'] as const;
  for (const field of stringFields) {
    const val = data[field];
    if (typeof val === 'string' && val.length > 0) {
      const env = parseEncryptedEnvelope(val);
      if (env?.version === 'v1-aes-gcm') {
        return true;
      }
      // Legacy summary and mood were stored as plaintext strings
      if ((field === 'summary' || field === 'mood') && !val.startsWith('ENC:')) {
        return true;
      }
    }
  }

  // Legacy tags were stored as a plaintext string[]
  if (Array.isArray(data.tags)) {
    return true;
  }

  if (Array.isArray(data.messages)) {
    for (const msg of data.messages) {
      if (msg && typeof msg === 'object' && isV1EncryptedString((msg as Record<string, unknown>).content)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Ephemerally derives a decrypt-only legacy v1 CryptoKey for one-time migration of
 * pre-zero-knowledge v1-aes-gcm entries. Never cached and cannot be used to encrypt.
 */
export async function deriveLegacyV1DecryptKey(userId: string): Promise<CryptoKey> {
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not supported in this browser environment');
  }
  const enc = new TextEncoder();
  const saltBuffer = await window.crypto.subtle.digest(
    'SHA-256',
    enc.encode(userId + LEGACY_V1_SALT_SUFFIX)
  );
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(userId),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: new Uint8Array(saltBuffer) as unknown as BufferSource,
      iterations: LEGACY_V1_PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
}

async function reencryptStringField(
  value: unknown,
  legacyKey: CryptoKey,
  v2Key: CryptoKey
): Promise<string | undefined> {
  if (typeof value !== 'string') return undefined;
  if (!value) return value;

  const envelope = parseEncryptedEnvelope(value);
  if (envelope?.version === 'v2-aes-gcm') {
    return value;
  }

  let plaintext: string;
  if (envelope?.version === 'v1-aes-gcm') {
    plaintext = await decryptText(envelope.ciphertext, envelope.iv, legacyKey);
  } else {
    plaintext = value;
  }

  const v2Envelope = await encryptText(plaintext, v2Key);
  return `ENC:${JSON.stringify(v2Envelope)}`;
}

/**
 * Migrates a single entry document's data from v1-aes-gcm / plaintext summary & tags
 * to v2-aes-gcm encrypted under the user's passphrase-derived key.
 */
export async function migrateEntryDataV1ToV2(
  userId: string,
  data: Record<string, unknown>,
  v2Key: CryptoKey,
  legacyKeyOverride?: CryptoKey
): Promise<{ migrated: boolean; data: Record<string, unknown> }> {
  if (!entryNeedsV1Migration(data)) {
    return { migrated: false, data };
  }

  const legacyKey = legacyKeyOverride ?? (await deriveLegacyV1DecryptKey(userId));

  const nextTitle = await reencryptStringField(data.title, legacyKey, v2Key);
  const nextInitialThought = await reencryptStringField(data.initialThought, legacyKey, v2Key);
  const nextLocation = await reencryptStringField(data.location, legacyKey, v2Key);
  const nextSummary = await reencryptStringField(data.summary, legacyKey, v2Key);
  const nextMood = await reencryptStringField(data.mood, legacyKey, v2Key);

  let nextTags: unknown = data.tags;
  if (Array.isArray(data.tags)) {
    const plainTags: string[] = [];
    for (const tag of data.tags) {
      if (typeof tag !== 'string') continue;
      const env = parseEncryptedEnvelope(tag);
      if (env?.version === 'v1-aes-gcm') {
        plainTags.push(await decryptText(env.ciphertext, env.iv, legacyKey));
      } else if (env?.version === 'v2-aes-gcm') {
        plainTags.push(await decryptText(env.ciphertext, env.iv, v2Key));
      } else {
        plainTags.push(tag);
      }
    }
    const encryptedTags = await encryptText(JSON.stringify(plainTags), v2Key);
    nextTags = `ENC:${JSON.stringify(encryptedTags)}`;
  }

  const rawMessages = Array.isArray(data.messages) ? data.messages : [];
  const nextMessages = await Promise.all(
    rawMessages.map(async (msg) => {
      if (!msg || typeof msg !== 'object') return msg;
      const msgObj = msg as Record<string, unknown>;
      const content = await reencryptStringField(msgObj.content, legacyKey, v2Key);
      return {
        ...msgObj,
        content: content ?? msgObj.content,
      };
    })
  );

  const migratedData = sanitizePayload({
    ...data,
    ...(nextTitle !== undefined ? { title: nextTitle } : {}),
    ...(nextInitialThought !== undefined ? { initialThought: nextInitialThought } : {}),
    ...(nextLocation !== undefined ? { location: nextLocation } : {}),
    ...(nextSummary !== undefined ? { summary: nextSummary } : {}),
    ...(nextMood !== undefined ? { mood: nextMood } : {}),
    tags: nextTags,
    messages: nextMessages,
    encryptionVersion: 'v2-aes-gcm',
  }) as Record<string, unknown>;

  return { migrated: true, data: migratedData };
}

/**
 * Scans all entries in `/users/{userId}/entries` and performs a one-time migration
 * of any legacy `v1-aes-gcm` entries to `v2-aes-gcm` under the user's new key.
 */
export async function migrateUserV1EntriesToV2(
  userId: string,
  v2Key: CryptoKey
): Promise<{ migratedCount: number }> {
  if (!userId || userId.startsWith('guest_')) {
    return { migratedCount: 0 };
  }

  const entriesRef = collection(db, 'users', userId, 'entries');
  const snapshot = await getDocs(entriesRef);

  if (snapshot.empty) {
    return { migratedCount: 0 };
  }

  let legacyKey: CryptoKey | null = null;
  let migratedCount = 0;

  for (const docSnap of snapshot.docs) {
    const rawData = docSnap.data() as Record<string, unknown>;
    if (!entryNeedsV1Migration(rawData)) {
      continue;
    }

    if (!legacyKey) {
      legacyKey = await deriveLegacyV1DecryptKey(userId);
    }

    const result = await migrateEntryDataV1ToV2(userId, rawData, v2Key, legacyKey);
    if (result.migrated) {
      const entryRef = doc(db, 'users', userId, 'entries', docSnap.id);
      await setDoc(entryRef, result.data, { merge: true });
      migratedCount += 1;
    }
  }

  return { migratedCount };
}
