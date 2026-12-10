'use client';

import React, { useState } from 'react';
import { usePWAInstall } from '@/hooks/usePWAInstall';
import { Download, Share, PlusSquare, X } from 'lucide-react';
import {
  ModalDialog,
  ModalDialogTitle,
  ModalDialogDescription,
} from '@/components/ui/ModalDialog';

interface PWAInstallButtonProps {
  className?: string;
  variant?: 'sidebar' | 'pill' | 'minimal';
}

export function PWAInstallButton({
  className = '',
  variant = 'sidebar',
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isStandalone, isIOS, install } = usePWAInstall();
  const [showIOSModal, setShowIOSModal] = useState(false);

  // If already running inside standalone PWA mode, suppress install button
  if (isStandalone || isInstalled) {
    return null;
  }

  // Neither installable yet nor iOS Safari -> hide
  if (!isInstallable && !isIOS) {
    return null;
  }

  const handleInstallClick = async () => {
    if (isInstallable) {
      await install();
    } else if (isIOS) {
      setShowIOSModal(true);
    }
  };

  return (
    <>
      {variant === 'sidebar' && (
        <button
          id="pwa-install-sidebar-btn"
          type="button"
          onClick={handleInstallClick}
          className={`w-full eh-keycap px-3 rounded eh-label-lg flex items-center justify-between cursor-pointer ${className}`}
          title="Install Frankly as a standalone app"
        >
          <div className="flex items-center space-x-2">
            <Download className="w-4 h-4" />
            <span>Install App</span>
          </div>
          <span className="eh-label-sm text-[var(--on-surface-variant)] font-normal">PWA</span>
        </button>
      )}

      {variant === 'pill' && (
        <button
          id="pwa-install-pill-btn"
          type="button"
          onClick={handleInstallClick}
          className={`eh-keycap px-4 rounded eh-label-lg flex items-center space-x-2 cursor-pointer shrink-0 ${className}`}
        >
          <Download className="w-4 h-4" />
          <span>Install Frankly</span>
        </button>
      )}

      {variant === 'minimal' && (
        <button
          id="pwa-install-minimal-btn"
          type="button"
          onClick={handleInstallClick}
          className={`eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center cursor-pointer ${className}`}
          title="Install Write Frankly"
          aria-label="Install Write Frankly App"
        >
          <Download className="w-4 h-4" />
        </button>
      )}

      {/* iOS Safari Home Screen Instructions Modal */}
      <ModalDialog
        open={showIOSModal}
        onOpenChange={setShowIOSModal}
        variant="center"
        contentId="pwa-ios-instructions-modal"
        overlayClassName="items-end sm:items-center p-4 transition-opacity"
        contentClassName="max-w-sm rounded-lg bg-[var(--surface)] text-[var(--on-surface)] p-5 shadow-2xl border border-[var(--outline-control)] text-left relative"
      >
        <div className="flex items-start justify-between pb-3 border-b border-[var(--outline)] gap-2">
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded bg-[var(--primary)] text-[var(--on-primary)] border border-[#B59000] flex items-center justify-center font-bold text-sm shrink-0">
              F
            </div>
            <div>
              <ModalDialogTitle asChild>
                <h3 className="eh-title-md text-[var(--on-surface)]">Install Frankly</h3>
              </ModalDialogTitle>
              <ModalDialogDescription asChild>
                <p className="eh-body-sm text-[var(--on-surface-variant)]">Add to iPhone or iPad Home Screen</p>
              </ModalDialogDescription>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowIOSModal(false)}
            aria-label="Close install instructions"
            className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] -mt-1 -mr-1 rounded flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="py-4 space-y-3.5 eh-body-md text-[var(--on-surface-variant)]">
          <div className="flex items-start space-x-3">
            <div className="w-6 h-6 rounded-sm bg-[var(--surface-container)] border border-[var(--outline)] text-[var(--on-surface)] flex items-center justify-center shrink-0 eh-label-sm">
              1
            </div>
            <div className="leading-relaxed">
              Tap the <strong className="text-[var(--on-surface)] font-semibold">Share</strong> button <Share className="w-3.5 h-3.5 inline-block text-[var(--on-surface)] -mt-0.5" /> in the Safari toolbar at the bottom of the screen.
            </div>
          </div>

          <div className="flex items-start space-x-3">
            <div className="w-6 h-6 rounded-sm bg-[var(--surface-container)] border border-[var(--outline)] text-[var(--on-surface)] flex items-center justify-center shrink-0 eh-label-sm">
              2
            </div>
            <div className="leading-relaxed">
              Scroll down the menu and tap <strong className="text-[var(--on-surface)] font-semibold">Add to Home Screen</strong> <PlusSquare className="w-3.5 h-3.5 inline-block text-[var(--on-surface)] -mt-0.5" />.
            </div>
          </div>

          <div className="flex items-start space-x-3">
            <div className="w-6 h-6 rounded-sm bg-[var(--surface-container)] border border-[var(--outline)] text-[var(--on-surface)] flex items-center justify-center shrink-0 eh-label-sm">
              3
            </div>
            <div className="leading-relaxed">
              Tap <strong className="text-[var(--on-surface)] font-semibold">Add</strong> in the top right corner to launch Frankly in standalone fullscreen mode.
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowIOSModal(false)}
          className="w-full eh-keycap-primary rounded eh-label-lg cursor-pointer"
        >
          Got it
        </button>
      </ModalDialog>
    </>
  );
}
