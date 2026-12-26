'use client';

import React, { useEffect } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';

interface SaveSuccessToastProps {
  message?: string;
  onClose: () => void;
  duration?: number;
}

export function SaveSuccessToast({
  message = '✓ Reflection saved securely',
  onClose,
  duration = 3500,
}: SaveSuccessToastProps) {
  useEffect(() => {
    if (duration > 0) {
      const timer = setTimeout(() => {
        onClose();
      }, duration);
      return () => clearTimeout(timer);
    }
  }, [duration, onClose]);

  return (
    <div
      id="save-success-toast"
      role="status"
      aria-live="polite"
      onClick={onClose}
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-zinc-900/95 dark:bg-zinc-100/95 text-zinc-100 dark:text-zinc-900 border border-zinc-800 dark:border-zinc-200/80 pl-4 pr-2 py-1.5 rounded-full shadow-lg backdrop-blur-md flex items-center gap-2 text-xs sm:text-sm font-medium transition-all duration-200 cursor-pointer animate-in fade-in slide-in-from-bottom-3 select-none"
    >
      <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-700 shrink-0" />
      <span className="truncate max-w-[240px] sm:max-w-xs">{message}</span>
      <button
        type="button"
        id="dismiss-save-toast-btn"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-label="Dismiss notification"
        className={`min-h-6 min-w-6 inline-flex items-center justify-center rounded-full text-zinc-300 hover:text-white dark:text-zinc-600 dark:hover:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-colors cursor-pointer shrink-0 ${FOCUS_VISIBLE_RING_CLASSES}`}
      >
        <X aria-hidden="true" className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
