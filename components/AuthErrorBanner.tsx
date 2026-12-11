'use client';

import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';
import { FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';

export interface AuthErrorBannerProps {
  error: string;
  onRetry: () => void | Promise<void>;
  onDismiss: () => void;
  isSigningIn?: boolean;
  isGuest?: boolean;
}

export function AuthErrorBanner({
  error,
  onRetry,
  onDismiss,
  isSigningIn = false,
  isGuest = false,
}: AuthErrorBannerProps) {
  const showLocalReassurance =
    isGuest && !error.toLowerCase().includes('saved locally');

  return (
    <div
      id="dashboard-auth-error-banner"
      role="alert"
      aria-live="assertive"
      className="mx-4 sm:mx-6 mt-3 mb-1 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 shrink-0"
    >
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        <AlertTriangle
          aria-hidden="true"
          className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5 sm:mt-0"
        />
        <p className="text-xs text-rose-900 dark:text-rose-100 leading-snug">
          <span className="font-semibold text-rose-950 dark:text-rose-50">
            Authentication Notice:
          </span>{' '}
          {error}
          {showLocalReassurance
            ? ' Your reflection is safely saved locally in this browser.'
            : ''}
        </p>
      </div>

      <div className="flex items-center justify-end gap-2 shrink-0">
        <button
          id="auth-notice-retry-btn"
          type="button"
          onClick={onRetry}
          disabled={isSigningIn}
          aria-busy={isSigningIn}
          className={`bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-900 text-xs font-medium px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS_VISIBLE_RING_CLASSES}`}
        >
          {isSigningIn ? 'Signing in...' : 'Try Again'}
        </button>
        <IconButton
          id="auth-notice-dismiss-btn"
          ariaLabel="Dismiss authentication notice"
          title="Dismiss authentication notice"
          onClick={onDismiss}
          className="text-rose-500 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-200 hover:bg-rose-100/70 dark:hover:bg-rose-900/40 p-1 rounded-md transition-colors"
        >
          <X className="w-4 h-4" />
        </IconButton>
      </div>
    </div>
  );
}
