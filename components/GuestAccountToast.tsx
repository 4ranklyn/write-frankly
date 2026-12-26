'use client';

import React, { useEffect, useState } from 'react';
import { Sparkles, X, Pin } from 'lucide-react';
import { FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';

interface GuestAccountToastProps {
  onSignUp: () => void;
  onClose: () => void;
  message?: string;
  duration?: number;
  isSigningIn?: boolean;
}

export function GuestAccountToast({
  onSignUp,
  onClose,
  message = 'Entry saved locally. Create an encrypted account to sync across devices',
  duration = 0,
  isSigningIn = false,
}: GuestAccountToastProps) {
  const [isPaused, setIsPaused] = useState(false);
  const [isPinned, setIsPinned] = useState(false);

  useEffect(() => {
    if (duration > 0 && !isPaused && !isPinned) {
      const timer = setTimeout(() => {
        onClose();
      }, duration);
      return () => clearTimeout(timer);
    }
  }, [duration, isPaused, isPinned, onClose]);

  return (
    <aside
      id="guest-account-toast"
      role="status"
      aria-live="polite"
      aria-label="Account synchronization prompt"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onFocusCapture={() => setIsPaused(true)}
      onBlurCapture={() => setIsPaused(false)}
      className="fixed bottom-4 right-4 z-50 max-w-sm sm:max-w-md w-[calc(100%-2rem)] sm:w-auto bg-zinc-900/95 text-zinc-50 backdrop-blur-md rounded-2xl shadow-xl border border-zinc-800 p-3 sm:p-3.5 flex items-center justify-between gap-3 text-xs transition-all duration-200"
    >
      <div className="flex items-center space-x-2.5 min-w-0">
        <div className="w-6 h-6 rounded-lg bg-zinc-800 flex items-center justify-center shrink-0">
          <Sparkles aria-hidden="true" className="w-3.5 h-3.5 text-zinc-200" />
        </div>
        <p className="text-zinc-100 font-normal leading-snug">
          {message}
        </p>
      </div>
      <div className="flex items-center space-x-1.5 shrink-0">
        <button
          type="button"
          id="toast-create-account-btn"
          disabled={isSigningIn}
          aria-busy={isSigningIn}
          onClick={() => {
            onClose();
            onSignUp();
          }}
          className={`min-h-7 px-2.5 py-1.5 rounded-lg bg-white text-zinc-900 font-medium hover:bg-zinc-200 active:bg-zinc-300 transition-colors whitespace-nowrap text-xs cursor-pointer shadow-2xs disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS_VISIBLE_RING_CLASSES}`}
        >
          {isSigningIn ? 'Signing in...' : 'Create Account'}
        </button>
        {duration > 0 && (
          <button
            type="button"
            id="toast-keep-open-btn"
            aria-pressed={isPinned}
            onClick={() => setIsPinned((prev) => !prev)}
            aria-label={isPinned ? 'Resume auto-dismiss' : 'Keep notification open'}
            title={isPinned ? 'Notification pinned' : 'Keep notification open'}
            className={`min-h-7 min-w-7 inline-flex items-center justify-center p-1.5 rounded-md transition-colors cursor-pointer ${
              isPinned
                ? 'bg-zinc-700 text-white'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-800'
            } ${FOCUS_VISIBLE_RING_CLASSES}`}
          >
            <Pin aria-hidden="true" className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          id="toast-dismiss-btn"
          onClick={onClose}
          aria-label="Close notification"
          className={`min-h-7 min-w-7 inline-flex items-center justify-center p-1.5 rounded-md text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
        >
          <X aria-hidden="true" className="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
  );
}
