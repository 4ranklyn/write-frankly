'use client';

import React, { useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  ModalDialog,
  ModalDialogDescription,
  ModalDialogTitle,
} from '@/components/ui/ModalDialog';
import { StatusRegion } from '@/components/ui/StatusRegion';
import { FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';
import {
  changeUserPassphrase,
  clearEncryptionKey,
  rotateUserRecoveryKey,
} from '@/lib/journal-service';

type SecurityTab = 'passphrase' | 'recovery';

export interface VaultSecurityModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  onLockVault?: () => void;
  onCloseAutoFocus?: React.ComponentPropsWithoutRef<typeof ModalDialog>['onCloseAutoFocus'];
}

export function VaultSecurityModal({
  open,
  onOpenChange,
  userId,
  onLockVault,
  onCloseAutoFocus,
}: VaultSecurityModalProps) {
  const [activeTab, setActiveTab] = useState<SecurityTab>('passphrase');
  const [currentPassphrase, setCurrentPassphrase] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [confirmNewPassphrase, setConfirmNewPassphrase] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [rotatedRecoveryKey, setRotatedRecoveryKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState('');

  const resetFormState = () => {
    setCurrentPassphrase('');
    setNewPassphrase('');
    setConfirmNewPassphrase('');
    setShowCurrent(false);
    setShowNew(false);
    setSubmitting(false);
    setError(null);
    setSuccessMessage(null);
    setRotatedRecoveryKey(null);
    setCopiedKey(false);
    setStatusAnnouncement('');
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetFormState();
    }
    onOpenChange(nextOpen);
  };

  const switchTab = (tab: SecurityTab) => {
    setActiveTab(tab);
    setError(null);
    setSuccessMessage(null);
    setRotatedRecoveryKey(null);
    setCurrentPassphrase('');
    setNewPassphrase('');
    setConfirmNewPassphrase('');
  };

  const handleChangePassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    setRotatedRecoveryKey(null);

    if (!currentPassphrase) {
      setError('Please enter your current passphrase.');
      return;
    }
    if (newPassphrase.length < 8) {
      setError('New passphrase must be at least 8 characters long.');
      return;
    }
    if (newPassphrase !== confirmNewPassphrase) {
      setError('New passphrases do not match.');
      return;
    }

    setSubmitting(true);
    setStatusAnnouncement('Updating your vault passphrase...');
    try {
      const result = await changeUserPassphrase(userId, currentPassphrase, newPassphrase);
      setCurrentPassphrase('');
      setNewPassphrase('');
      setConfirmNewPassphrase('');
      if (result.recoveryKey) {
        setRotatedRecoveryKey(result.recoveryKey);
        setSuccessMessage(
          'Your passphrase is updated and your vault was upgraded. Save your fresh recovery key below.'
        );
      } else {
        setSuccessMessage('Your passphrase has been updated.');
      }
      setStatusAnnouncement('Vault passphrase updated successfully.');
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to update passphrase.';
      const cleanMsg = rawMsg.replace(/^[A-Z0-9_]+:\s*/, '');
      setError(cleanMsg);
      setStatusAnnouncement(cleanMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRotateRecoveryKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    setRotatedRecoveryKey(null);

    if (!currentPassphrase) {
      setError('Please enter your current passphrase to generate a new recovery key.');
      return;
    }

    setSubmitting(true);
    setStatusAnnouncement('Generating a fresh recovery key...');
    try {
      const result = await rotateUserRecoveryKey(userId, currentPassphrase);
      setCurrentPassphrase('');
      setRotatedRecoveryKey(result.recoveryKey);
      setSuccessMessage('Your recovery key has been rotated. Your previous recovery key no longer works.');
      setStatusAnnouncement('New recovery key generated. Please store it safely.');
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to rotate recovery key.';
      const cleanMsg = rawMsg.replace(/^[A-Z0-9_]+:\s*/, '');
      setError(cleanMsg);
      setStatusAnnouncement(cleanMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyRecoveryKey = async () => {
    if (!rotatedRecoveryKey || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(rotatedRecoveryKey);
      setCopiedKey(true);
      setStatusAnnouncement('Recovery key copied to clipboard.');
      setTimeout(() => setCopiedKey(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleLockVaultNow = () => {
    clearEncryptionKey();
    handleOpenChange(false);
    onLockVault?.();
  };

  return (
    <ModalDialog
      open={open}
      onOpenChange={handleOpenChange}
      variant="center"
      overlayId="vault-security-modal-overlay"
      contentId="vault-security-modal-content"
      contentClassName="max-w-md"
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div className="bg-white border border-zinc-200 rounded-2xl shadow-xl overflow-hidden text-zinc-900">
        <StatusRegion id="vault-security-status" message={statusAnnouncement} />

        {/* Header */}
        <div className="px-6 pt-5 pb-4 border-b border-zinc-100 flex items-start justify-between gap-3">
          <div className="flex items-start space-x-3">
            <div className="w-9 h-9 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <ModalDialogTitle className="text-base font-semibold text-zinc-950">
                Vault Security
              </ModalDialogTitle>
              <ModalDialogDescription className="text-xs text-zinc-500 mt-0.5">
                Update your passphrase, rotate your recovery key, or lock your session.
              </ModalDialogDescription>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleOpenChange(false)}
            aria-label="Close vault security"
            className={`min-h-6 min-w-6 p-1.5 rounded-lg text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 transition-colors cursor-pointer flex items-center justify-center ${FOCUS_VISIBLE_RING_CLASSES}`}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Mode tabs */}
        <div className="px-6 pt-4">
          <div
            role="tablist"
            aria-label="Vault security actions"
            className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-zinc-100"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'passphrase'}
              onClick={() => switchTab('passphrase')}
              className={`py-1.5 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'passphrase'
                  ? 'bg-white text-zinc-950 shadow-2xs'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Change passphrase
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'recovery'}
              onClick={() => switchTab('recovery')}
              className={`py-1.5 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'recovery'
                  ? 'bg-white text-zinc-950 shadow-2xs'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Rotate recovery key
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="px-6 py-4 space-y-4">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
            >
              {error}
            </div>
          )}

          {successMessage && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
              {successMessage}
            </div>
          )}

          {rotatedRecoveryKey && (
            <div className="p-3.5 rounded-lg bg-zinc-50 border border-zinc-200 space-y-2">
              <p
                id="vault-modal-rotated-recovery-key"
                className="font-mono text-xs text-zinc-900 break-all select-all leading-relaxed"
              >
                {rotatedRecoveryKey}
              </p>
              <button
                type="button"
                onClick={handleCopyRecoveryKey}
                className="inline-flex items-center space-x-1.5 text-xs font-medium text-zinc-700 hover:text-zinc-950 cursor-pointer"
              >
                {copiedKey ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    <span className="text-emerald-700">Copied to clipboard</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copy recovery key</span>
                  </>
                )}
              </button>
            </div>
          )}

          {activeTab === 'passphrase' && (
            <form onSubmit={handleChangePassphrase} className="space-y-3" noValidate>
              <div>
                <label
                  htmlFor="vault-current-passphrase"
                  className="block text-xs font-medium text-zinc-700 mb-1"
                >
                  Current passphrase
                </label>
                <div className="relative">
                  <input
                    id="vault-current-passphrase"
                    type={showCurrent ? 'text' : 'password'}
                    value={currentPassphrase}
                    onChange={(e) => setCurrentPassphrase(e.target.value)}
                    autoComplete="current-password"
                    placeholder="Enter current passphrase"
                    disabled={submitting}
                    className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 pr-9 text-sm text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent((v) => !v)}
                    aria-label={showCurrent ? 'Hide current passphrase' : 'Show current passphrase'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                  >
                    {showCurrent ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="vault-new-passphrase"
                  className="block text-xs font-medium text-zinc-700 mb-1"
                >
                  New passphrase (at least 8 characters)
                </label>
                <div className="relative">
                  <input
                    id="vault-new-passphrase"
                    type={showNew ? 'text' : 'password'}
                    value={newPassphrase}
                    onChange={(e) => setNewPassphrase(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Enter new passphrase"
                    disabled={submitting}
                    className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 pr-9 text-sm text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew((v) => !v)}
                    aria-label={showNew ? 'Hide new passphrase' : 'Show new passphrase'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                  >
                    {showNew ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="vault-confirm-new-passphrase"
                  className="block text-xs font-medium text-zinc-700 mb-1"
                >
                  Confirm new passphrase
                </label>
                <input
                  id="vault-confirm-new-passphrase"
                  type={showNew ? 'text' : 'password'}
                  value={confirmNewPassphrase}
                  onChange={(e) => setConfirmNewPassphrase(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Re-enter new passphrase"
                  disabled={submitting}
                  className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
                />
              </div>

              <button
                id="vault-change-passphrase-btn"
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-zinc-900 hover:bg-black text-white text-sm font-medium flex items-center justify-center space-x-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Updating passphrase...</span>
                  </>
                ) : (
                  <span>Update passphrase</span>
                )}
              </button>
            </form>
          )}

          {activeTab === 'recovery' && (
            <form onSubmit={handleRotateRecoveryKey} className="space-y-3" noValidate>
              <p className="text-xs text-zinc-600 leading-relaxed">
                Generate a fresh recovery key if you lost your previous one. Your old recovery key
                will immediately stop working.
              </p>

              <div>
                <label
                  htmlFor="vault-rotate-current-passphrase"
                  className="block text-xs font-medium text-zinc-700 mb-1"
                >
                  Current passphrase
                </label>
                <div className="relative">
                  <input
                    id="vault-rotate-current-passphrase"
                    type={showCurrent ? 'text' : 'password'}
                    value={currentPassphrase}
                    onChange={(e) => setCurrentPassphrase(e.target.value)}
                    autoComplete="current-password"
                    placeholder="Enter current passphrase"
                    disabled={submitting}
                    className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 pr-9 text-sm text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent((v) => !v)}
                    aria-label={showCurrent ? 'Hide current passphrase' : 'Show current passphrase'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                  >
                    {showCurrent ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <button
                id="vault-rotate-recovery-btn"
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-zinc-900 hover:bg-black text-white text-sm font-medium flex items-center justify-center space-x-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Generating recovery key...</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" aria-hidden="true" />
                    <span>Generate new recovery key</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        {/* Footer: Lock vault now */}
        <div className="px-6 py-3.5 bg-zinc-50 border-t border-zinc-100 flex items-center justify-between">
          <span className="text-xs text-zinc-500">Clear unlocked key from memory</span>
          <button
            id="vault-lock-now-btn"
            type="button"
            onClick={handleLockVaultNow}
            className={`min-h-7 inline-flex items-center space-x-1.5 text-xs font-medium text-zinc-700 hover:text-zinc-950 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
          >
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Lock vault now</span>
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}

export const VaultSettingsModal = VaultSecurityModal;
