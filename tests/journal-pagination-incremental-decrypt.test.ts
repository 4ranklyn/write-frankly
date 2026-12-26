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

type MockDocSnapshot = {
  id: string;
  data: () => Record<string, unknown>;
};

type MockDocChange = {
  type: 'added' | 'modified' | 'removed';
  doc: MockDocSnapshot;
};

type MockQuerySnapshot = {
  docs: MockDocSnapshot[];
  docChanges: () => MockDocChange[];
};

const recordedQueries: Array<{ ref: unknown; constraints: unknown[] }> = [];
let activeOnSnapshotNext: ((snapshot: MockQuerySnapshot) => void | Promise<void>) | null = null;
let activeOnSnapshotError: ((error: Error) => void | Promise<void>) | null = null;
const mockUnsubscribe = vi.fn();
const mockGetDocs = vi.fn();

vi.mock('@/lib/firebase', () => ({
  db: { __mockDb: true },
  auth: { currentUser: { uid: 'perf-user' } },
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
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  updateDoc: vi.fn(async () => {}),
  deleteDoc: vi.fn(async () => {}),
  writeBatch: vi.fn(() => ({ set: vi.fn(), commit: vi.fn(async () => {}) })),
  orderBy: (field: string, direction?: string) => ({ __constraint: 'orderBy', field, direction }),
  limit: (count: number) => ({ __constraint: 'limit', count }),
  startAfter: (cursor: unknown) => ({ __constraint: 'startAfter', cursor }),
  query: (ref: unknown, ...constraints: unknown[]) => {
    const qObj = { __type: 'query', ref, constraints };
    recordedQueries.push({ ref, constraints });
    return qObj;
  },
  onSnapshot: (
    _q: unknown,
    onNext: (snapshot: MockQuerySnapshot) => void | Promise<void>,
    onError: (error: Error) => void | Promise<void>
  ) => {
    activeOnSnapshotNext = onNext;
    activeOnSnapshotError = onError;
    return mockUnsubscribe;
  },
}));

import {
  clearEncryptionKey,
  decryptEntryDocument,
  DEFAULT_ENTRIES_PAGE_SIZE,
  encryptString,
  encryptTags,
  fetchOlderUserEntries,
  mergeJournalEntries,
  setEncryptionKey,
  subscribeToUserEntries,
  type JournalEntriesCursor,
  type SubscribeEntriesMeta,
} from '@/lib/journal-service';

async function generateTestKey(): Promise<CryptoKey> {
  return globalThis.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function makeEncryptedDocData(
  userId: string,
  id: string,
  updatedAt: number,
  overrides?: Partial<{
    title: string;
    initialThought: string;
    location: string;
    summary: string;
    mood: JournalEntry['mood'];
    tags: string[];
    messageContent: string;
  }>
): Promise<Record<string, unknown>> {
  const title = overrides?.title ?? `Reflection ${id}`;
  const initialThought = overrides?.initialThought ?? `Thought for ${id}`;
  const location = overrides?.location ?? 'San Francisco, CA';
  const summary = overrides?.summary ?? `Summary for ${id}`;
  const mood = overrides?.mood ?? 'inspired';
  const tags = overrides?.tags ?? ['focus', 'calm'];
  const messageContent = overrides?.messageContent ?? `Message body for ${id}`;

  return {
    id,
    userId,
    title: await encryptString(title, userId),
    initialThought: await encryptString(initialThought, userId),
    location: await encryptString(location, userId),
    summary: await encryptString(summary, userId),
    mood: await encryptString(mood, userId),
    tags: await encryptTags(tags, userId),
    messages: [
      {
        id: `msg-${id}`,
        role: 'user',
        content: await encryptString(messageContent, userId),
        timestamp: updatedAt,
        mode: 'reflect',
      },
    ],
    createdAt: updatedAt - 1000,
    updatedAt,
    isFinalized: true,
  };
}

function makePlainEntry(id: string, updatedAt: number, title = `Title ${id}`): JournalEntry {
  return {
    id,
    userId: 'perf-user',
    title,
    initialThought: `Thought ${id}`,
    summary: '',
    mood: 'thoughtful',
    tags: [],
    messages: [],
    createdAt: updatedAt - 1000,
    updatedAt,
    isFinalized: true,
  };
}

function makeDocSnap(id: string, data: Record<string, unknown>): MockDocSnapshot {
  return { id, data: () => data };
}

describe('Paginated Firestore Query & Incremental Snapshot Decryption', () => {
  const userId = 'perf-user';

  beforeEach(async () => {
    clearEncryptionKey();
    recordedQueries.length = 0;
    activeOnSnapshotNext = null;
    activeOnSnapshotError = null;
    mockUnsubscribe.mockReset();
    mockGetDocs.mockReset();
    memoryStorage.clear();

    const key = await generateTestKey();
    setEncryptionKey(userId, key);
  });

  it('bounds subscribeToUserEntries with orderBy("updatedAt", "desc") and limit(pageSize) defaulting to 30', () => {
    const unsubDefault = subscribeToUserEntries(userId, vi.fn(), vi.fn());
    expect(recordedQueries).toHaveLength(1);
    expect(recordedQueries[0].constraints).toEqual([
      { __constraint: 'orderBy', field: 'updatedAt', direction: 'desc' },
      { __constraint: 'limit', count: DEFAULT_ENTRIES_PAGE_SIZE },
    ]);
    expect(DEFAULT_ENTRIES_PAGE_SIZE).toBe(30);
    unsubDefault();

    const unsubCustom = subscribeToUserEntries(userId, vi.fn(), vi.fn(), { pageSize: 15 });
    expect(recordedQueries).toHaveLength(2);
    expect(recordedQueries[1].constraints).toEqual([
      { __constraint: 'orderBy', field: 'updatedAt', direction: 'desc' },
      { __constraint: 'limit', count: 15 },
    ]);
    unsubCustom();
  });

  it('decrypts all encrypted fields (including mood) concurrently within decryptEntryDocument', async () => {
    const encrypted = await makeEncryptedDocData(userId, 'doc-parallel', 1700000010000, {
      mood: 'grateful',
      title: 'Parallel Check',
      location: 'Tokyo',
    });

    const realDecrypt = globalThis.crypto.subtle.decrypt.bind(globalThis.crypto.subtle);
    const pendingResolvers: Array<() => void> = [];
    let activeCalls = 0;
    let maxConcurrentCalls = 0;

    const decryptSpy = vi
      .spyOn(globalThis.crypto.subtle, 'decrypt')
      .mockImplementation((algorithm, key, data) => {
        activeCalls += 1;
        maxConcurrentCalls = Math.max(maxConcurrentCalls, activeCalls);
        return new Promise((resolve, reject) => {
          pendingResolvers.push(() => {
            realDecrypt(algorithm, key, data)
              .then((res) => {
                activeCalls -= 1;
                resolve(res);
              })
              .catch((err) => {
                activeCalls -= 1;
                reject(err);
              });
          });
        });
      });

    try {
      const promise = decryptEntryDocument('doc-parallel', encrypted, userId);

      // Wait a microtask so all concurrent Promise.all decrypt calls are kicked off
      await Promise.resolve();
      await Promise.resolve();

      // 7 encrypted fields: 1 message + title + initialThought + location + summary + mood + tags
      expect(pendingResolvers.length).toBe(7);
      expect(maxConcurrentCalls).toBe(7);

      // Resolve all pending decryptions
      for (const release of pendingResolvers) {
        release();
      }

      const result = await promise;
      expect(result.id).toBe('doc-parallel');
      expect(result.title).toBe('Parallel Check');
      expect(result.initialThought).toBe('Thought for doc-parallel');
      expect(result.location).toBe('Tokyo');
      expect(result.summary).toBe('Summary for doc-parallel');
      expect(result.mood).toBe('grateful');
      expect(result.tags).toEqual(['focus', 'calm']);
      expect(result.messages[0].content).toBe('Message body for doc-parallel');
    } finally {
      decryptSpy.mockRestore();
    }
  });

  it('decrypts only added/modified docs from snapshot.docChanges() and fails if full re-decryption is reintroduced', async () => {
    const docsData = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        makeEncryptedDocData(userId, `doc-${idx + 1}`, 1700000050000 - idx * 1000)
      )
    );
    const docSnaps = docsData.map((d, idx) => makeDocSnap(`doc-${idx + 1}`, d));

    const emissions: Array<{ entries: JournalEntry[]; meta?: SubscribeEntriesMeta }> = [];
    const decryptSpy = vi.spyOn(globalThis.crypto.subtle, 'decrypt');

    try {
      const unsub = subscribeToUserEntries(
        userId,
        (entries, meta) => {
          emissions.push({ entries, meta });
        },
        vi.fn(),
        { pageSize: 5 }
      );

      // Snapshot 1: initial load of 5 added docs -> 5 docs * 7 encrypted fields = 35 decrypt calls
      await activeOnSnapshotNext!({
        docs: docSnaps,
        docChanges: () => docSnaps.map((doc) => ({ type: 'added', doc })),
      });

      expect(emissions).toHaveLength(1);
      expect(emissions[0].entries.map((e) => e.id)).toEqual([
        'doc-1',
        'doc-2',
        'doc-3',
        'doc-4',
        'doc-5',
      ]);
      expect(emissions[0].meta?.hasMore).toBe(true);
      expect(emissions[0].meta?.lastVisible).toBe(docSnaps[4]);
      const initialDecryptCalls = decryptSpy.mock.calls.length;
      expect(initialDecryptCalls).toBe(35);

      // Snapshot 2: ONLY doc-1 is modified (e.g. autosave) -> MUST decrypt only 1 doc (7 calls), NOT 5 (35 calls)
      decryptSpy.mockClear();
      const updatedDoc1Data = await makeEncryptedDocData(userId, 'doc-1', 1700000099000, {
        title: 'Updated Title',
        mood: 'productive',
      });
      const updatedDoc1Snap = makeDocSnap('doc-1', updatedDoc1Data);
      const nextDocs = [updatedDoc1Snap, ...docSnaps.slice(1)];

      await activeOnSnapshotNext!({
        docs: nextDocs,
        docChanges: () => [{ type: 'modified', doc: updatedDoc1Snap }],
      });

      expect(decryptSpy.mock.calls.length).toBe(7);
      expect(emissions).toHaveLength(2);
      expect(emissions[1].entries[0].title).toBe('Updated Title');
      expect(emissions[1].entries[0].mood).toBe('productive');
      expect(emissions[1].entries.map((e) => e.id)).toEqual([
        'doc-1',
        'doc-2',
        'doc-3',
        'doc-4',
        'doc-5',
      ]);

      // Snapshot 3: doc-3 is removed -> MUST perform 0 decryptions
      decryptSpy.mockClear();
      const remainingDocs = nextDocs.filter((d) => d.id !== 'doc-3');

      await activeOnSnapshotNext!({
        docs: remainingDocs,
        docChanges: () => [{ type: 'removed', doc: docSnaps[2] }],
      });

      expect(decryptSpy.mock.calls.length).toBe(0);
      expect(emissions).toHaveLength(3);
      expect(emissions[2].entries.map((e) => e.id)).toEqual(['doc-1', 'doc-2', 'doc-4', 'doc-5']);
      expect(emissions[2].meta?.hasMore).toBe(false);

      unsub();
    } finally {
      decryptSpy.mockRestore();
    }
  });

  it('guards against out-of-order async snapshot resolutions with a monotonic sequence counter', async () => {
    const staleData = await makeEncryptedDocData(userId, 'doc-race', 1700000010000, {
      title: 'Stale Snapshot Title',
    });
    const freshData = await makeEncryptedDocData(userId, 'doc-race', 1700000020000, {
      title: 'Fresh Snapshot Title',
    });

    const realDecrypt = globalThis.crypto.subtle.decrypt.bind(globalThis.crypto.subtle);
    let callCount = 0;
    const staleGateResolvers: Array<() => void> = [];

    const decryptSpy = vi
      .spyOn(globalThis.crypto.subtle, 'decrypt')
      .mockImplementation((algorithm, key, data) => {
        callCount += 1;
        // Delay the first 7 decrypt calls (Snapshot #1), let Snapshot #2 resolve immediately
        if (callCount <= 7) {
          return new Promise((resolve, reject) => {
            staleGateResolvers.push(() => {
              realDecrypt(algorithm, key, data).then(resolve, reject);
            });
          });
        }
        return realDecrypt(algorithm, key, data);
      });

    const emissions: JournalEntry[][] = [];
    try {
      const unsub = subscribeToUserEntries(
        userId,
        (entries) => {
          emissions.push(entries);
        },
        vi.fn()
      );

      const staleSnap = makeDocSnap('doc-race', staleData);
      const freshSnap = makeDocSnap('doc-race', freshData);

      // Fire Snapshot #1 (slow) without awaiting completion
      const p1 = activeOnSnapshotNext!({
        docs: [staleSnap],
        docChanges: () => [{ type: 'added', doc: staleSnap }],
      });

      // Fire Snapshot #2 (fast) before Snapshot #1 resolves
      const p2 = activeOnSnapshotNext!({
        docs: [freshSnap],
        docChanges: () => [{ type: 'modified', doc: freshSnap }],
      });

      await p2;
      expect(emissions).toHaveLength(1);
      expect(emissions[0][0].title).toBe('Fresh Snapshot Title');

      // Now release Snapshot #1 -> must be discarded and must NOT overwrite Snapshot #2
      for (const release of staleGateResolvers) {
        release();
      }
      await p1;

      expect(emissions).toHaveLength(1);
      expect(emissions[0][0].title).toBe('Fresh Snapshot Title');
      unsub();
    } finally {
      decryptSpy.mockRestore();
    }
  });

  it('fetches older pages via fetchOlderUserEntries with startAfter(cursor) and limit(pageSize)', async () => {
    const cursor = makeDocSnap('doc-30', {}) as unknown as JournalEntriesCursor;
    const page2Docs = await Promise.all([
      makeEncryptedDocData(userId, 'doc-31', 1700000003000, { title: 'Older 31', mood: 'curious' }),
      makeEncryptedDocData(userId, 'doc-32', 1700000002000, { title: 'Older 32', mood: 'stressed' }),
    ]);
    const page2Snaps = [
      makeDocSnap('doc-31', page2Docs[0]),
      makeDocSnap('doc-32', page2Docs[1]),
    ];

    mockGetDocs.mockResolvedValueOnce({ docs: page2Snaps });

    const page2 = await fetchOlderUserEntries(userId, cursor, 2);
    expect(recordedQueries[recordedQueries.length - 1].constraints).toEqual([
      { __constraint: 'orderBy', field: 'updatedAt', direction: 'desc' },
      { __constraint: 'startAfter', cursor },
      { __constraint: 'limit', count: 2 },
    ]);
    expect(page2.entries.map((e) => e.id)).toEqual(['doc-31', 'doc-32']);
    expect(page2.entries[0].mood).toBe('curious');
    expect(page2.entries[1].mood).toBe('stressed');
    expect(page2.lastVisible).toBe(page2Snaps[1]);
    expect(page2.hasMore).toBe(true);

    // Final partial page sets hasMore = false
    const page3Doc = await makeEncryptedDocData(userId, 'doc-33', 1700000001000, {
      title: 'Oldest 33',
    });
    const page3Snap = makeDocSnap('doc-33', page3Doc);
    mockGetDocs.mockResolvedValueOnce({ docs: [page3Snap] });

    const page3 = await fetchOlderUserEntries(userId, page2.lastVisible, 2);
    expect(page3.entries.map((e) => e.id)).toEqual(['doc-33']);
    expect(page3.hasMore).toBe(false);

    // Guest mode and null cursor short-circuit without calling Firestore
    mockGetDocs.mockClear();
    const guestResult = await fetchOlderUserEntries('guest_abc', cursor, 10);
    const nullCursorResult = await fetchOlderUserEntries(userId, null, 10);
    expect(guestResult).toEqual({ entries: [], lastVisible: null, hasMore: false });
    expect(nullCursorResult).toEqual({ entries: [], lastVisible: null, hasMore: false });
    expect(mockGetDocs).not.toHaveBeenCalled();
  });

  it('merges realtime and older pages in strict updatedAt desc order and deduplicates promoted entries', () => {
    const realtimeEntries = [
      makePlainEntry('entry-old-promoted', 5000, 'Promoted Edited Title'),
      makePlainEntry('entry-newest', 4000),
      makePlainEntry('entry-recent', 3000),
    ];
    const olderEntries = [
      makePlainEntry('entry-old-promoted', 1000, 'Stale Older Title'),
      makePlainEntry('entry-older-2', 2000),
      makePlainEntry('entry-older-1', 500),
    ];

    const merged = mergeJournalEntries(realtimeEntries, olderEntries);
    expect(merged.map((e) => e.id)).toEqual([
      'entry-old-promoted',
      'entry-newest',
      'entry-recent',
      'entry-older-2',
      'entry-older-1',
    ]);
    // Promoted entry appears once with its updated realtime title
    expect(merged.filter((e) => e.id === 'entry-old-promoted')).toHaveLength(1);
    expect(merged[0].title).toBe('Promoted Edited Title');

    // Pending sync edit protection preserves unsaved local changes without duplicates
    const pendingEdit = makePlainEntry('entry-older-2', 6000, 'Unsaved Local Edit');
    const mergedWithPending = mergeJournalEntries(realtimeEntries, olderEntries, pendingEdit);
    expect(mergedWithPending[0].id).toBe('entry-older-2');
    expect(mergedWithPending[0].title).toBe('Unsaved Local Edit');
    expect(mergedWithPending.filter((e) => e.id === 'entry-older-2')).toHaveLength(1);
  });

  it('preserves guest localStorage mode and offline error fallback', async () => {
    const guestId = 'guest_session_1';
    const guestEntries = [
      makePlainEntry('g-1', 1000),
      makePlainEntry('g-2', 2000),
    ];
    localStorageMock.setItem(`reflect_entries_${guestId}`, JSON.stringify(guestEntries));

    const guestOnData = vi.fn();
    const unsubGuest = subscribeToUserEntries(guestId, guestOnData, vi.fn());
    expect(guestOnData).toHaveBeenCalledTimes(1);
    expect(guestOnData.mock.calls[0][0].map((e: JournalEntry) => e.id)).toEqual(['g-2', 'g-1']);
    expect(guestOnData.mock.calls[0][1]).toMatchObject({ hasMore: false, lastVisible: null });
    expect(recordedQueries).toHaveLength(0);
    unsubGuest();

    // Offline error fallback for authenticated user
    const encryptedFallback = await makeEncryptedDocData(userId, 'offline-1', 1700000001000, {
      title: 'Offline Cached Entry',
    });
    localStorageMock.setItem(`reflect_entries_${userId}`, JSON.stringify([encryptedFallback]));

    const onData = vi.fn();
    const onError = vi.fn();
    const unsubAuth = subscribeToUserEntries(userId, onData, onError);

    const err = new Error('Firestore unavailable');
    await activeOnSnapshotError!(err);

    expect(onData).toHaveBeenCalledTimes(1);
    expect(onData.mock.calls[0][0][0].title).toBe('Offline Cached Entry');
    expect(onData.mock.calls[0][1]).toMatchObject({ hasMore: false, lastVisible: null });
    expect(onError).toHaveBeenCalledWith(err);
    unsubAuth();
  });
});
