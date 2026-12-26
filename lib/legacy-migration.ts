import {
  collection,
  doc,
  getDocs,
  writeBatch,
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

export const DEFAULT_MIGRATION_CONCURRENCY = 10;
export const DEFAULT_MIGRATION_BATCH_OPS = 400;
export const DEFAULT_MIGRATION_BATCH_BYTES = 5 * 1024 * 1024; // 5 MiB conservative cap (Firestore limit: 10 MiB)

export interface BatchMigrationOptions {
  concurrency?: number;
  maxBatchOps?: number;
  maxBatchBytes?: number;
}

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

async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const safeConcurrency = Math.max(1, Math.min(Math.floor(concurrency), items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const workers = Array.from({ length: safeConcurrency }, async () => {
    while (true) {
      const current = nextIndex++;
      if (current >= items.length) break;
      results[current] = await worker(items[current], current);
    }
  });

  await Promise.all(workers);
  return results;
}

function estimateSerializedBytes(payload: Record<string, unknown>): number {
  try {
    return new TextEncoder().encode(JSON.stringify(payload)).byteLength;
  } catch {
    return 0;
  }
}

async function commitBatchedEntryUpdates(
  userId: string,
  updates: Array<{ id: string; data: Record<string, unknown> }>,
  options?: BatchMigrationOptions
): Promise<number> {
  if (updates.length === 0) return 0;

  const maxBatchOps = Math.max(1, Math.min(500, Math.floor(options?.maxBatchOps ?? DEFAULT_MIGRATION_BATCH_OPS)));
  const maxBatchBytes = Math.max(
    1024,
    Math.floor(options?.maxBatchBytes ?? DEFAULT_MIGRATION_BATCH_BYTES)
  );

  let committedCount = 0;
  let currentBatch = writeBatch(db);
  let currentOps = 0;
  let currentBytes = 0;

  for (const update of updates) {
    const payloadBytes = estimateSerializedBytes(update.data);

    if (
      currentOps > 0 &&
      (currentOps >= maxBatchOps || currentBytes + payloadBytes > maxBatchBytes)
    ) {
      await currentBatch.commit();
      committedCount += currentOps;
      currentBatch = writeBatch(db);
      currentOps = 0;
      currentBytes = 0;
    }

    const entryRef = doc(db, 'users', userId, 'entries', update.id);
    currentBatch.set(entryRef, update.data, { merge: true });
    currentOps += 1;
    currentBytes += payloadBytes;
  }

  if (currentOps > 0) {
    await currentBatch.commit();
    committedCount += currentOps;
  }

  return committedCount;
}

/**
 * Migrates a single entry document's data from v1-aes-gcm / plaintext summary & tags
 * to v2-aes-gcm encrypted under the user's passphrase-derived key.
 * All independent field re-encryptions run in parallel.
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
  const rawMessages = Array.isArray(data.messages) ? data.messages : [];

  const [
    nextTitle,
    nextInitialThought,
    nextLocation,
    nextSummary,
    nextMood,
    nextTags,
    nextMessages,
  ] = await Promise.all([
    reencryptStringField(data.title, legacyKey, v2Key),
    reencryptStringField(data.initialThought, legacyKey, v2Key),
    reencryptStringField(data.location, legacyKey, v2Key),
    reencryptStringField(data.summary, legacyKey, v2Key),
    reencryptStringField(data.mood, legacyKey, v2Key),
    (async (): Promise<unknown> => {
      if (!Array.isArray(data.tags)) return data.tags;
      const plainTags = await Promise.all(
        data.tags.map(async (tag): Promise<string | null> => {
          if (typeof tag !== 'string') return null;
          const env = parseEncryptedEnvelope(tag);
          if (env?.version === 'v1-aes-gcm') {
            return decryptText(env.ciphertext, env.iv, legacyKey);
          }
          if (env?.version === 'v2-aes-gcm') {
            return decryptText(env.ciphertext, env.iv, v2Key);
          }
          return tag;
        })
      );
      const filteredTags = plainTags.filter((t): t is string => t !== null);
      const encryptedTags = await encryptText(JSON.stringify(filteredTags), v2Key);
      return `ENC:${JSON.stringify(encryptedTags)}`;
    })(),
    Promise.all(
      rawMessages.map(async (msg) => {
        if (!msg || typeof msg !== 'object') return msg;
        const msgObj = msg as Record<string, unknown>;
        const content = await reencryptStringField(msgObj.content, legacyKey, v2Key);
        return {
          ...msgObj,
          content: content ?? msgObj.content,
        };
      })
    ),
  ]);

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
 * of any legacy `v1-aes-gcm` entries to `v2-aes-gcm` under the user's new key
 * using bounded concurrency and chunked Firestore `writeBatch` commits.
 */
export async function migrateUserV1EntriesToV2(
  userId: string,
  v2Key: CryptoKey,
  options?: BatchMigrationOptions
): Promise<{ migratedCount: number }> {
  if (!userId || userId.startsWith('guest_')) {
    return { migratedCount: 0 };
  }

  const entriesRef = collection(db, 'users', userId, 'entries');
  const snapshot = await getDocs(entriesRef);

  if (snapshot.empty) {
    return { migratedCount: 0 };
  }

  const candidates: Array<{ id: string; rawData: Record<string, unknown> }> = [];
  for (const docSnap of snapshot.docs) {
    const rawData = docSnap.data() as Record<string, unknown>;
    if (entryNeedsV1Migration(rawData)) {
      candidates.push({ id: docSnap.id, rawData });
    }
  }

  if (candidates.length === 0) {
    return { migratedCount: 0 };
  }

  // Derive ephemeral decrypt-only legacy key once per migration run
  const legacyKey = await deriveLegacyV1DecryptKey(userId);
  const concurrency = options?.concurrency ?? DEFAULT_MIGRATION_CONCURRENCY;

  const migratedResults = await runWithConcurrency(candidates, concurrency, async (candidate) => {
    const result = await migrateEntryDataV1ToV2(userId, candidate.rawData, v2Key, legacyKey);
    return result.migrated ? { id: candidate.id, data: result.data } : null;
  });

  const updates = migratedResults.filter(
    (item): item is { id: string; data: Record<string, unknown> } => item !== null
  );

  const migratedCount = await commitBatchedEntryUpdates(userId, updates, options);
  return { migratedCount };
}

async function reencryptFieldToNewKey(
  value: unknown,
  oldKey: CryptoKey,
  newKey: CryptoKey,
  legacyKey: CryptoKey | null
): Promise<string | undefined> {
  if (typeof value !== 'string') return undefined;
  if (!value) return value;

  const envelope = parseEncryptedEnvelope(value);
  let plaintext: string;
  if (envelope?.version === 'v2-aes-gcm') {
    plaintext = await decryptText(envelope.ciphertext, envelope.iv, oldKey);
  } else if (envelope?.version === 'v1-aes-gcm' && legacyKey) {
    plaintext = await decryptText(envelope.ciphertext, envelope.iv, legacyKey);
  } else {
    plaintext = value;
  }

  const nextEnvelope = await encryptText(plaintext, newKey);
  return `ENC:${JSON.stringify(nextEnvelope)}`;
}

/**
 * Re-encrypts all Firestore entries for a user from an existing v2 key (and any remaining v1 fields)
 * under a newly generated v3 random Data Encryption Key (DEK) using bounded concurrency and chunked batches.
 */
export async function reencryptUserEntriesToNewKey(
  userId: string,
  oldKey: CryptoKey,
  newDek: CryptoKey,
  options?: BatchMigrationOptions
): Promise<{ reencryptedCount: number }> {
  if (!userId || userId.startsWith('guest_')) {
    return { reencryptedCount: 0 };
  }

  const entriesRef = collection(db, 'users', userId, 'entries');
  const snapshot = await getDocs(entriesRef);
  if (snapshot.empty) {
    return { reencryptedCount: 0 };
  }

  const docs = snapshot.docs.map((docSnap) => ({
    id: docSnap.id,
    data: docSnap.data() as Record<string, unknown>,
  }));

  const hasAnyV1 = docs.some((d) => entryNeedsV1Migration(d.data));
  const legacyKey = hasAnyV1 ? await deriveLegacyV1DecryptKey(userId) : null;
  const concurrency = options?.concurrency ?? DEFAULT_MIGRATION_CONCURRENCY;

  const updates = await runWithConcurrency(docs, concurrency, async ({ id, data }) => {
    const rawMessages = Array.isArray(data.messages) ? data.messages : [];
    const [
      nextTitle,
      nextInitialThought,
      nextLocation,
      nextSummary,
      nextMood,
      nextTags,
      nextMessages,
    ] = await Promise.all([
      reencryptFieldToNewKey(data.title, oldKey, newDek, legacyKey),
      reencryptFieldToNewKey(data.initialThought, oldKey, newDek, legacyKey),
      reencryptFieldToNewKey(data.location, oldKey, newDek, legacyKey),
      reencryptFieldToNewKey(data.summary, oldKey, newDek, legacyKey),
      reencryptFieldToNewKey(data.mood, oldKey, newDek, legacyKey),
      (async (): Promise<unknown> => {
        if (typeof data.tags === 'string' && data.tags.startsWith('ENC:')) {
          const env = parseEncryptedEnvelope(data.tags);
          if (env?.version === 'v2-aes-gcm') {
            const plain = await decryptText(env.ciphertext, env.iv, oldKey);
            const enc = await encryptText(plain, newDek);
            return `ENC:${JSON.stringify(enc)}`;
          }
          if (env?.version === 'v1-aes-gcm' && legacyKey) {
            const plain = await decryptText(env.ciphertext, env.iv, legacyKey);
            const enc = await encryptText(plain, newDek);
            return `ENC:${JSON.stringify(enc)}`;
          }
        }
        if (Array.isArray(data.tags)) {
          const plainTags = await Promise.all(
            data.tags.map(async (tag): Promise<string | null> => {
              if (typeof tag !== 'string') return null;
              const env = parseEncryptedEnvelope(tag);
              if (env?.version === 'v2-aes-gcm') {
                return decryptText(env.ciphertext, env.iv, oldKey);
              }
              if (env?.version === 'v1-aes-gcm' && legacyKey) {
                return decryptText(env.ciphertext, env.iv, legacyKey);
              }
              return tag;
            })
          );
          const enc = await encryptText(
            JSON.stringify(plainTags.filter((t): t is string => t !== null)),
            newDek
          );
          return `ENC:${JSON.stringify(enc)}`;
        }
        return data.tags;
      })(),
      Promise.all(
        rawMessages.map(async (msg) => {
          if (!msg || typeof msg !== 'object') return msg;
          const msgObj = msg as Record<string, unknown>;
          const content = await reencryptFieldToNewKey(msgObj.content, oldKey, newDek, legacyKey);
          return {
            ...msgObj,
            content: content ?? msgObj.content,
          };
        })
      ),
    ]);

    const nextData = sanitizePayload({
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

    return { id, data: nextData };
  });

  const reencryptedCount = await commitBatchedEntryUpdates(userId, updates, options);
  return { reencryptedCount };
}
