import {
  collection,
  doc,
  setDoc,
  getDoc,
  deleteDoc,
  updateDoc,
  onSnapshot,
  query,
  orderBy,
  Unsubscribe,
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
 */
export async function decryptEntryDocument(
  docId: string,
  data: Record<string, unknown>,
  userId: string
): Promise<JournalEntry> {
  const rawMessages = Array.isArray(data.messages) ? data.messages : [];

  const decryptedMessages = await Promise.all(
    rawMessages.map(async (msg: ChatMessage) => ({
      ...msg,
      content: await decryptString(msg.content, userId),
    }))
  );

  const rawTitle = typeof data.title === 'string' && data.title
    ? await decryptString(data.title, userId)
    : '';
  const cleanTitle = rawTitle === 'Untitled Reflection' || !rawTitle ? '' : rawTitle;
  const decryptedInitialThought = typeof data.initialThought === 'string' && data.initialThought
    ? await decryptString(data.initialThought, userId)
    : '';
  const decryptedLocation = typeof data.location === 'string' && data.location
    ? await decryptString(data.location, userId)
    : undefined;
  const decryptedSummary = typeof data.summary === 'string' && data.summary
    ? await decryptString(data.summary, userId)
    : '';
  const rawMood = typeof data.mood === 'string' && data.mood
    ? await decryptString(data.mood, userId)
    : '';
  const decryptedMood: JournalEntry['mood'] =
    rawMood && rawMood !== '[[Decryption Failed]]'
      ? (rawMood as JournalEntry['mood'])
      : 'thoughtful';
  const decryptedTags = await decryptTags(data.tags, userId);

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
 * Subscribes to realtime updates of all journal entries for an authenticated user.
 * Isolated strictly to /users/{userId}/entries.
 */
export function subscribeToUserEntries(
  userId: string,
  onData: (entries: JournalEntry[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  if (!userId) {
    onData([]);
    return () => {};
  }

  // If guest mode, serve from localStorage
  if (userId.startsWith('guest_')) {
    const loadGuest = () => {
      const list = (getLocalEntries(userId) as unknown as JournalEntry[]).sort(
        (a, b) => b.updatedAt - a.updatedAt
      );
      onData(list);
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
    const q = query(entriesRef, orderBy('updatedAt', 'desc'));

    return onSnapshot(
      q,
      async (snapshot) => {
        const entries: JournalEntry[] = [];
        for (const docSnapshot of snapshot.docs) {
          const data = docSnapshot.data() as Record<string, unknown>;
          entries.push(await decryptEntryDocument(docSnapshot.id, data, userId));
        }
        onData(entries);
      },
      async (err) => {
        console.error('Error fetching Firestore user entries:', err);
        const list = await loadDecryptedLocalFallback();
        onData(list);
        onError(err);
      }
    );
  } catch (err: unknown) {
    console.error('Firestore init error:', err);
    void loadDecryptedLocalFallback().then(onData);
    return () => {};
  }
}

/**
 * Saves or updates a journal entry in Firestore with guaranteed undefined-stripping.
 * Fails closed for authenticated users if no unlocked encryption key exists or encryption fails.
 */
export async function saveJournalEntry(
  userId: string,
  entry: JournalEntry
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
  }
}
