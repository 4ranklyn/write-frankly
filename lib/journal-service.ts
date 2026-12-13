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
  generateRecoveryKey,
  isWebCryptoSupported,
  normalizeRecoveryKey,
  PBKDF2_ITERATIONS,
  SALT_BYTE_LENGTH,
  verifyKeyWithVerifier,
} from './crypto';
import { migrateUserV1EntriesToV2 } from './legacy-migration';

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
  version: 2;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  verifier: EncryptedPayload;
  recoverySalt?: string;
  recoveryPayload?: EncryptedPayload;
  createdAt: number;
  updatedAt: number;
  migratedFromV1At?: number;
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
 * Fetches a user's zero-knowledge encryption metadata (salt, KDF params, verifier) from Firestore.
 */
export async function getUserEncryptionMetadata(
  userId: string
): Promise<UserEncryptionMetadata | null> {
  if (!userId || userId.startsWith('guest_')) {
    return null;
  }
  const ref = doc(db, 'users', userId, 'settings', 'encryption');
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    return null;
  }
  const data = snap.data() as Partial<UserEncryptionMetadata>;
  if (data.version !== 2 || typeof data.salt !== 'string' || !data.verifier) {
    return null;
  }
  return data as UserEncryptionMetadata;
}

/**
 * First-time passphrase setup for an authenticated user.
 * Generates a random 128-bit per-user salt, derives a non-extractable AES-256-GCM key locally,
 * creates an encrypted recovery payload using a one-time recovery key, stores only public KDF
 * metadata and ciphertext in Firestore, and migrates any legacy v1-aes-gcm entries.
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

  const salt = generateRandomBytes(SALT_BYTE_LENGTH);
  const key = await deriveKeyFromPassphrase(passphrase, salt, PBKDF2_ITERATIONS);
  const verifier = await createKeyVerifier(key);

  // Generate one-time recovery key and encrypt passphrase locally so recovery works without
  // ever storing plaintext passphrase or raw key material in Firestore.
  const recoveryKey = generateRecoveryKey();
  const recoverySalt = generateRandomBytes(SALT_BYTE_LENGTH);
  const recoveryWrappingKey = await deriveKeyFromPassphrase(
    normalizeRecoveryKey(recoveryKey),
    recoverySalt,
    PBKDF2_ITERATIONS
  );
  const recoveryPayload = await encryptText(passphrase, recoveryWrappingKey);

  const now = Date.now();
  const metadata: UserEncryptionMetadata = {
    version: 2,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bufferToBase64(salt),
    verifier,
    recoverySalt: bufferToBase64(recoverySalt),
    recoveryPayload,
    createdAt: now,
    updatedAt: now,
  };

  const ref = doc(db, 'users', userId, 'settings', 'encryption');
  await setDoc(ref, sanitizePayload(metadata), { merge: true });

  setEncryptionKey(userId, key);

  let migratedCount = 0;
  try {
    const migration = await migrateUserV1EntriesToV2(userId, key);
    migratedCount = migration.migratedCount;
    await setDoc(
      ref,
      { migratedFromV1At: Date.now(), updatedAt: Date.now() },
      { merge: true }
    );
  } catch (err) {
    console.warn('Legacy v1 migration notice:', err);
  }

  return { recoveryKey, migratedCount };
}

/**
 * Unlocks an authenticated user's journal session by deriving the key from their passphrase
 * and stored random 128-bit salt, verifying it against the stored verifier ciphertext.
 */
export async function unlockUserPassphrase(
  userId: string,
  passphrase: string
): Promise<{ migratedCount: number }> {
  if (!userId || userId.startsWith('guest_')) {
    throw new Error('Authenticated user is required to unlock encryption');
  }
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not available in this browser');
  }
  if (!passphrase) {
    throw new Error('Passphrase is required');
  }

  const metadata = await getUserEncryptionMetadata(userId);
  if (!metadata) {
    throw new Error('ENCRYPTION_NOT_CONFIGURED: No encryption metadata found for this account.');
  }

  const salt = base64ToUint8Array(metadata.salt);
  const iterations = metadata.iterations || PBKDF2_ITERATIONS;
  const key = await deriveKeyFromPassphrase(passphrase, salt, iterations);

  const valid = await verifyKeyWithVerifier(key, metadata.verifier);
  if (!valid) {
    throw new Error('INVALID_PASSPHRASE: Incorrect passphrase. Please try again.');
  }

  setEncryptionKey(userId, key);

  let migratedCount = 0;
  if (!metadata.migratedFromV1At) {
    try {
      const migration = await migrateUserV1EntriesToV2(userId, key);
      migratedCount = migration.migratedCount;
      const ref = doc(db, 'users', userId, 'settings', 'encryption');
      await setDoc(
        ref,
        { migratedFromV1At: Date.now(), updatedAt: Date.now() },
        { merge: true }
      );
    } catch (err) {
      console.warn('Legacy v1 migration notice:', err);
    }
  }

  return { migratedCount };
}

/**
 * Recovers and unlocks an authenticated user's session using their one-time recovery key.
 */
export async function recoverWithRecoveryKey(
  userId: string,
  recoveryKeyInput: string
): Promise<{ migratedCount: number }> {
  if (!userId || userId.startsWith('guest_')) {
    throw new Error('Authenticated user is required for recovery');
  }
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is not available in this browser');
  }

  const metadata = await getUserEncryptionMetadata(userId);
  if (!metadata || !metadata.recoverySalt || !metadata.recoveryPayload) {
    throw new Error('RECOVERY_UNAVAILABLE: Recovery key metadata is not configured for this account.');
  }

  const normalized = normalizeRecoveryKey(recoveryKeyInput);
  if (!normalized) {
    throw new Error('Recovery key is required');
  }

  const recoverySalt = base64ToUint8Array(metadata.recoverySalt);
  const iterations = metadata.iterations || PBKDF2_ITERATIONS;
  const recoveryWrappingKey = await deriveKeyFromPassphrase(normalized, recoverySalt, iterations);

  let recoveredPassphrase: string;
  try {
    recoveredPassphrase = await decryptText(
      metadata.recoveryPayload.ciphertext,
      metadata.recoveryPayload.iv,
      recoveryWrappingKey
    );
  } catch {
    throw new Error('INVALID_RECOVERY_KEY: Invalid recovery key. Please check and try again.');
  }

  const salt = base64ToUint8Array(metadata.salt);
  const key = await deriveKeyFromPassphrase(recoveredPassphrase, salt, iterations);
  const valid = await verifyKeyWithVerifier(key, metadata.verifier);
  if (!valid) {
    throw new Error('INVALID_RECOVERY_KEY: Recovery key verification failed.');
  }

  setEncryptionKey(userId, key);

  let migratedCount = 0;
  if (!metadata.migratedFromV1At) {
    try {
      const migration = await migrateUserV1EntriesToV2(userId, key);
      migratedCount = migration.migratedCount;
      const ref = doc(db, 'users', userId, 'settings', 'encryption');
      await setDoc(
        ref,
        { migratedFromV1At: Date.now(), updatedAt: Date.now() },
        { merge: true }
      );
    } catch (err) {
      console.warn('Legacy v1 migration notice:', err);
    }
  }

  return { migratedCount };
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
    const rawList = getLocalEntries(userId);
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
    updatedAt: Date.now(),
  }) as Record<string, unknown>;

  // Always keep local mirror updated with ciphertext
  const localList = getLocalEntries(userId);
  const existingIdx = localList.findIndex((item) => item.id === entry.id);
  if (existingIdx >= 0) {
    localList[existingIdx] = cleanPayload;
  } else {
    localList.unshift(cleanPayload);
  }
  saveLocalEntries(userId, localList);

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
  const localList = getLocalEntries(userId);
  const target = localList.find((item) => item.id === entryId);
  if (target) {
    target.messages = encryptedMessages;
    target.updatedAt = now;
    if (encryptedSummary !== undefined) {
      target.summary = encryptedSummary;
    }
    saveLocalEntries(userId, localList);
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

  const localList = getLocalEntries(userId).filter((item) => item.id !== entryId);
  saveLocalEntries(userId, localList);

  if (userId.startsWith('guest_')) {
    return;
  }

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
