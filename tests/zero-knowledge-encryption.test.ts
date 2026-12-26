import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { JournalEntry } from '@/types/journal';

// Polyfill window.crypto and localStorage in Node/Vitest environment
const memoryStorage = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => memoryStorage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    memoryStorage.set(key, value);
  },
  removeItem: (key: string) => {
    memoryStorage.delete(key);
  },
  clear: () => {
    memoryStorage.clear();
  },
};

if (typeof window === 'undefined') {
  (globalThis as unknown as { window: Record<string, unknown> }).window = {
    crypto: globalThis.crypto,
    localStorage: localStorageMock,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}
if (typeof localStorage === 'undefined') {
  (globalThis as unknown as { localStorage: typeof localStorageMock }).localStorage = localStorageMock;
}

// In-memory Firestore mock
const firestoreStore = new Map<string, Record<string, unknown>>();
const recordedSetDocs: Array<{ path: string; data: Record<string, unknown> }> = [];
const recordedUpdateDocs: Array<{ path: string; data: Record<string, unknown> }> = [];
const recordedBatchCommits: Array<Array<{ path: string; data: Record<string, unknown> }>> = [];
let failNextBatchCommit = false;
let failGetDocOffline = false;

vi.mock('@/lib/firebase', () => ({
  db: { __mockDb: true },
  auth: { currentUser: { uid: 'user-a' } },
}));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({
    __type: 'collection',
    path: segments.join('/'),
  }),
  doc: (_db: unknown, ...segments: string[]) => ({
    __type: 'doc',
    path: segments.join('/'),
    id: segments[segments.length - 1],
  }),
  setDoc: async (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
    const existing = opts?.merge ? firestoreStore.get(ref.path) ?? {} : {};
    const merged = { ...existing, ...data };
    firestoreStore.set(ref.path, merged);
    recordedSetDocs.push({ path: ref.path, data: { ...data } });
  },
  writeBatch: () => {
    const ops: Array<{ path: string; data: Record<string, unknown>; merge?: boolean }> = [];
    return {
      set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
        ops.push({ path: ref.path, data: { ...data }, merge: opts?.merge });
      },
      commit: async () => {
        if (failNextBatchCommit) {
          failNextBatchCommit = false;
          throw new Error('Simulated Firestore batch commit failure');
        }
        for (const op of ops) {
          const existing = op.merge ? firestoreStore.get(op.path) ?? {} : {};
          firestoreStore.set(op.path, { ...existing, ...op.data });
        }
        recordedBatchCommits.push(ops.map(({ path, data }) => ({ path, data })));
      },
    };
  },
  getDoc: async (ref: { path: string }) => {
    if (failGetDocOffline) {
      throw new Error('Firestore client is offline');
    }
    const data = firestoreStore.get(ref.path);
    return {
      exists: () => Boolean(data),
      data: () => data,
      id: ref.path.split('/').pop(),
    };
  },
  getDocs: async (ref: { path: string }) => {
    const prefix = `${ref.path}/`;
    const docs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
    for (const [key, val] of firestoreStore.entries()) {
      if (key.startsWith(prefix) && !key.slice(prefix.length).includes('/')) {
        docs.push({
          id: key.slice(prefix.length),
          data: () => val,
        });
      }
    }
    return {
      empty: docs.length === 0,
      docs,
    };
  },
  updateDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
    const existing = firestoreStore.get(ref.path) ?? {};
    firestoreStore.set(ref.path, { ...existing, ...data });
    recordedUpdateDocs.push({ path: ref.path, data: { ...data } });
  },
  deleteDoc: async (ref: { path: string }) => {
    firestoreStore.delete(ref.path);
  },
  onSnapshot: vi.fn(),
  query: vi.fn((ref) => ref),
  orderBy: vi.fn(),
  limit: vi.fn(),
  startAfter: vi.fn(),
}));

import {
  changeUserPassphrase,
  clearCachedEncryptionMetadata,
  clearEncryptionKey,
  decryptEntryDocument,
  encryptString,
  getCachedEncryptionMetadata,
  getUserEncryptionMetadata,
  getUserEncryptionMetadataWithSource,
  hasEncryptionKey,
  recoverWithRecoveryKey,
  resetPassphraseWithRecoveryKey,
  rotateUserRecoveryKey,
  saveJournalEntry,
  setupUserPassphrase,
  unlockUserPassphrase,
  updateEntryMessages,
  type UserEncryptionMetadata,
} from '@/lib/journal-service';
import {
  bufferToBase64,
  createKeyVerifier,
  decryptText,
  deriveKeyFromPassphrase,
  EncryptedPayload,
  encryptText,
  generateRandomBytes,
  generateRecoveryKey,
  normalizeRecoveryKey,
  PBKDF2_ITERATIONS,
  SALT_BYTE_LENGTH,
} from '@/lib/crypto';
import { migrateEntryDataV1ToV2, migrateUserV1EntriesToV2 } from '@/lib/legacy-migration';

function makeEntry(userId: string, id: string): JournalEntry {
  return {
    id,
    userId,
    title: 'Private Reflection Title',
    initialThought: 'Deeply personal initial thought that must stay zero-knowledge.',
    summary: 'Sensitive AI summary of my day.',
    mood: 'thoughtful',
    tags: ['therapy', 'family', 'private'],
    location: 'San Francisco, CA',
    messages: [
      {
        id: 'm1',
        role: 'user',
        content: 'Confidential message content.',
        timestamp: 1700000000000,
        mode: 'reflect',
      },
    ],
    createdAt: 1700000000000,
    updatedAt: 1700000005000,
    isFinalized: true,
  };
}

describe('Zero-Knowledge Passphrase Encryption Suite', () => {
  beforeEach(() => {
    clearEncryptionKey();
    firestoreStore.clear();
    recordedSetDocs.length = 0;
    recordedUpdateDocs.length = 0;
    recordedBatchCommits.length = 0;
    failNextBatchCommit = false;
    failGetDocOffline = false;
    memoryStorage.clear();
  });

  it('fails closed when saving or updating without an unlocked encryption key', async () => {
    const entry = makeEntry('userA', 'entry-locked-1');

    await expect(saveJournalEntry('userA', entry)).rejects.toThrow(/ENCRYPTION_KEY_LOCKED/);
    expect(recordedSetDocs.length).toBe(0);
    expect(memoryStorage.size).toBe(0);

    await expect(
      updateEntryMessages('userA', 'entry-locked-1', entry.messages, 'Secret summary')
    ).rejects.toThrow(/ENCRYPTION_KEY_LOCKED/);
    expect(recordedUpdateDocs.length).toBe(0);
  });

  it('fails closed in encryptString and saveJournalEntry when Web Crypto throws', async () => {
    await setupUserPassphrase('userA', 'StrongPassphraseA!2026');
    const origEncrypt = window.crypto.subtle.encrypt.bind(window.crypto.subtle);
    const spy = vi
      .spyOn(window.crypto.subtle, 'encrypt')
      .mockRejectedValueOnce(new Error('Simulated WebCrypto failure'));

    try {
      await expect(encryptString('Sensitive text', 'userA')).rejects.toThrow(
        /Simulated WebCrypto failure/
      );
    } finally {
      spy.mockRestore();
      window.crypto.subtle.encrypt = origEncrypt;
    }

    const spy2 = vi
      .spyOn(window.crypto.subtle, 'encrypt')
      .mockRejectedValue(new Error('Hardware crypto unavailable'));

    const writesBefore = recordedSetDocs.length;
    try {
      await expect(saveJournalEntry('userA', makeEntry('userA', 'entry-fail-closed'))).rejects.toThrow(
        /Hardware crypto unavailable/
      );
      expect(recordedSetDocs.length).toBe(writesBefore);
    } finally {
      spy2.mockRestore();
    }
  });

  it('encrypts title, initialThought, location, summary, tags, and messages as v2-aes-gcm and fails deterministic key verification check', async () => {
    const userA = 'user-alice-zk';
    const userB = 'user-bob-zk';

    // Setup User A
    const setupA = await setupUserPassphrase(userA, 'AliceZeroKnowledgePass!2026');
    expect(setupA.recoveryKey).toMatch(/^WF-/);
    expect(hasEncryptionKey(userA)).toBe(true);
    expect(hasEncryptionKey(userB)).toBe(false);

    // Ensure metadata stores random salt & 600,000 iterations, never plaintext passphrase
    const metaA = await getUserEncryptionMetadata(userA);
    expect(metaA).not.toBeNull();
    expect(metaA!.iterations).toBeGreaterThanOrEqual(600_000);
    expect(metaA!.iterations).toBe(PBKDF2_ITERATIONS);
    expect(JSON.stringify(metaA)).not.toContain('AliceZeroKnowledgePass!2026');

    const entryA = makeEntry(userA, 'entry-a-1');
    await saveJournalEntry(userA, entryA);
    const writeA = recordedSetDocs.find((w) => w.path === `users/${userA}/entries/entry-a-1`);
    expect(writeA).toBeDefined();

    // Assert every sensitive field is stored as ENC: v2-aes-gcm ciphertext
    for (const field of ['title', 'initialThought', 'location', 'summary', 'mood', 'tags'] as const) {
      const val = writeA!.data[field];
      expect(typeof val).toBe('string');
      expect((val as string).startsWith('ENC:')).toBe(true);
      const parsed = JSON.parse((val as string).slice(4)) as EncryptedPayload;
      expect(parsed.version).toBe('v2-aes-gcm');
    }
    const msgsA = writeA!.data.messages as Array<{ content: string }>;
    expect(msgsA[0].content.startsWith('ENC:')).toBe(true);
    expect((JSON.parse(msgsA[0].content.slice(4)) as EncryptedPayload).version).toBe('v2-aes-gcm');

    // Verify round-trip decryption for User A
    const decryptedA = await decryptEntryDocument('entry-a-1', writeA!.data, userA);
    expect(decryptedA.title).toBe(entryA.title);
    expect(decryptedA.initialThought).toBe(entryA.initialThought);
    expect(decryptedA.location).toBe(entryA.location);
    expect(decryptedA.summary).toBe(entryA.summary);
    expect(decryptedA.mood).toBe(entryA.mood);
    expect(decryptedA.tags).toEqual(entryA.tags);
    expect(decryptedA.messages[0].content).toBe(entryA.messages[0].content);

    // Verify updateEntryMessages also encrypts summary and messages
    await updateEntryMessages(userA, 'entry-a-1', entryA.messages, 'Updated encrypted summary');
    const updateA = recordedUpdateDocs[recordedUpdateDocs.length - 1];
    expect(typeof updateA.data.summary).toBe('string');
    expect((updateA.data.summary as string).startsWith('ENC:')).toBe(true);

    // Sign out User A -> must clear key
    clearEncryptionKey();
    expect(hasEncryptionKey(userA)).toBe(false);
    await expect(saveJournalEntry(userA, entryA)).rejects.toThrow(/ENCRYPTION_KEY_LOCKED/);

    // Setup User B -> must not reuse User A's key
    await setupUserPassphrase(userB, 'BobCompletelyDifferentPass!2026');
    expect(hasEncryptionKey(userA)).toBe(false);
    expect(hasEncryptionKey(userB)).toBe(true);

    // Saving for User A while User B is active must fail closed
    await expect(saveJournalEntry(userA, entryA)).rejects.toThrow(/ENCRYPTION_KEY_LOCKED/);

    const entryB = makeEntry(userB, 'entry-b-1');
    await saveJournalEntry(userB, entryB);
    const writeB = recordedSetDocs.find((w) => w.path === `users/${userB}/entries/entry-b-1`);
    expect(writeB).toBeDefined();

    // Exact verification check from acceptance criteria:
    // Deterministic key derived from userA + STATIC_APP_SECRET must NOT decrypt User A or User B
    const enc = new TextEncoder();
    const saltBuf = await crypto.subtle.digest(
      'SHA-256',
      enc.encode(userA + 'ai-studio-journal-secure-salt-v1')
    );
    const km = await crypto.subtle.importKey(
      'raw',
      enc.encode(userA),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    const keyA = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: new Uint8Array(saltBuf), iterations: 100000, hash: 'SHA-256' },
      km,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );

    const payloadA = JSON.parse((writeA!.data.initialThought as string).slice(4)) as EncryptedPayload;
    const payloadB = JSON.parse((writeB!.data.initialThought as string).slice(4)) as EncryptedPayload;

    await expect(decryptText(payloadA.ciphertext, payloadA.iv, keyA)).rejects.toThrow();
    await expect(decryptText(payloadB.ciphertext, payloadB.iv, keyA)).rejects.toThrow();

    expect((writeA!.data.summary as string).startsWith('ENC:')).toBe(true);
    expect(typeof writeA!.data.tags).toBe('string');
    expect((writeA!.data.tags as string).startsWith('ENC:')).toBe(true);
  });

  it('supports returning session unlock, wrong passphrase rejection, and recovery key unlock', async () => {
    const userId = 'user-recover-test';
    const passphrase = 'MyReturningPassphrase#99';
    const { recoveryKey } = await setupUserPassphrase(userId, passphrase);

    const entry = makeEntry(userId, 'entry-r-1');
    await saveJournalEntry(userId, entry);
    const stored = firestoreStore.get(`users/${userId}/entries/entry-r-1`)!;

    // Simulate sign-out / fresh browser session
    clearEncryptionKey();
    expect(hasEncryptionKey(userId)).toBe(false);

    // Wrong passphrase must reject and keep vault locked
    await expect(unlockUserPassphrase(userId, 'WrongPassphrase!')).rejects.toThrow(
      /INVALID_PASSPHRASE/
    );
    expect(hasEncryptionKey(userId)).toBe(false);

    // Correct passphrase unlocks and decrypts
    await unlockUserPassphrase(userId, passphrase);
    expect(hasEncryptionKey(userId)).toBe(true);
    const dec1 = await decryptEntryDocument('entry-r-1', stored, userId);
    expect(dec1.initialThought).toBe(entry.initialThought);

    // Simulate forgetting passphrase -> recover with recovery key
    clearEncryptionKey();
    await expect(recoverWithRecoveryKey(userId, 'WF-0000-0000-0000-0000-0000-0000-0000-0000')).rejects.toThrow(
      /INVALID_RECOVERY_KEY/
    );
    await recoverWithRecoveryKey(userId, recoveryKey);
    expect(hasEncryptionKey(userId)).toBe(true);
    const dec2 = await decryptEntryDocument('entry-r-1', stored, userId);
    expect(dec2.summary).toBe(entry.summary);
    expect(dec2.tags).toEqual(entry.tags);
  });

  it('migrates legacy v1-aes-gcm entries and plaintext summary/tags once to v2-aes-gcm', async () => {
    const userId = 'user-legacy-v1';

    // Craft a legacy v1 entry encrypted with the old deterministic key
    const enc = new TextEncoder();
    const saltBuf = await crypto.subtle.digest(
      'SHA-256',
      enc.encode(userId + 'ai-studio-journal-secure-salt-v1')
    );
    const km = await crypto.subtle.importKey(
      'raw',
      enc.encode(userId),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    const legacyEncKey = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: new Uint8Array(saltBuf), iterations: 100000, hash: 'SHA-256' },
      km,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );

    const encV1 = async (text: string) => {
      const payload = await encryptText(text, legacyEncKey);
      return `ENC:${JSON.stringify({ ...payload, version: 'v1-aes-gcm' })}`;
    };

    const legacyDoc: Record<string, unknown> = {
      id: 'legacy-1',
      userId,
      title: await encV1('Old V1 Title'),
      initialThought: await encV1('Old V1 Thought'),
      location: await encV1('Seattle, WA'),
      summary: 'Old plaintext summary',
      mood: 'grateful',
      tags: ['old-tag-1', 'old-tag-2'],
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: await encV1('Old V1 message'),
          timestamp: 1700000000000,
        },
      ],
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    };
    firestoreStore.set(`users/${userId}/entries/legacy-1`, legacyDoc);

    // First-time passphrase setup triggers one-time v1-to-v2 migration
    const { migratedCount } = await setupUserPassphrase(userId, 'NewZeroKnowledgePass!2026');
    expect(migratedCount).toBe(1);

    const migratedDoc = firestoreStore.get(`users/${userId}/entries/legacy-1`)!;
    expect((migratedDoc.title as string).startsWith('ENC:')).toBe(true);
    expect((JSON.parse((migratedDoc.title as string).slice(4)) as EncryptedPayload).version).toBe('v2-aes-gcm');
    expect((migratedDoc.summary as string).startsWith('ENC:')).toBe(true);
    expect(typeof migratedDoc.mood).toBe('string');
    expect((migratedDoc.mood as string).startsWith('ENC:')).toBe(true);
    expect((JSON.parse((migratedDoc.mood as string).slice(4)) as EncryptedPayload).version).toBe('v2-aes-gcm');
    expect(typeof migratedDoc.tags).toBe('string');
    expect((migratedDoc.tags as string).startsWith('ENC:')).toBe(true);

    // Decrypting with new v2 key succeeds and preserves all original plaintext
    const decrypted = await decryptEntryDocument('legacy-1', migratedDoc, userId);
    expect(decrypted.title).toBe('Old V1 Title');
    expect(decrypted.initialThought).toBe('Old V1 Thought');
    expect(decrypted.location).toBe('Seattle, WA');
    expect(decrypted.summary).toBe('Old plaintext summary');
    expect(decrypted.mood).toBe('grateful');
    expect(decrypted.tags).toEqual(['old-tag-1', 'old-tag-2']);
    expect(decrypted.messages[0].content).toBe('Old V1 message');

    // Old deterministic v1 key can no longer decrypt the migrated entry
    const migratedThoughtPayload = JSON.parse(
      (migratedDoc.initialThought as string).slice(4)
    ) as EncryptedPayload;
    await expect(
      decryptText(migratedThoughtPayload.ciphertext, migratedThoughtPayload.iv, legacyEncKey)
    ).rejects.toThrow();

    // Running migration a second time is a no-op
    const secondRun = await migrateEntryDataV1ToV2(userId, migratedDoc, legacyEncKey);
    expect(secondRun.migrated).toBe(false);
  });

  it('keeps guest mode local-only without interfering with authenticated zero-knowledge isolation', async () => {
    const guestId = 'guest_abc123';
    const guestEntry = makeEntry(guestId, 'guest-entry-1');

    // Guest save succeeds locally without any authenticated encryption key
    await saveJournalEntry(guestId, guestEntry);
    expect(recordedSetDocs.length).toBe(0);
    expect(memoryStorage.get(`reflect_entries_${guestId}`)).toBeDefined();

    // Authenticated user still fails closed until unlocked
    await expect(saveJournalEntry('real-user-1', makeEntry('real-user-1', 'e1'))).rejects.toThrow(
      /ENCRYPTION_KEY_LOCKED/
    );
  });

  it('decrypts legacy unencrypted mood values cleanly and falls back safely when mood decryption fails', async () => {
    const userId = 'user-legacy-mood-read';
    await setupUserPassphrase(userId, 'MoodCompatPass!2026');

    // Legacy document with unencrypted plaintext mood
    const legacyPlaintextDoc: Record<string, unknown> = {
      id: 'legacy-mood-1',
      userId,
      title: await encryptString('Legacy Mood Entry', userId),
      initialThought: await encryptString('Checking mood compatibility', userId),
      summary: 'Plaintext legacy summary',
      mood: 'stressed',
      tags: ['work'],
      messages: [],
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    };

    const decryptedLegacy = await decryptEntryDocument('legacy-mood-1', legacyPlaintextDoc, userId);
    expect(decryptedLegacy.mood).toBe('stressed');

    // Corrupted encrypted mood falls back to 'thoughtful' rather than '[[Decryption Failed]]'
    const corruptedMoodDoc: Record<string, unknown> = {
      ...legacyPlaintextDoc,
      id: 'corrupted-mood-1',
      mood: 'ENC:{"ciphertext":"invalid","iv":"invalid","version":"v2-aes-gcm"}',
    };
    const decryptedCorrupted = await decryptEntryDocument('corrupted-mood-1', corruptedMoodDoc, userId);
    expect(decryptedCorrupted.mood).toBe('thoughtful');
  });

  it('creates v3 envelope vaults and supports atomic passphrase change, recovery reset, and key rotation without re-encrypting entries', async () => {
    const userId = 'user-v3-envelope';
    const initialPass = 'InitialV3Pass!2026';
    const { recoveryKey: initialRecoveryKey } = await setupUserPassphrase(userId, initialPass);

    const meta = await getUserEncryptionMetadata(userId);
    expect(meta).not.toBeNull();
    expect(meta!.version).toBe(3);
    expect(meta!.wrappedDek).toBeDefined();
    expect(meta!.recoveryWrappedDek).toBeDefined();
    expect(meta!.salt).not.toBe(meta!.recoverySalt);
    expect(JSON.stringify(meta)).not.toContain(initialPass);
    expect(JSON.stringify(meta)).not.toContain(initialRecoveryKey);

    const entry = makeEntry(userId, 'entry-v3-1');
    await saveJournalEntry(userId, entry);
    const originalStoredEntry = { ...firestoreStore.get(`users/${userId}/entries/entry-v3-1`)! };

    // 1. Change passphrase -> updates ONLY encryption metadata, 0 entry writes / 0 batch commits
    const setDocsBeforeChange = recordedSetDocs.length;
    const batchesBeforeChange = recordedBatchCommits.length;
    const nextPass = 'RotatedV3Pass!2027';
    const changeResult = await changeUserPassphrase(userId, initialPass, nextPass);
    expect(changeResult.upgradedFromV2).toBe(false);
    expect(recordedBatchCommits.length).toBe(batchesBeforeChange);

    const changeWrites = recordedSetDocs.slice(setDocsBeforeChange);
    expect(changeWrites).toHaveLength(1);
    expect(changeWrites[0].path).toBe(`users/${userId}/settings/encryption`);

    // Old passphrase fails, new passphrase unlocks and decrypts untouched entry
    clearEncryptionKey();
    await expect(unlockUserPassphrase(userId, initialPass)).rejects.toThrow(/INVALID_PASSPHRASE/);
    await unlockUserPassphrase(userId, nextPass);
    const decAfterChange = await decryptEntryDocument(
      'entry-v3-1',
      firestoreStore.get(`users/${userId}/entries/entry-v3-1`)!,
      userId
    );
    expect(decAfterChange.initialThought).toBe(entry.initialThought);
    expect(firestoreStore.get(`users/${userId}/entries/entry-v3-1`)).toEqual(originalStoredEntry);

    // 2. Rotate recovery key -> updates ONLY encryption metadata, 0 entry rewrites
    const setDocsBeforeRotate = recordedSetDocs.length;
    const rotateResult = await rotateUserRecoveryKey(userId, nextPass);
    expect(rotateResult.upgradedFromV2).toBe(false);
    expect(rotateResult.recoveryKey).toMatch(/^WF-/);
    expect(rotateResult.recoveryKey).not.toBe(initialRecoveryKey);
    expect(recordedSetDocs.slice(setDocsBeforeRotate)).toHaveLength(1);
    expect(recordedSetDocs[recordedSetDocs.length - 1].path).toBe(
      `users/${userId}/settings/encryption`
    );

    // Old recovery key fails, new recovery key recovers
    clearEncryptionKey();
    await expect(recoverWithRecoveryKey(userId, initialRecoveryKey)).rejects.toThrow(
      /INVALID_RECOVERY_KEY/
    );
    await recoverWithRecoveryKey(userId, rotateResult.recoveryKey);
    expect(hasEncryptionKey(userId)).toBe(true);

    // 3. Post-recovery passphrase reset -> updates ONLY encryption metadata and rotates recovery key
    const setDocsBeforeReset = recordedSetDocs.length;
    const finalPass = 'PostRecoveryPass!2028';
    const resetResult = await resetPassphraseWithRecoveryKey(
      userId,
      rotateResult.recoveryKey,
      finalPass
    );
    expect(resetResult.upgradedFromV2).toBe(false);
    expect(resetResult.recoveryKey).toMatch(/^WF-/);
    expect(resetResult.recoveryKey).not.toBe(rotateResult.recoveryKey);
    expect(recordedSetDocs.slice(setDocsBeforeReset)).toHaveLength(1);
    expect(recordedBatchCommits.length).toBe(batchesBeforeChange);

    clearEncryptionKey();
    await expect(recoverWithRecoveryKey(userId, rotateResult.recoveryKey)).rejects.toThrow(
      /INVALID_RECOVERY_KEY/
    );
    await unlockUserPassphrase(userId, finalPass);
    const decAfterReset = await decryptEntryDocument(
      'entry-v3-1',
      firestoreStore.get(`users/${userId}/entries/entry-v3-1`)!,
      userId
    );
    expect(decAfterReset.title).toBe(entry.title);
    expect(decAfterReset.tags).toEqual(entry.tags);
  }, 20_000);

  it('supports legacy v2 vaults and transparently upgrades v2 to v3 on passphrase reset', async () => {
    const userId = 'user-v2-upgrade';
    const oldPass = 'LegacyV2Pass!2025';
    const salt = generateRandomBytes(SALT_BYTE_LENGTH);
    const recoveryKey = generateRecoveryKey();
    const recoverySalt = generateRandomBytes(SALT_BYTE_LENGTH);

    const oldV2Key = await deriveKeyFromPassphrase(oldPass, salt, PBKDF2_ITERATIONS);
    const verifier = await createKeyVerifier(oldV2Key);
    const recoveryKek = await deriveKeyFromPassphrase(
      normalizeRecoveryKey(recoveryKey),
      recoverySalt,
      PBKDF2_ITERATIONS
    );
    const recoveryPayload = await encryptText(oldPass, recoveryKek);

    const v2Meta: UserEncryptionMetadata = {
      version: 2,
      kdf: 'PBKDF2-SHA256',
      iterations: PBKDF2_ITERATIONS,
      salt: bufferToBase64(salt),
      verifier,
      recoverySalt: bufferToBase64(recoverySalt),
      recoveryPayload,
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
      migratedFromV1At: 1700000000000,
    };
    firestoreStore.set(`users/${userId}/settings/encryption`, v2Meta as unknown as Record<string, unknown>);

    // Unlock v2 vault and save an entry
    const unlockV2 = await unlockUserPassphrase(userId, oldPass);
    expect(unlockV2.version).toBe(2);
    const entry = makeEntry(userId, 'v2-entry-1');
    await saveJournalEntry(userId, entry);

    // Reset passphrase with recovery key -> transparently upgrades v2 to v3
    clearEncryptionKey();
    const reset = await resetPassphraseWithRecoveryKey(userId, recoveryKey, 'UpgradedV3Pass!2026');
    expect(reset.upgradedFromV2).toBe(true);
    expect(reset.recoveryKey).toMatch(/^WF-/);
    expect(recordedBatchCommits.length).toBe(1);

    const upgradedMeta = await getUserEncryptionMetadata(userId);
    expect(upgradedMeta?.version).toBe(3);
    expect(upgradedMeta?.wrappedDek).toBeDefined();
    expect(upgradedMeta?.recoveryWrappedDek).toBeDefined();

    // New passphrase unlocks v3 vault and decrypts upgraded entry
    clearEncryptionKey();
    const unlockV3 = await unlockUserPassphrase(userId, 'UpgradedV3Pass!2026');
    expect(unlockV3.version).toBe(3);
    const decrypted = await decryptEntryDocument(
      'v2-entry-1',
      firestoreStore.get(`users/${userId}/entries/v2-entry-1`)!,
      userId
    );
    expect(decrypted.title).toBe(entry.title);
    expect(decrypted.initialThought).toBe(entry.initialThought);
    expect(decrypted.tags).toEqual(entry.tags);
  });

  it('caches public metadata per userId for offline unlock and isolates accounts without cache', async () => {
    const userId = 'user-offline-cache';
    const passphrase = 'OfflineVaultPass!2026';
    await setupUserPassphrase(userId, passphrase);

    const cached = getCachedEncryptionMetadata(userId);
    expect(cached).not.toBeNull();
    expect(cached!.version).toBe(3);
    expect(JSON.stringify(cached)).not.toContain(passphrase);

    // Simulate reload while offline
    clearEncryptionKey();
    failGetDocOffline = true;

    const metaResult = await getUserEncryptionMetadataWithSource(userId);
    expect(metaResult.source).toBe('cache');
    expect(metaResult.metadata?.version).toBe(3);

    const unlockRes = await unlockUserPassphrase(userId, passphrase);
    expect(unlockRes.offline).toBe(true);
    expect(hasEncryptionKey(userId)).toBe(true);

    // A different account with no cached metadata must fail cleanly when offline
    await expect(getUserEncryptionMetadataWithSource('user-no-cache')).rejects.toThrow(
      /Firestore client is offline/
    );

    clearCachedEncryptionMetadata(userId);
    expect(getCachedEncryptionMetadata(userId)).toBeNull();
  });

  it('executes both 600,000-iteration PBKDF2 derivations concurrently in setupUserPassphrase', async () => {
    const realDeriveKey = window.crypto.subtle.deriveKey.bind(window.crypto.subtle);
    let inFlight = 0;
    let maxConcurrent = 0;

    const deriveSpy = vi
      .spyOn(window.crypto.subtle, 'deriveKey')
      .mockImplementation(async (...args) => {
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        try {
          return await realDeriveKey(...args);
        } finally {
          inFlight -= 1;
        }
      });

    try {
      await setupUserPassphrase('user-parallel-kdf', 'ParallelKdfPass!2026');
      expect(deriveSpy).toHaveBeenCalledTimes(2);
      expect(maxConcurrent).toBeGreaterThanOrEqual(2);
    } finally {
      deriveSpy.mockRestore();
    }
  });

  it('batches and parallelizes legacy v1 migration (<=1 batch for 50 entries, multi-chunk batching, and failure-safe retry)', async () => {
    const userId = 'user-batch-migration';
    const { recoveryKey: _rk } = await setupUserPassphrase(userId, 'BatchMigrationPass!2026');
    void _rk;
    const meta = await getUserEncryptionMetadata(userId);
    expect(meta).not.toBeNull();

    // Build ephemeral v1 key to seed 50 legacy v1 entries
    const enc = new TextEncoder();
    const saltBuf = await crypto.subtle.digest(
      'SHA-256',
      enc.encode(userId + 'ai-studio-journal-secure-salt-v1')
    );
    const km = await crypto.subtle.importKey('raw', enc.encode(userId), { name: 'PBKDF2' }, false, [
      'deriveKey',
    ]);
    const legacyEncKey = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: new Uint8Array(saltBuf), iterations: 100_000, hash: 'SHA-256' },
      km,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );

    const encV1 = async (text: string) => {
      const payload = await encryptText(text, legacyEncKey);
      return `ENC:${JSON.stringify({ ...payload, version: 'v1-aes-gcm' })}`;
    };

    for (let i = 0; i < 50; i++) {
      firestoreStore.set(`users/${userId}/entries/legacy-batch-${i}`, {
        id: `legacy-batch-${i}`,
        userId,
        title: await encV1(`Legacy Title ${i}`),
        initialThought: await encV1(`Legacy Thought ${i}`),
        summary: `Plaintext summary ${i}`,
        mood: 'thoughtful',
        tags: ['legacy'],
        messages: [
          {
            id: `m-${i}`,
            role: 'user',
            content: await encV1(`Legacy msg ${i}`),
            timestamp: 1700000000000 + i,
          },
        ],
        createdAt: 1700000000000 + i,
        updatedAt: 1700000000000 + i,
      });
    }

    // Clear migratedFromV1At so unlock triggers migration
    const metaRefPath = `users/${userId}/settings/encryption`;
    const storedMeta = { ...firestoreStore.get(metaRefPath)! };
    delete storedMeta.migratedFromV1At;
    firestoreStore.set(metaRefPath, storedMeta);

    // 1. Simulate batch commit failure -> migratedFromV1At must stay unset
    failNextBatchCommit = true;
    clearEncryptionKey();
    await unlockUserPassphrase(userId, 'BatchMigrationPass!2026');
    expect(firestoreStore.get(metaRefPath)?.migratedFromV1At).toBeUndefined();

    // 2. Retry unlock -> migrates all 50 legacy entries in at most 1 writeBatch commit (0 per-entry setDoc)
    const entrySetDocsBefore = recordedSetDocs.filter((w) => w.path.includes('/entries/')).length;
    recordedBatchCommits.length = 0;
    clearEncryptionKey();
    const retryRes = await unlockUserPassphrase(userId, 'BatchMigrationPass!2026');
    expect(retryRes.migratedCount).toBe(50);
    expect(recordedBatchCommits.length).toBe(1);
    expect(recordedBatchCommits[0]).toHaveLength(50);
    expect(recordedSetDocs.filter((w) => w.path.includes('/entries/')).length).toBe(
      entrySetDocsBefore
    );
    expect(firestoreStore.get(metaRefPath)?.migratedFromV1At).toBeTypeOf('number');

    // Verify decrypted values match and old v1 key cannot decrypt
    const migratedSample = firestoreStore.get(`users/${userId}/entries/legacy-batch-49`)!;
    const decSample = await decryptEntryDocument('legacy-batch-49', migratedSample, userId);
    expect(decSample.title).toBe('Legacy Title 49');
    expect(decSample.summary).toBe('Plaintext summary 49');
    expect(decSample.tags).toEqual(['legacy']);
    const samplePayload = JSON.parse((migratedSample.title as string).slice(4)) as EncryptedPayload;
    await expect(
      decryptText(samplePayload.ciphertext, samplePayload.iv, legacyEncKey)
    ).rejects.toThrow();

    // 3. Multi-chunk batching test: 25 entries with maxBatchOps=10 -> 3 batch commits, idempotent on 2nd run
    const userIdMulti = 'user-multi-chunk';
    for (let i = 0; i < 25; i++) {
      firestoreStore.set(`users/${userIdMulti}/entries/chunk-${i}`, {
        id: `chunk-${i}`,
        userId: userIdMulti,
        title: `Plain title ${i}`,
        summary: `Plain summary ${i}`,
        mood: 'grateful',
        tags: ['chunk'],
        messages: [],
        createdAt: 1700000000000 + i,
        updatedAt: 1700000000000 + i,
      });
    }
    const targetKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    recordedBatchCommits.length = 0;
    const chunkRes = await migrateUserV1EntriesToV2(userIdMulti, targetKey, {
      maxBatchOps: 10,
      concurrency: 5,
    });
    expect(chunkRes.migratedCount).toBe(25);
    expect(recordedBatchCommits.length).toBe(3);
    expect(recordedBatchCommits.map((b) => b.length)).toEqual([10, 10, 5]);

    // Idempotent second run
    recordedBatchCommits.length = 0;
    const secondChunkRes = await migrateUserV1EntriesToV2(userIdMulti, targetKey, {
      maxBatchOps: 10,
    });
    expect(secondChunkRes.migratedCount).toBe(0);
    expect(recordedBatchCommits.length).toBe(0);
  });
});
