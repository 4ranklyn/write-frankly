'use client';

import React from 'react';
import { AlertCircle, RefreshCw, Loader2, X } from 'lucide-react';
import { formatErrorCopy } from '@/lib/error-formatter';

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
      className="bg-[var(--error-container)] text-[var(--on-error-container)] border-b border-[var(--error)] px-4 py-2.5 flex items-center justify-between gap-3 shrink-0 transition-all duration-150"
    >
      <div className="flex items-center space-x-2.5 min-w-0">
        <AlertCircle className="w-5 h-5 text-[var(--error)] dark:text-[var(--on-error-container)] shrink-0" />
        <div className="flex flex-col sm:flex-row sm:items-baseline sm:space-x-1.5 min-w-0">
          <span className="eh-label-lg shrink-0">
            {header}:
          </span>
          <span className="eh-body-md truncate sm:whitespace-normal">
            {body}
          </span>
        </div>
      </div>

      <div className="flex items-center space-x-2 shrink-0">
        <button
          type="button"
          id="retry-save-btn"
          onClick={onRetry}
          disabled={isRetrying}
          className="eh-keycap-danger eh-label-md px-3.5 rounded disabled:opacity-50 flex items-center space-x-1.5 cursor-pointer disabled:cursor-not-allowed"
          title="Retry saving reflection to cloud"
        >
          {isRetrying ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5 shrink-0" />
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
            className="eh-focus-ring w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center text-[var(--on-error-container)] hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}
