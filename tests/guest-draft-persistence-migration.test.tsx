import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { JournalEntry } from '@/types/journal';

// Polyfill window, crypto, and localStorage in Node/Vitest environment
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

// In-memory Firestore mock with controllable setDoc failure
const firestoreStore = new Map<string, Record<string, unknown>>();
const recordedSetDocs: Array<{ path: string; data: Record<string, unknown> }> = [];
let shouldFailEntrySetDoc = false;

vi.mock('@/lib/firebase', () => ({
  db: { __mockDb: true },
  auth: { currentUser: { uid: 'auth-user-1' } },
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
    if (shouldFailEntrySetDoc && ref.path.includes('/entries/')) {
      throw new Error('Firestore network unavailable');
    }
    const existing = opts?.merge ? firestoreStore.get(ref.path) ?? {} : {};
    firestoreStore.set(ref.path, { ...existing, ...data });
    recordedSetDocs.push({ path: ref.path, data: { ...data } });
  },
  getDoc: async (ref: { path: string }) => {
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
    return { empty: docs.length === 0, docs };
  },
  updateDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
    const existing = firestoreStore.get(ref.path) ?? {};
    firestoreStore.set(ref.path, { ...existing, ...data });
  },
  deleteDoc: async (ref: { path: string }) => {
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
  clearEncryptionKey,
  clearGuestDraftStorage,
  decryptEntryDocument,
  deleteJournalEntry,
  GUEST_ID_STORAGE_KEY,
  isGuestDraftNonEmpty,
  loadGuestDraft,
  migrateGuestDraftToUser,
  saveJournalEntry,
  setupUserPassphrase,
} from '@/lib/journal-service';
import { AuthErrorBanner } from '@/components/AuthErrorBanner';

function makeGuestDraft(overrides: Partial<JournalEntry> = {}): JournalEntry {
  return {
    id: 'entry_guest_1',
    userId: 'guest_abc123',
    title: 'Late-night thoughts on switching teams',
    initialThought: 'Weighing the tradeoffs of moving to the platform team.',
    summary: '',
    mood: 'thoughtful',
    tags: ['career'],
    location: 'Seattle, WA',
    messages: [
      {
        id: 'msg_1',
        role: 'user',
        content: 'Weighing the tradeoffs of moving to the platform team.',
        timestamp: 1700000001000,
        mode: 'reflect',
      },
    ],
    createdAt: 1700000000000,
    updatedAt: 1700000002000,
    isFinalized: false,
    ...overrides,
  };
}

describe('Guest Draft Persistence, Migration & Inline Auth Notice', () => {
  beforeEach(() => {
    memoryStorage.clear();
    firestoreStore.clear();
    recordedSetDocs.length = 0;
    shouldFailEntrySetDoc = false;
    clearEncryptionKey();
  });

  it('persists guest drafts in plaintext localStorage, restores on reload, and removes on delete without touching Firestore', async () => {
    const guestId = 'guest_abc123';
    const draft = makeGuestDraft({ userId: guestId });

    await saveJournalEntry(guestId, draft);

    // Stored in plaintext in localStorage (no ENC: ciphertext mismatch)
    const raw = memoryStorage.get(`reflect_entries_${guestId}`);
    expect(raw).toBeDefined();
    expect(raw).not.toContain('ENC:');
    expect(raw).toContain('Late-night thoughts on switching teams');
    expect(recordedSetDocs.length).toBe(0);

    // Simulated reload restores the exact guest draft
    const restored = loadGuestDraft(guestId);
    expect(restored).not.toBeNull();
    expect(restored?.id).toBe(draft.id);
    expect(restored?.title).toBe('Late-night thoughts on switching teams');
    expect(restored?.mood).toBe('thoughtful');
    expect(restored?.messages).toHaveLength(1);
    expect(restored?.messages[0].content).toBe(
      'Weighing the tradeoffs of moving to the platform team.'
    );

    // Deleting guest entry removes it from localStorage
    await deleteJournalEntry(guestId, draft.id);
    expect(loadGuestDraft(guestId)).toBeNull();
  });

  it('distinguishes empty placeholder guest drafts from non-empty drafts', () => {
    expect(isGuestDraftNonEmpty(null)).toBe(false);
    expect(
      isGuestDraftNonEmpty(
        makeGuestDraft({
          title: '',
          initialThought: '',
          messages: [],
        })
      )
    ).toBe(false);
    expect(
      isGuestDraftNonEmpty(
        makeGuestDraft({
          title: 'Untitled Reflection',
          initialThought: '   ',
          messages: [],
        })
      )
    ).toBe(false);

    // Title alone makes it non-empty
    expect(
      isGuestDraftNonEmpty(
        makeGuestDraft({
          title: 'My Draft',
          initialThought: '',
          messages: [],
        })
      )
    ).toBe(true);

    // Initial thought alone makes it non-empty
    expect(
      isGuestDraftNonEmpty(
        makeGuestDraft({
          title: '',
          initialThought: 'Just a thought',
          messages: [],
        })
      )
    ).toBe(true);

    // Messages alone makes it non-empty
    expect(
      isGuestDraftNonEmpty(
        makeGuestDraft({
          title: '',
          initialThought: '',
          messages: [
            {
              id: 'm1',
              role: 'user',
              content: 'Hello Frankly',
              timestamp: 1700000000000,
              mode: 'reflect',
            },
          ],
        })
      )
    ).toBe(true);
  });

  it('skips migrating empty placeholder guest drafts without writing to Firestore', async () => {
    const guestId = 'guest_empty_1';
    const authUid = 'auth-user-1';
    await setupUserPassphrase(authUid, 'correct-horse-battery-staple');
    recordedSetDocs.length = 0;

    memoryStorage.set(GUEST_ID_STORAGE_KEY, guestId);
    await saveJournalEntry(
      guestId,
      makeGuestDraft({
        userId: guestId,
        title: '',
        initialThought: '',
        messages: [],
      })
    );

    const result = await migrateGuestDraftToUser(authUid);
    expect(result.migrated).toBe(false);
    expect(recordedSetDocs.filter((d) => d.path.includes('/entries/'))).toHaveLength(0);
  });

  it('migrates non-empty guest draft once to encrypted Firestore and clears guest localStorage only after Firestore succeeds', async () => {
    const guestId = 'guest_migrate_1';
    const authUid = 'auth-user-1';
    const draft = makeGuestDraft({ userId: guestId });

    memoryStorage.set(GUEST_ID_STORAGE_KEY, guestId);
    await saveJournalEntry(guestId, draft);

    // Unlock authenticated user's zero-knowledge key (simulating PassphraseGate completion)
    await setupUserPassphrase(authUid, 'strong-user-passphrase-123');
    recordedSetDocs.length = 0;

    // Simulate transient Firestore failure first: must reject and MUST NOT clear guest localStorage
    shouldFailEntrySetDoc = true;
    await expect(migrateGuestDraftToUser(authUid)).rejects.toThrow(
      /Firestore network unavailable/
    );
    expect(loadGuestDraft(guestId)).not.toBeNull();

    // Retry once Firestore succeeds: encrypts fields, writes to Firestore, and clears guest localStorage
    shouldFailEntrySetDoc = false;
    const firstResult = await migrateGuestDraftToUser(authUid);
    expect(firstResult.migrated).toBe(true);
    expect(firstResult.entry?.userId).toBe(authUid);
    expect(loadGuestDraft(guestId)).toBeNull();
    expect(memoryStorage.get(`reflect_entries_${guestId}`)).toBeUndefined();

    const entryWrites = recordedSetDocs.filter((d) =>
      d.path.startsWith(`users/${authUid}/entries/`)
    );
    expect(entryWrites).toHaveLength(1);
    const written = entryWrites[0].data;
    // Authenticated write must be encrypted (including mood)
    expect(String(written.title)).toMatch(/^ENC:/);
    expect(String(written.initialThought)).toMatch(/^ENC:/);
    expect(String(written.mood)).toMatch(/^ENC:/);
    expect(String(written.location)).toMatch(/^ENC:/);

    // Decrypting the migrated Firestore doc with the authenticated key recovers exact plaintext
    const decrypted = await decryptEntryDocument(draft.id, written, authUid);
    expect(decrypted.title).toBe(draft.title);
    expect(decrypted.initialThought).toBe(draft.initialThought);
    expect(decrypted.mood).toBe(draft.mood);
    expect(decrypted.location).toBe(draft.location);
    expect(decrypted.messages[0].content).toBe(draft.messages[0].content);

    // Second migration call is a deterministic no-op
    const secondResult = await migrateGuestDraftToUser(authUid);
    expect(secondResult.migrated).toBe(false);
    expect(
      recordedSetDocs.filter((d) => d.path.startsWith(`users/${authUid}/entries/`))
    ).toHaveLength(1);
  });

  it('keeps guest draft intact if authenticated user key is locked (fail-closed) and allows clearGuestDraftStorage only for guest IDs', async () => {
    const guestId = 'guest_locked_1';
    const authUid = 'auth-user-locked';
    memoryStorage.set(GUEST_ID_STORAGE_KEY, guestId);
    await saveJournalEntry(guestId, makeGuestDraft({ userId: guestId }));

    // Without unlocking authUid's key, migration fails closed and keeps guest draft in localStorage
    await expect(migrateGuestDraftToUser(authUid)).rejects.toThrow(/ENCRYPTION_KEY_LOCKED/);
    expect(loadGuestDraft(guestId)).not.toBeNull();

    // clearGuestDraftStorage ignores non-guest IDs
    memoryStorage.set('reflect_entries_auth-user-locked', '[{"id":"keep"}]');
    clearGuestDraftStorage('auth-user-locked');
    expect(memoryStorage.get('reflect_entries_auth-user-locked')).toBe('[{"id":"keep"}]');
  });

  it('renders accessible inline AuthErrorBanner with alert role, retry, dismiss, and Signing in... state', () => {
    const html = renderToStaticMarkup(
      <AuthErrorBanner
        error="Google sign-in did not complete."
        onRetry={() => {}}
        onDismiss={() => {}}
        isGuest={true}
        isSigningIn={false}
      />
    );

    expect(html).toContain('id="dashboard-auth-error-banner"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-live="assertive"');
    expect(html).toContain('Authentication Notice:');
    expect(html).toContain('Google sign-in did not complete.');
    expect(html).toContain('Your reflection is safely saved locally in this browser.');
    expect(html).toContain('id="auth-notice-retry-btn"');
    expect(html).toContain('>Try Again<');
    expect(html).toContain('id="auth-notice-dismiss-btn"');
    expect(html).toContain('aria-label="Dismiss authentication notice"');
    expect(html).toContain('focus-visible:ring-2');

    const signingInHtml = renderToStaticMarkup(
      <AuthErrorBanner
        error="Google sign-in did not complete."
        onRetry={() => {}}
        onDismiss={() => {}}
        isGuest={true}
        isSigningIn={true}
      />
    );
    expect(signingInHtml).toContain('disabled=""');
    expect(signingInHtml).toContain('aria-busy="true"');
    expect(signingInHtml).toContain('>Signing in...<');
  });

  it('splits loading from isSigningIn in AuthContext, keeps Dashboard mounted in app/page.tsx, and aligns LandingPage guest copy', () => {
    const repoRoot = resolve(process.cwd());
    const authSource = readFileSync(resolve(repoRoot, 'context/AuthContext.tsx'), 'utf8');
    const pageSource = readFileSync(resolve(repoRoot, 'app/page.tsx'), 'utf8');
    const dashboardSource = readFileSync(resolve(repoRoot, 'components/Dashboard.tsx'), 'utf8');
    const landingSource = readFileSync(resolve(repoRoot, 'components/LandingPage.tsx'), 'utf8');

    // AuthContext exposes isSigningIn and does not set loading(true) in signInWithGoogle
    expect(authSource).toContain('isSigningIn: boolean;');
    expect(authSource).toContain('setIsSigningIn(true);');
    expect(authSource).toContain("errObj.code === 'auth/popup-closed-by-user'");
    const signInBlock = authSource.slice(
      authSource.indexOf('const signInWithGoogle'),
      authSource.indexOf('const signInAsGuest')
    );
    expect(signInBlock).not.toContain('setLoading(true)');

    // app/page.tsx only shows full-screen loading during initial hydration when !user
    expect(pageSource).toContain('if (loading && !user)');

    // Dashboard wires authError, clearError, isSigningIn, AuthErrorBanner, and Signing in...
    expect(dashboardSource).toContain('error: authError');
    expect(dashboardSource).toContain('clearError');
    expect(dashboardSource).toContain('isSigningIn');
    expect(dashboardSource).toContain('<AuthErrorBanner');
    expect(dashboardSource).toContain("isSigningIn ? 'Signing in...' : 'Sign In'");

    // LandingPage aligns guest-mode copy to browser-local persistence
    expect(landingSource).toContain('Browser-Local Storage');
    expect(landingSource).not.toContain('Ephemeral In-Memory Processing');
  });
});
