import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || '',
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || '',
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '',
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || '',
  firestoreDatabaseId: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID || '',
  oAuthClientId: process.env.NEXT_PUBLIC_FIREBASE_OAUTH_CLIENT_ID || '',
};

// Initialize or retrieve existing Firebase App instance
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Authentication with Google Provider
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

// Cloud Firestore
// Use explicit database ID only if it's a valid database name (not an OAuth client ID or URL)
const rawDbId = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID?.trim();
const isValidDbId =
  Boolean(rawDbId) &&
  rawDbId !== '(default)' &&
  !rawDbId!.includes('.apps.googleusercontent.com') &&
  !rawDbId!.includes('http');

function createFirestoreInstance(): Firestore {
  const databaseId = isValidDbId ? rawDbId : undefined;

  if (typeof window === 'undefined') {
    return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  }

  try {
    const settings = {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    };
    return databaseId
      ? initializeFirestore(app, settings, databaseId)
      : initializeFirestore(app, settings);
  } catch {
    // Fallback gracefully if IndexedDB is unavailable, multi-tab init fails,
    // or Firestore was already initialized during HMR.
    try {
      const fallbackSettings = { localCache: memoryLocalCache() };
      return databaseId
        ? initializeFirestore(app, fallbackSettings, databaseId)
        : initializeFirestore(app, fallbackSettings);
    } catch {
      return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
    }
  }
}

export const db: Firestore = createFirestoreInstance();

export default app;

