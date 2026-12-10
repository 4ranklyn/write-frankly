'use client';

import React, { useEffect } from 'react';
import { Sparkles, X } from 'lucide-react';

interface GuestAccountToastProps {
  onSignUp: () => void;
  onClose: () => void;
  message?: string;
  duration?: number;
}

export function GuestAccountToast({
  onSignUp,
  onClose,
  message = 'Entry saved locally. Create an encrypted account to sync across devices',
  duration = 7000,
}: GuestAccountToastProps) {
  useEffect(() => {
    if (duration > 0) {
      const timer = setTimeout(() => {
        onClose();
      }, duration);
      return () => clearTimeout(timer);
    }
  }, [duration, onClose]);

  return (
    <aside
      id="guest-account-toast"
      role="alert"
      aria-live="polite"
      aria-label="Account synchronization prompt"
      className="fixed bottom-4 right-4 z-50 max-w-sm sm:max-w-md w-[calc(100%-2rem)] sm:w-auto eh-frosted rounded-lg shadow-xl p-3 sm:p-3.5 flex items-center justify-between gap-3 text-[var(--on-surface)] transition-all duration-150"
    >
      <div className="flex items-center space-x-2.5 min-w-0">
        <div className="w-8 h-8 rounded bg-[var(--primary-container)] text-[var(--on-primary-container)] border border-[var(--outline-control)] flex items-center justify-center shrink-0">
          <Sparkles className="w-4 h-4" />
        </div>
        <p className="eh-body-sm text-[var(--on-surface)] leading-snug">
          {message}
        </p>
      </div>
      <div className="flex items-center space-x-1.5 shrink-0">
        <button
          type="button"
          id="toast-create-account-btn"
          onClick={() => {
            onClose();
            onSignUp();
          }}
          className="eh-keycap-primary px-3 rounded eh-label-md whitespace-nowrap cursor-pointer"
        >
          Create Account
        </button>
        <button
          type="button"
          id="toast-dismiss-btn"
          onClick={onClose}
          aria-label="Close notification"
          className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </aside>
  );
}
