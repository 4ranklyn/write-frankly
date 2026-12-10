'use client';

import React from 'react';
import { X, ShieldAlert, Sparkles } from 'lucide-react';
import {
  ModalDialog,
  ModalDialogTitle,
  ModalDialogDescription,
} from '@/components/ui/ModalDialog';
import {
  isGuestBannerDismissed,
  dismissGuestBanner,
  GUEST_BANNER_STORAGE_KEY,
  BANNER_DISMISS_THRESHOLD_MS,
} from '@/lib/guest-banner';

export {
  isGuestBannerDismissed,
  dismissGuestBanner,
  GUEST_BANNER_STORAGE_KEY,
  BANNER_DISMISS_THRESHOLD_MS,
};

interface GuestModeBannerProps {
  onSignUp: () => void;
  isOpen?: boolean;
  onClose?: () => void;
}

export function GuestModeBanner({ onSignUp, isOpen = false, onClose }: GuestModeBannerProps) {
  const handleDismiss = () => {
    dismissGuestBanner();
    if (onClose) onClose();
  };

  return (
    <ModalDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) handleDismiss();
      }}
      variant="center"
      overlayId="guest-mode-callout-banner"
      contentId="guest-mode-bottom-sheet"
      ariaLabel="Guest mode notice"
      overlayClassName="items-end sm:items-center p-0 sm:p-4"
      contentClassName="sm:max-w-sm bg-[var(--surface)] border border-[var(--outline-control)] rounded-t-xl sm:rounded-lg shadow-2xl p-5 text-[var(--on-surface)] animate-in slide-in-from-bottom-4 duration-200"
    >
      <div className="w-10 h-1 bg-[var(--outline-control)] rounded-full mx-auto mb-4 sm:hidden" />
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center space-x-2.5">
          <div className="w-9 h-9 rounded bg-[var(--primary-container)] border border-[var(--outline-control)] flex items-center justify-center text-[var(--on-primary-container)] shrink-0">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <div>
            <ModalDialogTitle asChild>
              <h3 className="eh-title-md text-[var(--on-surface)]">Local Mode</h3>
            </ModalDialogTitle>
            <p className="eh-body-sm text-[var(--on-surface-variant)]">Private to this browser</p>
          </div>
        </div>
        <button
          type="button"
          id="dismiss-guest-banner-btn"
          onClick={handleDismiss}
          aria-label="Close guest notice"
          className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] -mt-1 -mr-1 rounded flex items-center justify-center cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <ModalDialogDescription asChild>
        <p className="eh-body-md text-[var(--on-surface-variant)] mt-3">
          You are in local mode. Create an account to sync your reflections across devices securely.
        </p>
      </ModalDialogDescription>

      <div className="mt-5 space-y-2">
        <button
          type="button"
          onClick={() => {
            handleDismiss();
            onSignUp();
          }}
          className="w-full eh-keycap-primary px-4 rounded eh-label-lg flex items-center justify-center space-x-2 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          <span>Create an account to sync</span>
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          className="w-full eh-keycap-ghost px-4 rounded eh-label-lg cursor-pointer"
        >
          Continue writing locally
        </button>
      </div>
    </ModalDialog>
  );
}
