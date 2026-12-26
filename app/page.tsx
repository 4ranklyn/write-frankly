'use client';

import '@/lib/fetch-guard';
import React, { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { LandingPage } from '@/components/LandingPage';
import { PassphraseGate } from '@/components/PassphraseGate';
import { hasEncryptionKey } from '@/lib/journal-service';
import { Sparkles } from 'lucide-react';

function SanctuaryLoadingFallback() {
  return (
    <div className="min-h-screen bg-[#fafafa] flex flex-col items-center justify-center space-y-3">
      <div className="w-10 h-10 rounded-2xl bg-zinc-900 flex items-center justify-center text-white shadow-2xs animate-pulse">
        <Sparkles className="w-4 h-4 text-zinc-100" />
      </div>
      <p className="text-xs font-medium text-text-muted">
        Loading your reflection sanctuary...
      </p>
    </div>
  );
}

const Dashboard = dynamic(
  () => import('@/components/Dashboard').then((mod) => mod.Dashboard),
  {
    ssr: false,
    loading: () => <SanctuaryLoadingFallback />,
  }
);

function AppContent() {
  const { user, loading, signOutUser } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [unlockedUid, setUnlockedUid] = useState<string | null>(null);

  // Default sidebar to open on desktop viewports (>= 768px)
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSidebarOpen(true);
    }
  }, []);

  // Reset unlocked UI state whenever user signs out or changes account
  useEffect(() => {
    if (!user || user.isAnonymous || user.uid.startsWith('guest_')) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUnlockedUid(null);
      return;
    }
    if (unlockedUid && unlockedUid !== user.uid) {
      setUnlockedUid(null);
    }
  }, [user, unlockedUid]);

  // Loading state only during initial auth hydration (never unmount Dashboard during interactive sign-in)
  if (loading && !user) {
    return <SanctuaryLoadingFallback />;
  }

  // If user is not authenticated, display the landing page with Google Sign-In
  if (!user) {
    return <LandingPage />;
  }

  const isGuest = Boolean(user.isAnonymous || user.uid.startsWith('guest_'));
  const isVaultUnlocked = isGuest || (unlockedUid === user.uid && hasEncryptionKey(user.uid));

  if (!isVaultUnlocked) {
    return (
      <PassphraseGate
        user={user}
        onUnlocked={() => setUnlockedUid(user.uid)}
        onSignOut={async () => {
          setUnlockedUid(null);
          await signOutUser();
        }}
      />
    );
  }

  // Authenticated & unlocked (or Guest) user experience
  return (
    <div className="h-screen flex flex-col bg-[#fafafa] text-zinc-900 selection:bg-zinc-200 selection:text-zinc-900 overflow-hidden">
      <Dashboard
        sidebarOpen={sidebarOpen}
        onCloseSidebar={() => setSidebarOpen(false)}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
        onLockVault={() => setUnlockedUid(null)}
      />
    </div>
  );
}

export default function HomePage() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
