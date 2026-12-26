import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { JournalEntry } from '@/types/journal';

// Polyfill window and localStorage in Node/Vitest environment
const memoryStorage = new Map<string, string>();
let failNextSetItemWithQuota = false;

const localStorageMock = {
  getItem: (key: string) => memoryStorage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (failNextSetItemWithQuota && key.startsWith('reflect_entry_')) {
      failNextSetItemWithQuota = false;
      const err = new Error('QuotaExceededError: Storage quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    }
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
  (globalThis as unknown as { localStorage: typeof localStorageMock }).localStorage =
    localStorageMock;
}

let activeOnSnapshotError: ((error: Error) => void | Promise<void>) | null = null;

vi.mock('@/lib/firebase', () => ({
  db: { __mockDb: true },
  auth: { currentUser: { uid: 'lru-user' } },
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
  setDoc: vi.fn(async () => {}),
  getDoc: vi.fn(async () => ({ exists: () => false, data: () => undefined })),
  getDocs: vi.fn(async () => ({ empty: true, docs: [] })),
  updateDoc: vi.fn(async () => {}),
  deleteDoc: vi.fn(async () => {}),
  writeBatch: vi.fn(() => ({ set: vi.fn(), commit: vi.fn(async () => {}) })),
  orderBy: vi.fn(),
  limit: vi.fn(),
  startAfter: vi.fn(),
  query: vi.fn((ref) => ref),
  onSnapshot: (
    _q: unknown,
    _onNext: unknown,
    onError: (error: Error) => void | Promise<void>
  ) => {
    activeOnSnapshotError = onError;
    return vi.fn();
  },
}));

import {
  clearEncryptionKey,
  decryptEntryDocument,
  encryptString,
  encryptTags,
  MAX_LOCAL_MIRROR_ENTRIES,
  saveJournalEntry,
  setEncryptionKey,
  subscribeToUserEntries,
} from '@/lib/journal-service';
import { PassphraseGate } from '@/components/PassphraseGate';
import { VaultSecurityModal, VaultSettingsModal } from '@/components/VaultSecurityModal';

async function generateTestKey(): Promise<CryptoKey> {
  return globalThis.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function makeEntry(userId: string, id: string, updatedAt: number): JournalEntry {
  return {
    id,
    userId,
    title: `Reflection ${id}`,
    initialThought: `Thought for ${id}`,
    summary: `Summary for ${id}`,
    mood: 'thoughtful',
    tags: ['daily', 'clarity'],
    location: 'San Francisco, CA',
    messages: [
      {
        id: `m-${id}`,
        role: 'user',
        content: `Message content for ${id}`,
        timestamp: updatedAt,
        mode: 'reflect',
      },
    ],
    createdAt: updatedAt - 1000,
    updatedAt,
    isFinalized: true,
  };
}

describe('Bounded Per-Entry LRU localStorage Mirror, Offline Fallback & UI Accessibility', () => {
  const userId = 'lru-user';

  beforeEach(async () => {
    memoryStorage.clear();
    failNextSetItemWithQuota = false;
    activeOnSnapshotError = null;
    clearEncryptionKey();
    setEncryptionKey(userId, await generateTestKey());
  });

  it('caps authenticated local mirror at MAX_LOCAL_MIRROR_ENTRIES (30) and evicts oldest per-entry keys', async () => {
    expect(MAX_LOCAL_MIRROR_ENTRIES).toBe(30);

    const nowSpy = vi.spyOn(Date, 'now');
    try {
      for (let i = 1; i <= 35; i++) {
        nowSpy.mockReturnValue(1700000000000 + i * 1000);
        await saveJournalEntry(userId, makeEntry(userId, `entry-${i}`, 1700000000000 + i * 1000));
      }
    } finally {
      nowSpy.mockRestore();
    }

    // Legacy monolithic key must NOT be written for authenticated users
    expect(memoryStorage.get(`reflect_entries_${userId}`)).toBeUndefined();

    const index = JSON.parse(memoryStorage.get(`reflect_entries_index_${userId}`) || '[]') as Array<{
      id: string;
      updatedAt: number;
    }>;
    expect(index).toHaveLength(30);
    // Newest entry is first, oldest kept is entry-6
    expect(index[0].id).toBe('entry-35');
    expect(index[29].id).toBe('entry-6');

    // Oldest 5 entries (1..5) must have been evicted
    for (let i = 1; i <= 5; i++) {
      expect(memoryStorage.get(`reflect_entry_${userId}_entry-${i}`)).toBeUndefined();
    }
    // Newest 30 entries (6..35) must exist and contain encrypted ciphertext
    for (let i = 6; i <= 35; i++) {
      const raw = memoryStorage.get(`reflect_entry_${userId}_entry-${i}`);
      expect(raw).toBeDefined();
      expect(raw).toContain('ENC:');
    }
  });

  it('retries with LRU eviction when localStorage.setItem throws QuotaExceededError', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    try {
      for (let i = 1; i <= 5; i++) {
        nowSpy.mockReturnValue(1700000000000 + i * 1000);
        await saveJournalEntry(userId, makeEntry(userId, `q-${i}`, 1700000000000 + i * 1000));
      }

      failNextSetItemWithQuota = true;
      nowSpy.mockReturnValue(1700000010000);
      await saveJournalEntry(userId, makeEntry(userId, 'q-new', 1700000010000));
    } finally {
      nowSpy.mockRestore();
    }

    // New entry succeeded after evicting oldest entry q-1
    expect(memoryStorage.get(`reflect_entry_${userId}_q-new`)).toBeDefined();
    expect(memoryStorage.get(`reflect_entry_${userId}_q-1`)).toBeUndefined();
    const index = JSON.parse(memoryStorage.get(`reflect_entries_index_${userId}`) || '[]') as Array<{
      id: string;
    }>;
    expect(index.map((r) => r.id)).toContain('q-new');
    expect(index.map((r) => r.id)).not.toContain('q-1');
  });

  it('lazily migrates legacy reflect_entries_${userId} array and bounds offline fallback decryption to pageSize', async () => {
    // Seed a legacy monolithic array with 15 encrypted entries
    const legacyArray: Record<string, unknown>[] = [];
    for (let i = 1; i <= 15; i++) {
      legacyArray.push({
        id: `legacy-${i}`,
        userId,
        title: await encryptString(`Legacy Title ${i}`, userId),
        initialThought: await encryptString(`Legacy Thought ${i}`, userId),
        summary: await encryptString(`Legacy Summary ${i}`, userId),
        mood: await encryptString('grateful', userId),
        tags: await encryptTags(['offline'], userId),
        messages: [],
        createdAt: 1700000000000 + i * 1000,
        updatedAt: 1700000000000 + i * 1000,
        isFinalized: true,
      });
    }
    memoryStorage.set(`reflect_entries_${userId}`, JSON.stringify(legacyArray));

    const onData = vi.fn();
    const onError = vi.fn();
    const unsub = subscribeToUserEntries(userId, onData, onError, { pageSize: 5 });

    await activeOnSnapshotError!(new Error('Offline fallback test'));

    // Legacy monolithic key must be removed after lazy migration
    expect(memoryStorage.get(`reflect_entries_${userId}`)).toBeUndefined();
    expect(memoryStorage.get(`reflect_entries_index_${userId}`)).toBeDefined();

    // Only pageSize (5) newest entries are decrypted and returned in desc order
    expect(onData).toHaveBeenCalledTimes(1);
    const returned = onData.mock.calls[0][0] as JournalEntry[];
    expect(returned).toHaveLength(5);
    expect(returned.map((e) => e.id)).toEqual([
      'legacy-15',
      'legacy-14',
      'legacy-13',
      'legacy-12',
      'legacy-11',
    ]);
    expect(returned[0].title).toBe('Legacy Title 15');
    unsub();
  });

  it('decrypts 100 encrypted entries in parallel well within performance target', async () => {
    const encryptedDocs = await Promise.all(
      Array.from({ length: 100 }, async (_, idx) => ({
        id: `perf-${idx}`,
        data: {
          id: `perf-${idx}`,
          userId,
          title: await encryptString(`Perf Entry ${idx}`, userId),
          initialThought: await encryptString(`Thought content ${idx}`, userId),
          location: await encryptString('San Francisco, CA', userId),
          summary: await encryptString(`Summary ${idx}`, userId),
          mood: await encryptString('thoughtful', userId),
          tags: await encryptTags(['perf', 'journal'], userId),
          messages: [
            {
              id: `m-${idx}`,
              role: 'user',
              content: await encryptString(`Message ${idx}`, userId),
              timestamp: 1700000000000 + idx,
            },
          ],
          createdAt: 1700000000000 + idx,
          updatedAt: 1700000000000 + idx,
          isFinalized: true,
        } as Record<string, unknown>,
      }))
    );

    const start = performance.now();
    const decrypted = await Promise.all(
      encryptedDocs.map((item) => decryptEntryDocument(item.id, item.data, userId))
    );
    const elapsedMs = performance.now() - start;

    expect(decrypted).toHaveLength(100);
    expect(decrypted[0].title).toBe('Perf Entry 0');
    expect(decrypted[99].title).toBe('Perf Entry 99');
    expect(elapsedMs).toBeLessThan(200);
  });

  it('renders PassphraseGate with accessible polite status region, plain-language copy, and post-recovery reset controls', () => {
    const html = renderToStaticMarkup(
      <PassphraseGate
        user={{
          uid: 'user-ui-1',
          email: 'alex.morgan@gmail.com',
          displayName: 'Alex Morgan',
          photoURL: null,
          isAnonymous: false,
        }}
        onUnlocked={() => {}}
        onSignOut={() => {}}
      />
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Checking your private vault...');
    expect(html).not.toContain('Firestore');
    expect(html).not.toContain('Web Crypto API');
    expect(html).not.toContain('256-bit');

    // Verify source includes Step 2 of 3 reset-passphrase flow, offline banner, and error retry
    const gateSource = readFileSync(
      resolve(process.cwd(), 'components/PassphraseGate.tsx'),
      'utf8'
    );
    expect(gateSource).toContain('Step 2 of 3 · Reset passphrase');
    expect(gateSource).toContain('Set a new passphrase');
    expect(gateSource).toContain('Save new passphrase &amp; continue');
    expect(gateSource).toContain('id="retry-vault-check-btn"');
    expect(gateSource).toContain('id="offline-unlock-notice"');
    expect(gateSource).toContain('resetPassphraseWithRecoveryKey');
  });

  it('exports VaultSecurityModal cleanly using ModalDialog primitive with passphrase, recovery rotation, and lock controls', () => {
    expect(VaultSettingsModal).toBe(VaultSecurityModal);

    const modalSource = readFileSync(
      resolve(process.cwd(), 'components/VaultSecurityModal.tsx'),
      'utf8'
    );
    expect(modalSource).toContain("from '@/components/ui/ModalDialog'");
    expect(modalSource).toContain('changeUserPassphrase');
    expect(modalSource).toContain('rotateUserRecoveryKey');
    expect(modalSource).toContain('clearEncryptionKey');
    expect(modalSource).toContain('Lock vault now');
  });
});
