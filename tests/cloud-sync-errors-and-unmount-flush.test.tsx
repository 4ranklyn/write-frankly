import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ChatMessage, JournalEntry, UserPreferences } from '@/types/journal';

// Polyfill window and localStorage in Node/Vitest environment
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

const firestoreStore = new Map<string, Record<string, unknown>>();
let failEntrySetDoc = false;
let failPrefsSetDoc = false;
let failUpdateDoc = false;
let failDeleteDoc = false;

vi.mock('@/lib/firebase', () => ({
  db: { __mockDb: true },
  auth: { currentUser: { uid: 'auth-user-sync' } },
  googleProvider: { __mockGoogleProvider: true },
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
  setDoc: async (
    ref: { path: string },
    data: Record<string, unknown>,
    opts?: { merge?: boolean }
  ) => {
    if (failEntrySetDoc && ref.path.includes('/entries/')) {
      throw new Error('Firestore setDoc offline');
    }
    if (failPrefsSetDoc && ref.path.endsWith('/settings/preferences')) {
      throw new Error('Firestore preferences offline');
    }
    const existing = opts?.merge ? firestoreStore.get(ref.path) ?? {} : {};
    firestoreStore.set(ref.path, { ...existing, ...data });
  },
  getDoc: async (ref: { path: string }) => {
    const data = firestoreStore.get(ref.path);
    return {
      exists: () => Boolean(data),
      data: () => data,
      id: ref.path.split('/').pop(),
    };
  },
  getDocs: async () => ({ empty: true, docs: [] }),
  updateDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
    if (failUpdateDoc) {
      throw new Error('Firestore updateDoc offline');
    }
    const existing = firestoreStore.get(ref.path) ?? {};
    firestoreStore.set(ref.path, { ...existing, ...data });
  },
  deleteDoc: async (ref: { path: string }) => {
    if (failDeleteDoc) {
      throw new Error('Firestore deleteDoc offline');
    }
    firestoreStore.delete(ref.path);
  },
  writeBatch: () => {
    const ops: Array<{ path: string; data: Record<string, unknown>; merge?: boolean }> = [];
    return {
      set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
        ops.push({ path: ref.path, data: { ...data }, merge: opts?.merge });
      },
      commit: async () => {
        for (const op of ops) {
          const existing = op.merge ? firestoreStore.get(op.path) ?? {} : {};
          firestoreStore.set(op.path, { ...existing, ...op.data });
        }
      },
    };
  },
  onSnapshot: vi.fn(),
  query: vi.fn((ref) => ref),
  orderBy: vi.fn(),
  limit: vi.fn(),
  startAfter: vi.fn(),
}));

import {
  CloudSyncError,
  clearEncryptionKey,
  deleteJournalEntry,
  GUEST_ID_STORAGE_KEY,
  loadGuestDraft,
  mergeJournalEntries,
  migrateGuestDraftToUser,
  saveJournalEntry,
  saveUserPreferences,
  setEncryptionKey,
  updateEntryMessages,
} from '@/lib/journal-service';
import { createAutoSyncController } from '@/hooks/useAutoSync';
import { resolveRetrySyncTarget, type FailedSyncTarget } from '@/lib/sync-retry';
import { SyncErrorBanner } from '@/components/SyncErrorBanner';

async function generateTestKey(): Promise<CryptoKey> {
  return globalThis.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function makeEntry(overrides: Partial<JournalEntry> = {}): JournalEntry {
  return {
    id: 'entry-sync-1',
    userId: 'auth-user-sync',
    title: 'Evening Check-in',
    initialThought: 'Finished the sprint review today.',
    summary: '',
    mood: 'thoughtful',
    tags: ['work'],
    location: 'San Francisco, CA',
    messages: [
      {
        id: 'm1',
        role: 'user',
        content: 'Finished the sprint review today.',
        timestamp: 1700000001000,
        mode: 'reflect',
      },
    ],
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
    isFinalized: false,
    ...overrides,
  };
}

describe('CloudSyncError propagation, localStorage preservation, and guest-mode isolation', () => {
  const uid = 'auth-user-sync';
  const guestUid = 'guest_local_only';

  beforeEach(async () => {
    memoryStorage.clear();
    firestoreStore.clear();
    failEntrySetDoc = false;
    failPrefsSetDoc = false;
    failUpdateDoc = false;
    failDeleteDoc = false;
    clearEncryptionKey();
    setEncryptionKey(uid, await generateTestKey());
  });

  it('saveJournalEntry writes encrypted entry to localStorage first and throws CloudSyncError when Firestore rejects', async () => {
    failEntrySetDoc = true;
    const entry = makeEntry();

    let caught: unknown;
    try {
      await saveJournalEntry(uid, entry);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CloudSyncError);
    const syncErr = caught as CloudSyncError;
    expect(syncErr.operation).toBe('save');
    expect(syncErr.isLocallySaved).toBe(true);
    expect(syncErr.message).toContain('Firestore setDoc offline');

    // Local mirror must still be written with ciphertext under per-entry key + index
    const rawLocal = memoryStorage.get(`reflect_entry_${uid}_${entry.id}`);
    expect(rawLocal).toBeDefined();
    expect(rawLocal).toContain('ENC:');
    expect(rawLocal).toContain(entry.id);
    const index = JSON.parse(memoryStorage.get(`reflect_entries_index_${uid}`) || '[]');
    expect(index).toHaveLength(1);
    expect(index[0].id).toBe(entry.id);
  });

  it('updateEntryMessages updates localStorage first and throws CloudSyncError when Firestore rejects', async () => {
    const entry = makeEntry();
    await saveJournalEntry(uid, entry);

    failUpdateDoc = true;
    const updatedMessages: ChatMessage[] = [
      ...entry.messages,
      {
        id: 'm2',
        role: 'assistant',
        content: 'How did the sprint review leave you feeling?',
        timestamp: 1700000005000,
        mode: 'reflect',
      },
    ];

    let caught: unknown;
    try {
      await updateEntryMessages(uid, entry.id, updatedMessages, 'Sprint review debrief');
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CloudSyncError);
    const syncErr = caught as CloudSyncError;
    expect(syncErr.operation).toBe('updateMessages');
    expect(syncErr.isLocallySaved).toBe(true);

    const stored = JSON.parse(memoryStorage.get(`reflect_entry_${uid}_${entry.id}`) || '{}');
    expect(stored.messages).toHaveLength(2);
    expect(stored.summary).toMatch(/^ENC:/);
  });

  it('deleteJournalEntry removes entry from localStorage first and throws CloudSyncError when Firestore rejects', async () => {
    const entry = makeEntry();
    await saveJournalEntry(uid, entry);
    expect(JSON.parse(memoryStorage.get(`reflect_entries_index_${uid}`) || '[]')).toHaveLength(1);
    expect(memoryStorage.get(`reflect_entry_${uid}_${entry.id}`)).toBeDefined();

    failDeleteDoc = true;
    let caught: unknown;
    try {
      await deleteJournalEntry(uid, entry.id);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CloudSyncError);
    const syncErr = caught as CloudSyncError;
    expect(syncErr.operation).toBe('delete');
    expect(syncErr.isLocallySaved).toBe(true);

    expect(JSON.parse(memoryStorage.get(`reflect_entries_index_${uid}`) || '[]')).toHaveLength(0);
    expect(memoryStorage.get(`reflect_entry_${uid}_${entry.id}`)).toBeUndefined();
  });

  it('saveUserPreferences updates localStorage first and throws CloudSyncError when Firestore rejects', async () => {
    failPrefsSetDoc = true;
    const prefs: UserPreferences = {
      personality: 'socratic_inquirer',
      customToneDirective: 'Ask concise questions',
      emailNotifications: false,
    };

    let caught: unknown;
    try {
      await saveUserPreferences(uid, prefs);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CloudSyncError);
    const syncErr = caught as CloudSyncError;
    expect(syncErr.operation).toBe('savePreferences');
    expect(syncErr.isLocallySaved).toBe(true);

    const localPrefs = JSON.parse(memoryStorage.get(`frankly_prefs_${uid}`) || '{}');
    expect(localPrefs.personality).toBe('socratic_inquirer');
    expect(localPrefs.customToneDirective).toBe('Ask concise questions');
  });

  it('keeps guest mode strictly local and never throws CloudSyncError even when Firestore mocks fail', async () => {
    failEntrySetDoc = true;
    failPrefsSetDoc = true;
    failUpdateDoc = true;
    failDeleteDoc = true;

    const guestEntry = makeEntry({ id: 'guest-entry-1', userId: guestUid });
    await expect(saveJournalEntry(guestUid, guestEntry)).resolves.toBeUndefined();
    await expect(
      updateEntryMessages(guestUid, guestEntry.id, guestEntry.messages, 'Summary')
    ).resolves.toBeUndefined();
    await expect(
      saveUserPreferences(guestUid, {
        personality: 'warm_confidant',
        customToneDirective: '',
      })
    ).resolves.toBeUndefined();
    await expect(deleteJournalEntry(guestUid, guestEntry.id)).resolves.toBeUndefined();
  });

  it('migrateGuestDraftToUser propagates CloudSyncError and preserves guest localStorage on failure', async () => {
    const draft = makeEntry({ id: 'guest-draft-keep', userId: guestUid });
    await saveJournalEntry(guestUid, draft);
    memoryStorage.set(GUEST_ID_STORAGE_KEY, guestUid);

    failEntrySetDoc = true;
    await expect(
      migrateGuestDraftToUser(uid, { guestId: guestUid })
    ).rejects.toBeInstanceOf(CloudSyncError);

    // Guest draft must remain intact in localStorage for retry
    expect(loadGuestDraft(guestUid)?.id).toBe('guest-draft-keep');
  });

  it('mergeJournalEntries protects pendingSyncEntry from stale snapshots including newly created entries', () => {
    const staleRemote = makeEntry({ id: 'entry-1', title: 'Stale Title', updatedAt: 1000 });
    const pendingEdit = makeEntry({ id: 'entry-1', title: 'Pending Local Title', updatedAt: 2000 });
    const mergedExisting = mergeJournalEntries([staleRemote], [], pendingEdit);
    expect(mergedExisting).toHaveLength(1);
    expect(mergedExisting[0].title).toBe('Pending Local Title');

    const pendingNew = makeEntry({ id: 'entry-new-unsynced', title: 'Brand New Draft', updatedAt: 3000 });
    const mergedNew = mergeJournalEntries([staleRemote], [], pendingNew);
    expect(mergedNew.map((e) => e.id)).toEqual(['entry-new-unsynced', 'entry-1']);
    expect(mergedNew[0].title).toBe('Brand New Draft');
  });
});

describe('useAutoSync controller flush on unmount and visibilitychange', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('flushes pending debounced sync immediately on unmount cleanup', () => {
    const syncFn = vi.fn(async () => {});
    const controller = createAutoSyncController(() => syncFn, 1000);
    const cleanup = controller.attachLifecycle(null);

    controller.scheduleSync();
    expect(controller.hasPendingSync()).toBe(true);
    expect(syncFn).not.toHaveBeenCalled();

    // Unmount within 1000ms debounce window
    vi.advanceTimersByTime(400);
    cleanup();

    expect(syncFn).toHaveBeenCalledTimes(1);
    expect(controller.hasPendingSync()).toBe(false);

    // Advancing past original delay must not double-fire
    vi.advanceTimersByTime(1000);
    expect(syncFn).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('flushes pending debounced sync on visibilitychange when hidden and ignores visible', () => {
    const syncFn = vi.fn(async () => {});
    const listeners = new Map<string, Set<EventListener>>();
    const mockDoc = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: (type: string, listener: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
      },
      removeEventListener: (type: string, listener: EventListener) => {
        listeners.get(type)?.delete(listener);
      },
    };

    const controller = createAutoSyncController(() => syncFn, 1000);
    const cleanup = controller.attachLifecycle(mockDoc);

    controller.scheduleSync();

    // Visible state does not flush
    for (const listener of listeners.get('visibilitychange') || []) {
      listener(new Event('visibilitychange'));
    }
    expect(syncFn).not.toHaveBeenCalled();

    // Hidden state flushes immediately
    mockDoc.visibilityState = 'hidden';
    for (const listener of listeners.get('visibilitychange') || []) {
      listener(new Event('visibilitychange'));
    }
    expect(syncFn).toHaveBeenCalledTimes(1);
    expect(controller.hasPendingSync()).toBe(false);

    // Cleanup removes listener and does not double-flush
    cleanup();
    expect(listeners.get('visibilitychange')?.size).toBe(0);
    expect(syncFn).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('does not invoke sync on unmount when no debounce timer is active and safely absorbs rejections', async () => {
    const syncFn = vi.fn(async () => {
      throw new Error('offline during unmount');
    });
    const controller = createAutoSyncController(() => syncFn, 1000);
    const cleanupIdle = controller.attachLifecycle(null);
    cleanupIdle();
    expect(syncFn).not.toHaveBeenCalled();

    const cleanupPending = controller.attachLifecycle(null);
    controller.scheduleSync();
    expect(() => cleanupPending()).not.toThrow();
    expect(syncFn).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    vi.useRealTimers();
  });
});

describe('Retry target resolution when activeEntry is null', () => {
  it('replays failed save, delete, and preferences targets even when activeEntry is null', () => {
    const failedEntry = makeEntry({ id: 'failed-save-1' });
    const saveTarget: FailedSyncTarget = { type: 'save', entry: failedEntry };
    expect(resolveRetrySyncTarget(saveTarget, null, null)).toEqual(saveTarget);

    const deleteTarget: FailedSyncTarget = { type: 'delete', entryId: 'failed-delete-1' };
    expect(resolveRetrySyncTarget(deleteTarget, null, null)).toEqual(deleteTarget);

    const prefsTarget: FailedSyncTarget = {
      type: 'savePreferences',
      preferences: { personality: 'pragmatic_coach', customToneDirective: '' },
    };
    expect(resolveRetrySyncTarget(prefsTarget, null, null)).toEqual(prefsTarget);

    // Fallback order: pendingSyncEntry -> activeEntry -> null
    expect(resolveRetrySyncTarget(null, failedEntry, null)).toEqual({
      type: 'save',
      entry: failedEntry,
    });
    expect(resolveRetrySyncTarget(null, null, failedEntry)).toEqual({
      type: 'save',
      entry: failedEntry,
    });
    expect(resolveRetrySyncTarget(null, null, null)).toBeNull();
  });
});

describe('SyncErrorBanner visibility, cloud-gated save flow, and explicit status text', () => {
  it('renders SyncErrorBanner with alert semantics, local-save copy, and Retry Save button', () => {
    const html = renderToStaticMarkup(
      <SyncErrorBanner
        errorMessage="Firestore setDoc offline"
        onRetry={() => {}}
        onDismiss={() => {}}
        isLocallySaved={true}
      />
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('Cloud sync failed');
    expect(html).toContain('Reflection saved locally on this device, but could not sync to cloud.');
    expect(html).toContain('Retry Save');
  });

  it('Dashboard places SyncErrorBanner above the activeEntry guard, uses explicit status text in StatusRegion, and gates SaveSuccessToast on cloud resolution', () => {
    const dashboardSource = readFileSync(
      resolve(process.cwd(), 'components/Dashboard.tsx'),
      'utf8'
    );

    const mainIdx = dashboardSource.indexOf('<main className="flex-1 flex flex-col overflow-hidden bg-white">');
    const bannerIdx = dashboardSource.indexOf('<SyncErrorBanner', mainIdx);
    const activeEntryGuardIdx = dashboardSource.indexOf('{activeEntry ? (', mainIdx);

    expect(mainIdx).toBeGreaterThan(-1);
    expect(bannerIdx).toBeGreaterThan(mainIdx);
    expect(activeEntryGuardIdx).toBeGreaterThan(bannerIdx);

    // Desktop and mobile StatusRegion indicators show explicit visible text
    expect(dashboardSource).toContain('id="desktop-autosave-indicator"');
    expect(dashboardSource).toContain('id="mobile-autosave-indicator"');
    expect(dashboardSource).toContain('<span>Saving...</span>');
    expect(dashboardSource).toContain('<span>Sync failed</span>');
    expect(dashboardSource).toContain('✓ Saved');

    // handleSaveAndFinish awaits saveJournalEntry before toast & clearing selectedEntryId
    const saveAndFinishBlock = dashboardSource.slice(
      dashboardSource.indexOf('const handleSaveAndFinish = async () => {'),
      dashboardSource.indexOf('const handleSaveAndFinishRef =')
    );
    const awaitSaveIdx = saveAndFinishBlock.indexOf('await saveJournalEntry(user.uid, finalizedEntry)');
    const toastIdx = saveAndFinishBlock.indexOf("setSaveToastMessage('✓ Reflection saved securely')");
    const clearSelectedIdx = saveAndFinishBlock.indexOf('setSelectedEntryId(null)');
    expect(awaitSaveIdx).toBeGreaterThan(-1);
    expect(toastIdx).toBeGreaterThan(awaitSaveIdx);
    expect(clearSelectedIdx).toBeGreaterThan(awaitSaveIdx);

    // Post-unmount guard ref exists
    expect(dashboardSource).toContain('isMountedRef');
  });

  it('CheckInHub and usePreferences catch CloudSyncError cleanly', () => {
    const checkInSource = readFileSync(
      resolve(process.cwd(), 'components/CheckInHub.tsx'),
      'utf8'
    );
    const prefsSource = readFileSync(
      resolve(process.cwd(), 'hooks/usePreferences.ts'),
      'utf8'
    );

    expect(checkInSource).toContain('CloudSyncError');
    expect(checkInSource).toContain('onSyncError');
    expect(prefsSource).toContain('CloudSyncError');
    expect(prefsSource).toContain('onSyncError');
  });
});
