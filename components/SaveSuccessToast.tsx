'use client';

import React, { useEffect } from 'react';
import { CheckCircle2, X } from 'lucide-react';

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
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 eh-frosted text-[var(--on-surface)] pl-4 pr-1.5 py-1 rounded-full shadow-lg flex items-center gap-2 eh-label-lg transition-all duration-150 cursor-pointer animate-in fade-in slide-in-from-bottom-3 select-none"
    >
      <CheckCircle2 className="w-4 h-4 text-[var(--success)] shrink-0" />
      <span className="truncate max-w-[240px] sm:max-w-xs">{message}</span>
      <button
        type="button"
        id="dismiss-save-toast-btn"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-label="Dismiss notification"
        className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center cursor-pointer shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
