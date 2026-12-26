'use client';

import React, { useEffect, useSyncExternalStore } from 'react';
import { WifiOff } from 'lucide-react';

function subscribeToOnlineStatus(callback: () => void) {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function getOnlineSnapshot() {
  return typeof navigator !== 'undefined' && 'onLine' in navigator
    ? navigator.onLine
    : true;
}

function getServerOnlineSnapshot() {
  return true;
}

export function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  navigator.serviceWorker
    .register('/sw.js', { scope: '/' })
    .then((registration) => {
      // Check for service worker updates periodically
      registration.onupdatefound = () => {
        const installingWorker = registration.installing;
        if (installingWorker) {
          installingWorker.onstatechange = () => {
            if (
              installingWorker.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              console.log('[PWA] New content available; please refresh.');
            }
          };
        }
      };
    })
    .catch((error) => {
      console.warn('[PWA] ServiceWorker registration failed:', error);
    });
}

export function setupServiceWorkerRegistration(): () => void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }

  if (typeof document !== 'undefined' && document.readyState === 'complete') {
    registerServiceWorker();
    return () => {};
  }

  const handleLoad = () => {
    registerServiceWorker();
  };

  window.addEventListener('load', handleLoad);
  return () => {
    window.removeEventListener('load', handleLoad);
  };
}

export function PWAProvider({ children }: { children: React.ReactNode }) {
  const isOnline = useSyncExternalStore(
    subscribeToOnlineStatus,
    getOnlineSnapshot,
    getServerOnlineSnapshot
  );

  useEffect(() => {
    return setupServiceWorkerRegistration();
  }, []);

  return (
    <>
      {children}
      {/* Non-intrusive offline status toast */}
      {!isOnline && (
        <div
          id="pwa-offline-indicator"
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-4 z-50 flex items-center space-x-2 rounded-xl bg-zinc-900/90 backdrop-blur-md px-3.5 py-2 text-xs font-medium text-zinc-100 shadow-lg border border-zinc-800 transition-all duration-300"
        >
          <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Offline Mode — Reflections stay safe on device</span>
        </div>
      )}
    </>
  );
}
