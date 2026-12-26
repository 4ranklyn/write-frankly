'use client';

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  signInWithPopup,
  signInAnonymously,
  signOut as fbSignOut,
  onAuthStateChanged,
} from 'firebase/auth';
import { auth, googleProvider } from '@/lib/firebase';
import { clearEncryptionKey } from '@/lib/journal-service';

export interface AppUser {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  isAnonymous?: boolean;
}

interface AuthContextType {
  user: AppUser | null;
  loading: boolean;
  isSigningIn: boolean;
  signInWithGoogle: () => Promise<void>;
  signInAsGuest: () => void;
  signOutUser: () => Promise<void>;
  error: string | null;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function readSavedGuestUser(): AppUser | null {
  if (typeof window === 'undefined') return null;
  const savedGuest = localStorage.getItem('reflect_guest_user');
  if (!savedGuest) return null;
  try {
    return JSON.parse(savedGuest) as AppUser;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const previousUidRef = useRef<string | null>(null);
  const isSigningInRef = useRef<boolean>(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(
      auth,
      (currentUser) => {
        const nextUid = currentUser?.uid ?? null;
        if (previousUidRef.current !== nextUid) {
          clearEncryptionKey();
          previousUidRef.current = nextUid;
        }

        if (currentUser) {
          setUser({
            uid: currentUser.uid,
            displayName: currentUser.displayName || (currentUser.isAnonymous ? 'Guest Explorer' : null),
            email: currentUser.email,
            photoURL: currentUser.photoURL,
            isAnonymous: Boolean(currentUser.isAnonymous),
          });
        } else {
          setUser(readSavedGuestUser());
        }
        setLoading(false);
      },
      (err) => {
        console.error('Firebase auth state error:', err);
        clearEncryptionKey();
        previousUidRef.current = null;
        setUser(readSavedGuestUser());
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  const signInWithGoogle = async () => {
    if (isSigningInRef.current) return;
    isSigningInRef.current = true;
    setError(null);
    setIsSigningIn(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (typeof window !== 'undefined') {
        localStorage.removeItem('reflect_guest_user');
      }
      if (cred.user) {
        if (previousUidRef.current !== cred.user.uid) {
          clearEncryptionKey();
          previousUidRef.current = cred.user.uid;
        }
        setUser({
          uid: cred.user.uid,
          displayName: cred.user.displayName,
          email: cred.user.email,
          photoURL: cred.user.photoURL,
          isAnonymous: false,
        });
      }
    } catch (err: unknown) {
      const errObj = err as { code?: string; message?: string };
      console.error('Google Sign-In error:', err);
      if (errObj.code === 'auth/popup-closed-by-user') {
        return;
      }
      if (
        errObj.code?.includes('requests-from-referer') ||
        errObj.message?.includes('requests-from-referer')
      ) {
        setError(
          'Google Sign-In is currently blocked by API Key HTTP referer restrictions for this Cloud Run preview URL. You can continue as a Guest, or authorize this domain in your Google Cloud Console API Key settings.'
        );
      } else {
        setError(
          errObj.message ||
            'Failed to connect with Google. You can continue as a Guest to use all reflection features.'
        );
      }
    } finally {
      isSigningInRef.current = false;
      setIsSigningIn(false);
    }
  };

  const signInAsGuest = () => {
    setError(null);
    clearEncryptionKey();
    previousUidRef.current = null;
    let guestId = typeof window !== 'undefined' ? localStorage.getItem('reflect_guest_id') : null;
    if (!guestId) {
      guestId = 'guest_' + Math.random().toString(36).substring(2, 11);
      if (typeof window !== 'undefined') {
        localStorage.setItem('reflect_guest_id', guestId);
      }
    }
    const guestUser: AppUser = {
      uid: guestId,
      displayName: 'Guest Explorer',
      email: 'guest@reflect.local',
      photoURL: null,
      isAnonymous: true,
    };
    if (typeof window !== 'undefined') {
      localStorage.setItem('reflect_guest_user', JSON.stringify(guestUser));
    }
    setUser(guestUser);

    // Attempt Firebase Anonymous Auth so guests can obtain a short-lived ID token
    // for rate-limited AI reflections when anonymous auth is enabled on the project.
    void signInAnonymously(auth).catch(() => {
      // Fall back silently to local-only guest mode if Anonymous Auth is disabled
    });
  };

  const signOutUser = async () => {
    setError(null);
    clearEncryptionKey();
    previousUidRef.current = null;
    if (typeof window !== 'undefined') {
      localStorage.removeItem('reflect_guest_user');
    }
    try {
      await fbSignOut(auth);
    } catch (err: unknown) {
      const errObj = err as { message?: string };
      console.error('Sign Out error:', err);
    }
    setUser(null);
  };

  const clearError = () => setError(null);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isSigningIn,
        signInWithGoogle,
        signInAsGuest,
        signOutUser,
        error,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
