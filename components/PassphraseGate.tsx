'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Lock,
  ShieldCheck,
  ShieldAlert,
  KeyRound,
  Eye,
  EyeOff,
  Copy,
  Check,
  Loader2,
  LogOut,
  Sparkles,
  WifiOff,
  RefreshCw,
} from 'lucide-react';
import type { AppUser } from '@/context/AuthContext';
import { isWebCryptoSupported } from '@/lib/crypto';
import {
  getUserEncryptionMetadataWithSource,
  recoverWithRecoveryKey,
  resetPassphraseWithRecoveryKey,
  setupUserPassphrase,
  unlockUserPassphrase,
} from '@/lib/journal-service';
import { StatusRegion } from '@/components/ui/StatusRegion';

type GateMode =
  | 'checking'
  | 'unsupported'
  | 'error'
  | 'setup'
  | 'recovery-backup'
  | 'unlock'
  | 'recover'
  | 'reset-passphrase';

export interface PassphraseGateProps {
  user: AppUser;
  onUnlocked: () => void;
  onSignOut: () => Promise<void> | void;
}

export function PassphraseGate({ user, onUnlocked, onSignOut }: PassphraseGateProps) {
  const [mode, setMode] = useState<GateMode>('checking');
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState<string | null>(null);
  const [migratedCount, setMigratedCount] = useState<number>(0);
  const [hasSavedRecoveryKey, setHasSavedRecoveryKey] = useState(false);
  const [copiedRecoveryKey, setCopiedRecoveryKey] = useState(false);
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [showConfirmPassphrase, setShowConfirmPassphrase] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOfflineMetadata, setIsOfflineMetadata] = useState(false);
  const [isRecoveryResetFlow, setIsRecoveryResetFlow] = useState(false);
  const [liveStatusMessage, setLiveStatusMessage] = useState('Checking your private vault...');
  const [retryNonce, setRetryNonce] = useState(0);

  // Held strictly in component memory during the recover -> reset-passphrase transition
  const verifiedRecoveryKeyRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      verifiedRecoveryKeyRef.current = null;
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function loadMetadata() {
      if (!isWebCryptoSupported()) {
        await Promise.resolve();
        if (!active) return;
        setMode('unsupported');
        setLiveStatusMessage('Private encryption is not available in this browser.');
        return;
      }

      try {
        const { metadata, source } = await getUserEncryptionMetadataWithSource(user.uid);
        if (!active) return;

        if (metadata) {
          const offline = source === 'cache';
          setIsOfflineMetadata(offline);
          setMode('unlock');
          setLiveStatusMessage(
            offline
              ? 'You are offline. Enter your passphrase to open reflections saved on this device.'
              : 'Vault ready. Enter your passphrase to unlock your journal.'
          );
        } else {
          setIsOfflineMetadata(false);
          setMode('setup');
          setLiveStatusMessage('Create a passphrase to protect your journal.');
        }
      } catch {
        if (!active) return;
        setError(
          'We could not connect to load your vault settings. Check your internet connection and try again.'
        );
        setMode('error');
        setLiveStatusMessage('Unable to reach your vault. Check your connection and retry.');
      }
    }

    void loadMetadata();
    return () => {
      active = false;
    };
  }, [user.uid, retryNonce]);

  const handleRetryCheck = () => {
    setError(null);
    setIsOfflineMetadata(false);
    setMode('checking');
    setLiveStatusMessage('Checking your private vault...');
    setRetryNonce((n) => n + 1);
  };

  const handleSignOutClick = async () => {
    verifiedRecoveryKeyRef.current = null;
    setPassphrase('');
    setConfirmPassphrase('');
    setRecoveryKeyInput('');
    setGeneratedRecoveryKey(null);
    await onSignOut();
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (passphrase.length < 8) {
      setError('Please enter a passphrase of at least 8 characters.');
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setError('Passphrases do not match. Please re-enter.');
      return;
    }

    setSubmitting(true);
    setLiveStatusMessage('Creating your private vault...');
    try {
      const result = await setupUserPassphrase(user.uid, passphrase);
      setGeneratedRecoveryKey(result.recoveryKey);
      setMigratedCount(result.migratedCount);
      setIsRecoveryResetFlow(false);
      setHasSavedRecoveryKey(false);
      setPassphrase('');
      setConfirmPassphrase('');
      setMode('recovery-backup');
      setLiveStatusMessage('Vault created. Save your recovery key before continuing.');
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to create your private vault.';
      const cleanMsg = rawMsg.replace(/^[A-Z0-9_]+:\s*/, '');
      setError(cleanMsg);
      setLiveStatusMessage(cleanMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!passphrase) {
      setError('Please enter your journal passphrase.');
      return;
    }

    setSubmitting(true);
    setLiveStatusMessage('Unlocking your journal...');
    try {
      await unlockUserPassphrase(user.uid, passphrase);
      setPassphrase('');
      setLiveStatusMessage('Journal unlocked.');
      onUnlocked();
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to unlock your journal.';
      const cleanMsg = rawMsg.replace(/^[A-Z0-9_]+:\s*/, '');
      setError(cleanMsg);
      setLiveStatusMessage(cleanMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedKey = recoveryKeyInput.trim();
    if (!trimmedKey) {
      setError('Please enter your recovery key.');
      return;
    }

    setSubmitting(true);
    setLiveStatusMessage('Verifying your recovery key...');
    try {
      const result = await recoverWithRecoveryKey(user.uid, trimmedKey);
      verifiedRecoveryKeyRef.current = trimmedKey;
      setMigratedCount(result.migratedCount);
      setRecoveryKeyInput('');
      setPassphrase('');
      setConfirmPassphrase('');
      setShowPassphrase(false);
      setShowConfirmPassphrase(false);
      setIsRecoveryResetFlow(true);
      setMode('reset-passphrase');
      setLiveStatusMessage('Recovery key verified. Set a new passphrase to continue.');
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to verify your recovery key.';
      const cleanMsg = rawMsg.replace(/^[A-Z0-9_]+:\s*/, '');
      setError(cleanMsg);
      setLiveStatusMessage(cleanMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassphraseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (passphrase.length < 8) {
      setError('Please enter a passphrase of at least 8 characters.');
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setError('Passphrases do not match. Please re-enter.');
      return;
    }

    const activeRecoveryKey = verifiedRecoveryKeyRef.current;
    if (!activeRecoveryKey) {
      setError('Your recovery session expired. Please enter your recovery key again.');
      setMode('recover');
      return;
    }

    setSubmitting(true);
    setLiveStatusMessage('Saving your new passphrase and generating a fresh recovery key...');
    try {
      const result = await resetPassphraseWithRecoveryKey(
        user.uid,
        activeRecoveryKey,
        passphrase
      );
      verifiedRecoveryKeyRef.current = null;
      setGeneratedRecoveryKey(result.recoveryKey);
      setHasSavedRecoveryKey(false);
      setCopiedRecoveryKey(false);
      setPassphrase('');
      setConfirmPassphrase('');
      setMode('recovery-backup');
      setLiveStatusMessage('Passphrase updated. Save your fresh recovery key before continuing.');
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : 'Unable to update your passphrase right now.';
      const cleanMsg = rawMsg.replace(/^[A-Z0-9_]+:\s*/, '');
      setError(cleanMsg);
      setLiveStatusMessage(cleanMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyRecoveryKey = async () => {
    if (!generatedRecoveryKey || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(generatedRecoveryKey);
      setCopiedRecoveryKey(true);
      setLiveStatusMessage('Recovery key copied to clipboard.');
      setTimeout(() => setCopiedRecoveryKey(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      id="passphrase-gate-screen"
      className="min-h-screen bg-[#f9f9f7] text-zinc-900 flex flex-col items-center justify-center px-4 py-10 selection:bg-zinc-200 selection:text-zinc-900"
    >
      <StatusRegion id="passphrase-gate-status" message={liveStatusMessage} />

      <div className="w-full max-w-[472px]">
        {/* Brand header */}
        <div className="flex items-center justify-center space-x-2.5 mb-6">
          <div className="w-8 h-8 rounded-lg bg-zinc-900 flex items-center justify-center text-zinc-50 shadow-xs">
            <Sparkles className="w-4 h-4 text-zinc-100" />
          </div>
          <span className="font-semibold text-xl tracking-tight text-zinc-900">
            Write Frankly
          </span>
        </div>

        <div className="bg-white border border-zinc-200/90 rounded-xl shadow-[0_4px_20px_-2px_rgba(24,24,27,0.04)] p-6 sm:p-8">
          {mode === 'checking' && (
            <div className="py-10 flex flex-col items-center justify-center space-y-3 text-center">
              <Loader2 className="w-6 h-6 text-zinc-700 animate-spin" aria-hidden="true" />
              <p className="text-sm font-medium text-zinc-800">Checking your private vault...</p>
              <p className="text-xs text-zinc-500">Getting your account ready</p>
            </div>
          )}

          {mode === 'unsupported' && (
            <div className="space-y-4">
              <div className="w-10 h-10 rounded-lg bg-red-50 border border-red-200 flex items-center justify-center text-red-600">
                <ShieldAlert className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-lg font-semibold text-zinc-950">
                  Private encryption unavailable
                </h1>
                <p className="mt-1.5 text-sm text-zinc-600 leading-relaxed">
                  Write Frankly needs a secure browser connection (HTTPS or localhost) to lock your
                  journal on this device. Cloud saving is paused so your reflections stay private.
                </p>
              </div>
            </div>
          )}

          {mode === 'error' && (
            <div className="space-y-4">
              <div className="flex items-start space-x-3.5">
                <div className="w-10 h-10 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
                  <WifiOff className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-zinc-950">
                    Could not reach your vault
                  </h1>
                  <p className="mt-1 text-sm text-zinc-600 leading-relaxed">
                    {error ||
                      'We could not connect to load your vault settings. Check your internet connection and try again.'}
                  </p>
                </div>
              </div>

              <button
                id="retry-vault-check-btn"
                type="button"
                onClick={handleRetryCheck}
                className="w-full py-2.5 px-4 rounded-lg bg-zinc-900 hover:bg-black text-white text-sm font-medium shadow-xs flex items-center justify-center space-x-2 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>Retry connection</span>
              </button>
            </div>
          )}

          {mode === 'setup' && (
            <form onSubmit={handleSetupSubmit} className="space-y-4" noValidate>
              <div className="flex items-start space-x-3.5">
                <div className="w-10 h-10 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-zinc-950">
                    Set your journal passphrase
                  </h1>
                  <p className="mt-1 text-sm text-zinc-500 leading-relaxed">
                    Your passphrase locks your journal on this device. We never see or store your
                    passphrase on our servers.
                  </p>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
                >
                  {error}
                </div>
              )}

              <div className="space-y-3.5">
                <div>
                  <label
                    htmlFor="setup-passphrase-input"
                    className="block text-sm font-medium text-zinc-800 mb-1.5"
                  >
                    Passphrase (at least 8 characters)
                  </label>
                  <div className="relative">
                    <input
                      id="setup-passphrase-input"
                      type={showPassphrase ? 'text' : 'password'}
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      autoComplete="new-password"
                      placeholder="Enter a strong passphrase"
                      disabled={submitting}
                      className="w-full rounded-lg border border-zinc-200 bg-zinc-100/70 px-3.5 py-2.5 pr-10 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassphrase((v) => !v)}
                      aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                    >
                      {showPassphrase ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="confirm-passphrase-input"
                    className="block text-sm font-medium text-zinc-800 mb-1.5"
                  >
                    Confirm passphrase
                  </label>
                  <div className="relative">
                    <input
                      id="confirm-passphrase-input"
                      type={showConfirmPassphrase ? 'text' : 'password'}
                      value={confirmPassphrase}
                      onChange={(e) => setConfirmPassphrase(e.target.value)}
                      autoComplete="new-password"
                      placeholder="Re-enter your passphrase"
                      disabled={submitting}
                      className="w-full rounded-lg border border-zinc-200 bg-zinc-100/70 px-3.5 py-2.5 pr-10 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassphrase((v) => !v)}
                      aria-label={
                        showConfirmPassphrase ? 'Hide confirm passphrase' : 'Show confirm passphrase'
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                    >
                      {showConfirmPassphrase ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <button
                id="setup-passphrase-submit-btn"
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-zinc-900 hover:bg-black text-white text-sm font-medium shadow-xs flex items-center justify-center space-x-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Creating your vault...</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" aria-hidden="true" />
                    <span>Create private vault</span>
                  </>
                )}
              </button>
            </form>
          )}

          {mode === 'reset-passphrase' && (
            <form onSubmit={handleResetPassphraseSubmit} className="space-y-4" noValidate>
              <div>
                <p className="text-xs font-medium text-zinc-500">
                  Step 2 of 3 · Reset passphrase
                </p>
              </div>

              <div className="flex items-start space-x-3.5">
                <div className="w-10 h-10 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0 mt-0.5">
                  <Lock className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h1 className="text-xl font-semibold text-zinc-950 tracking-tight">
                    Set a new passphrase
                  </h1>
                  <p className="mt-1 text-sm text-zinc-600 leading-relaxed">
                    Your recovery key is verified. Choose a new passphrase so you do not need your
                    recovery key next time.
                  </p>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
                >
                  {error}
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="reset-new-passphrase-input"
                    className="block text-sm font-medium text-zinc-900 mb-1.5"
                  >
                    New passphrase (at least 8 characters)
                  </label>
                  <div className="relative">
                    <input
                      id="reset-new-passphrase-input"
                      type={showPassphrase ? 'text' : 'password'}
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      autoComplete="new-password"
                      placeholder="Enter a new passphrase"
                      disabled={submitting}
                      className="w-full rounded-lg bg-zinc-100/80 border border-transparent px-3.5 py-2.5 pr-10 text-sm text-zinc-900 placeholder:text-zinc-500 focus:bg-white focus:border-zinc-900 focus:ring-1 focus:ring-zinc-900 focus:outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassphrase((v) => !v)}
                      aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                      className="absolute inset-y-0 right-0 flex items-center pr-3 text-zinc-500 hover:text-zinc-900 transition-colors cursor-pointer"
                    >
                      {showPassphrase ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="reset-confirm-passphrase-input"
                    className="block text-sm font-medium text-zinc-900 mb-1.5"
                  >
                    Confirm new passphrase
                  </label>
                  <div className="relative">
                    <input
                      id="reset-confirm-passphrase-input"
                      type={showConfirmPassphrase ? 'text' : 'password'}
                      value={confirmPassphrase}
                      onChange={(e) => setConfirmPassphrase(e.target.value)}
                      autoComplete="new-password"
                      placeholder="Re-enter your new passphrase"
                      disabled={submitting}
                      className="w-full rounded-lg bg-zinc-100/80 border border-transparent px-3.5 py-2.5 pr-10 text-sm text-zinc-900 placeholder:text-zinc-500 focus:bg-white focus:border-zinc-900 focus:ring-1 focus:ring-zinc-900 focus:outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassphrase((v) => !v)}
                      aria-label={
                        showConfirmPassphrase ? 'Hide confirm passphrase' : 'Show confirm passphrase'
                      }
                      className="absolute inset-y-0 right-0 flex items-center pr-3 text-zinc-500 hover:text-zinc-900 transition-colors cursor-pointer"
                    >
                      {showConfirmPassphrase ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-lg bg-zinc-100/70 px-3.5 py-3 border border-zinc-200/70">
                <p className="text-sm text-zinc-600">
                  Next, we will generate a fresh recovery key for you to save.
                </p>
              </div>

              <button
                id="reset-passphrase-submit-btn"
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-zinc-900 text-white text-sm font-medium py-2.5 px-4 hover:bg-black active:scale-[0.99] transition-all duration-150 flex items-center justify-center space-x-2 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Saving new passphrase...</span>
                  </>
                ) : (
                  <span>Save new passphrase &amp; continue</span>
                )}
              </button>
            </form>
          )}

          {mode === 'recovery-backup' && generatedRecoveryKey && (
            <div className="space-y-4">
              {isRecoveryResetFlow && (
                <div>
                  <p className="text-xs font-medium text-zinc-500">
                    Step 3 of 3 · Save fresh recovery key
                  </p>
                </div>
              )}

              <div className="flex items-start space-x-3.5">
                <div className="w-10 h-10 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-zinc-950">
                    {isRecoveryResetFlow
                      ? 'Save your fresh recovery key'
                      : 'Save your one-time recovery key'}
                  </h1>
                  <p className="mt-1 text-sm text-zinc-500 leading-relaxed">
                    Store this key somewhere safe. Because we never see your passphrase, this
                    recovery key is the only way to regain access if you forget it.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-zinc-50 border border-zinc-200 space-y-2">
                <p
                  id="generated-recovery-key"
                  className="font-mono text-xs text-zinc-900 break-all select-all leading-relaxed"
                >
                  {generatedRecoveryKey}
                </p>
                <button
                  type="button"
                  id="copy-recovery-key-btn"
                  onClick={handleCopyRecoveryKey}
                  className="inline-flex items-center space-x-1.5 text-xs font-medium text-zinc-700 hover:text-zinc-950 cursor-pointer"
                >
                  {copiedRecoveryKey ? (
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

              {migratedCount > 0 && (
                <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  Upgraded {migratedCount} existing journal{' '}
                  {migratedCount === 1 ? 'entry' : 'entries'} to your private vault.
                </p>
              )}

              <label className="flex items-start space-x-2.5 text-xs text-zinc-700 cursor-pointer">
                <input
                  id="confirm-recovery-saved-checkbox"
                  type="checkbox"
                  checked={hasSavedRecoveryKey}
                  onChange={(e) => setHasSavedRecoveryKey(e.target.checked)}
                  className="mt-0.5 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
                />
                <span>
                  I have stored my recovery key safely and understand it will not be shown again.
                </span>
              </label>

              <button
                id="continue-after-recovery-btn"
                type="button"
                disabled={!hasSavedRecoveryKey}
                onClick={() => {
                  setGeneratedRecoveryKey(null);
                  onUnlocked();
                }}
                className="w-full py-2.5 px-4 rounded-lg bg-zinc-900 hover:bg-black text-white text-sm font-medium shadow-xs transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              >
                Continue to journal
              </button>
            </div>
          )}

          {mode === 'unlock' && (
            <form onSubmit={handleUnlockSubmit} className="space-y-4" noValidate>
              <div className="flex items-start space-x-3.5">
                <div className="w-10 h-10 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-zinc-950">Unlock your journal</h1>
                  <p className="mt-1 text-sm text-zinc-500 leading-relaxed">
                    Enter your passphrase to unlock your reflections for this session.
                  </p>
                </div>
              </div>

              {isOfflineMetadata && (
                <div
                  id="offline-unlock-notice"
                  className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start space-x-2.5"
                >
                  <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    You&apos;re offline. Enter your passphrase to open reflections saved on this
                    device. New edits will sync automatically when you reconnect.
                  </span>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
                >
                  {error}
                </div>
              )}

              <div>
                <label
                  htmlFor="unlock-passphrase-input"
                  className="block text-sm font-medium text-zinc-800 mb-1.5"
                >
                  Passphrase
                </label>
                <div className="relative">
                  <input
                    id="unlock-passphrase-input"
                    type={showPassphrase ? 'text' : 'password'}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    autoComplete="current-password"
                    placeholder="Enter your journal passphrase"
                    disabled={submitting}
                    className="w-full rounded-lg border border-zinc-200 bg-zinc-100/70 px-3.5 py-2.5 pr-10 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassphrase((v) => !v)}
                    aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                  >
                    {showPassphrase ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <button
                id="unlock-passphrase-submit-btn"
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-zinc-900 hover:bg-black text-white text-sm font-medium shadow-xs flex items-center justify-center space-x-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Unlocking...</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" aria-hidden="true" />
                    <span>Unlock journal</span>
                  </>
                )}
              </button>

              <div className="text-center">
                <button
                  type="button"
                  id="switch-to-recovery-btn"
                  onClick={() => {
                    setError(null);
                    setMode('recover');
                    setLiveStatusMessage('Enter your recovery key to regain access.');
                  }}
                  className="text-xs font-medium text-zinc-500 hover:text-zinc-900 transition-colors cursor-pointer"
                >
                  Forgot passphrase? Use recovery key
                </button>
              </div>
            </form>
          )}

          {mode === 'recover' && (
            <form onSubmit={handleRecoverSubmit} className="space-y-4" noValidate>
              <div>
                <p className="text-xs font-medium text-zinc-500">
                  Step 1 of 3 · Verify recovery key
                </p>
              </div>

              <div className="flex items-start space-x-3.5">
                <div className="w-10 h-10 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-zinc-950">Recover with recovery key</h1>
                  <p className="mt-1 text-sm text-zinc-500 leading-relaxed">
                    Enter the recovery key you saved during setup. Next, you&apos;ll choose a new
                    passphrase.
                  </p>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
                >
                  {error}
                </div>
              )}

              <div>
                <label
                  htmlFor="recovery-key-input"
                  className="block text-sm font-medium text-zinc-800 mb-1.5"
                >
                  Recovery key
                </label>
                <input
                  id="recovery-key-input"
                  type="text"
                  value={recoveryKeyInput}
                  onChange={(e) => setRecoveryKeyInput(e.target.value)}
                  placeholder="WF-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                  disabled={submitting}
                  className="w-full rounded-lg border border-zinc-200 bg-zinc-100/70 px-3.5 py-2.5 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none transition-colors"
                />
              </div>

              <button
                id="recover-submit-btn"
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-zinc-900 hover:bg-black text-white text-sm font-medium shadow-xs flex items-center justify-center space-x-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" aria-hidden="true" />
                    <span>Verify recovery key</span>
                  </>
                )}
              </button>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('unlock');
                  }}
                  className="text-xs font-medium text-zinc-500 hover:text-zinc-900 transition-colors cursor-pointer"
                >
                  Back to passphrase unlock
                </button>
              </div>
            </form>
          )}

          {/* Account footer */}
          <div className="mt-6 pt-4 border-t border-zinc-200/80 flex items-center justify-between gap-4 text-sm text-zinc-600">
            <span
              className="truncate max-w-[260px]"
              title={user.email || user.displayName || user.uid}
            >
              {user.email || user.displayName || 'Signed in'}
            </span>
            <button
              type="button"
              id="passphrase-gate-signout-btn"
              onClick={handleSignOutClick}
              className="inline-flex items-center space-x-1.5 text-zinc-600 hover:text-zinc-950 font-medium transition-colors shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
