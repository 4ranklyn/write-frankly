'use client';

import React from 'react';
import { AlertCircle, RefreshCw, Loader2, X } from 'lucide-react';
import { formatErrorCopy } from '@/lib/error-formatter';
import { FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';

export interface SyncErrorBannerProps {
  errorMessage: string;
  onRetry: () => Promise<void> | void;
  isRetrying?: boolean;
  onDismiss?: () => void;
  isLocallySaved?: boolean;
}

export function SyncErrorBanner({
  errorMessage,
  onRetry,
  isRetrying = false,
  onDismiss,
  isLocallySaved,
}: SyncErrorBannerProps) {
  const { header, body } = formatErrorCopy(errorMessage, isLocallySaved);

  return (
    <div
      id="workspace-error-banner"
      role="alert"
      aria-live="assertive"
      className="bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-800 rounded-lg p-3 flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2.5 sm:gap-3 shadow-xs shrink-0 transition-all duration-200"
    >
      <div className="flex items-start sm:items-center space-x-2.5 min-w-0 flex-1">
        <AlertCircle aria-hidden="true" className="w-5 h-5 text-red-700 dark:text-red-400 shrink-0 mt-0.5 sm:mt-0" />
        <div className="flex flex-col sm:flex-row sm:items-baseline sm:space-x-1.5 min-w-0 flex-1">
          <span className="font-semibold text-red-900 dark:text-red-200 text-sm shrink-0">
            {header}:
          </span>
          <span className="text-red-800 dark:text-red-200 text-sm font-medium whitespace-normal break-words">
            {body}
          </span>
        </div>
      </div>

      <div className="flex items-center space-x-2 shrink-0 ml-auto sm:ml-0">
        <button
          type="button"
          id="retry-save-btn"
          onClick={onRetry}
          disabled={isRetrying}
          className={`min-h-7 bg-red-700 hover:bg-red-800 text-white text-xs font-semibold px-3 py-1.5 rounded-md shadow-sm active:scale-95 disabled:opacity-50 transition-all duration-150 flex items-center space-x-1.5 cursor-pointer disabled:cursor-not-allowed ${FOCUS_VISIBLE_RING_CLASSES}`}
          title="Retry saving reflection to cloud"
        >
          {isRetrying ? (
            <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <RefreshCw aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{isRetrying ? 'Retrying...' : 'Retry Save'}</span>
        </button>

        {onDismiss && (
          <button
            type="button"
            id="dismiss-error-banner-btn"
            onClick={onDismiss}
            aria-label="Dismiss error notice"
            title="Dismiss error notice"
            className={`min-h-7 min-w-7 inline-flex items-center justify-center p-1 rounded-md text-red-700 dark:text-red-300 hover:text-red-900 dark:hover:text-red-100 hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
          >
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}
