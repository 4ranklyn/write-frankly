'use client';

import React, { useEffect, useState } from 'react';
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
} from 'lucide-react';
import type { AppUser } from '@/context/AuthContext';
import { isWebCryptoSupported } from '@/lib/crypto';
import {
  getUserEncryptionMetadata,
  recoverWithRecoveryKey,
  setupUserPassphrase,
  unlockUserPassphrase,
} from '@/lib/journal-service';

type GateMode = 'checking' | 'unsupported' | 'setup' | 'recovery-backup' | 'unlock' | 'recover';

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
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function checkMetadata() {
      setError(null);
      if (!isWebCryptoSupported()) {
        if (active) setMode('unsupported');
        return;
      }

      setMode('checking');
      try {
        const meta = await getUserEncryptionMetadata(user.uid);
        if (!active) return;
        setMode(meta ? 'unlock' : 'setup');
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : 'Unable to load encryption settings.';
        setError(message);
        setMode('unlock');
      }
    }

    void checkMetadata();
    return () => {
      active = false;
    };
  }, [user.uid]);

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (passphrase.length < 8) {
      setError('Passphrase must be at least 8 characters long.');
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setError('Passphrases do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await setupUserPassphrase(user.uid, passphrase);
      setGeneratedRecoveryKey(result.recoveryKey);
      setMigratedCount(result.migratedCount);
      setPassphrase('');
      setConfirmPassphrase('');
      setMode('recovery-backup');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initialize zero-knowledge encryption.');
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
    try {
      await unlockUserPassphrase(user.uid, passphrase);
      setPassphrase('');
      onUnlocked();
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Failed to unlock journal.';
      setError(rawMsg.replace(/^[A-Z0-9_]+:\s*/, ''));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!recoveryKeyInput.trim()) {
      setError('Please enter your recovery key.');
      return;
    }

    setSubmitting(true);
    try {
      await recoverWithRecoveryKey(user.uid, recoveryKeyInput);
      setRecoveryKeyInput('');
      onUnlocked();
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Failed to recover journal key.';
      setError(rawMsg.replace(/^[A-Z0-9_]+:\s*/, ''));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyRecoveryKey = async () => {
    if (!generatedRecoveryKey || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(generatedRecoveryKey);
      setCopiedRecoveryKey(true);
      setTimeout(() => setCopiedRecoveryKey(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      id="passphrase-gate-screen"
      className="min-h-screen bg-[#fafafa] text-zinc-900 flex flex-col items-center justify-center px-4 py-10 selection:bg-zinc-200 selection:text-zinc-900"
    >
      <div className="w-full max-w-md">
        {/* Brand header */}
        <div className="flex items-center justify-center space-x-2.5 mb-6">
          <div className="w-8 h-8 rounded-xl bg-zinc-900 flex items-center justify-center text-zinc-50 shadow-2xs">
            <Sparkles className="w-4 h-4 text-zinc-100" />
          </div>
          <span className="font-semibold text-base tracking-tight text-zinc-900">
            Write Frankly
          </span>
        </div>

        <div className="bg-white border border-zinc-200/90 rounded-2xl shadow-sm p-6 sm:p-7">
          {mode === 'checking' && (
            <div className="py-10 flex flex-col items-center justify-center space-y-3 text-center">
              <Loader2 className="w-6 h-6 text-zinc-700 animate-spin" />
              <p className="text-sm font-medium text-zinc-800">Checking encryption vault...</p>
              <p className="text-xs text-zinc-500">Verifying zero-knowledge key metadata</p>
            </div>
          )}

          {mode === 'unsupported' && (
            <div className="space-y-4">
              <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center text-red-600">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-semibold text-zinc-950">
                  Browser encryption unavailable
                </h1>
                <p className="mt-1.5 text-xs text-zinc-600 leading-relaxed">
                  Write Frankly requires the Web Crypto API (HTTPS or localhost) to encrypt your
                  entries locally. Cloud writes are blocked so your thoughts are never stored in
                  plaintext.
                </p>
              </div>
            </div>
          )}

          {mode === 'setup' && (
            <form onSubmit={handleSetupSubmit} className="space-y-4">
              <div className="flex items-start space-x-3">
                <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-zinc-950">
                    Set your journal passphrase
                  </h1>
                  <p className="mt-1 text-xs text-zinc-500 leading-relaxed">
                    Your passphrase derives a 256-bit key locally in your browser. It is never sent
                    to our servers or stored in Firestore.
                  </p>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
                >
                  {error}
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="setup-passphrase-input"
                    className="block text-xs font-medium text-zinc-700 mb-1"
                  >
                    Passphrase (minimum 8 characters)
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
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50/50 px-3.5 py-2.5 pr-10 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassphrase((v) => !v)}
                      aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                    >
                      {showPassphrase ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="confirm-passphrase-input"
                    className="block text-xs font-medium text-zinc-700 mb-1"
                  >
                    Confirm passphrase
                  </label>
                  <input
                    id="confirm-passphrase-input"
                    type={showPassphrase ? 'text' : 'password'}
                    value={confirmPassphrase}
                    onChange={(e) => setConfirmPassphrase(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Re-enter your passphrase"
                    disabled={submitting}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50/50 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none transition-colors"
                  />
                </div>
              </div>

              <button
                id="setup-passphrase-submit-btn"
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-medium shadow-xs flex items-center justify-center space-x-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Deriving encryption key...</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" />
                    <span>Create encrypted vault</span>
                  </>
                )}
              </button>
            </form>
          )}

          {mode === 'recovery-backup' && generatedRecoveryKey && (
            <div className="space-y-4">
              <div className="flex items-start space-x-3">
                <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-zinc-950">
                    Save your one-time recovery key
                  </h1>
                  <p className="mt-1 text-xs text-zinc-500 leading-relaxed">
                    Store this key somewhere safe. Because we never see your passphrase, this
                    recovery key is the only way to regain access if you forget it.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2">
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
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700">Copied to clipboard</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy recovery key</span>
                    </>
                  )}
                </button>
              </div>

              {migratedCount > 0 && (
                <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                  Upgraded {migratedCount} existing journal {migratedCount === 1 ? 'entry' : 'entries'} to
                  zero-knowledge encryption.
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
                <span>I have stored my recovery key safely and understand it will not be shown again.</span>
              </label>

              <button
                id="continue-after-recovery-btn"
                type="button"
                disabled={!hasSavedRecoveryKey}
                onClick={onUnlocked}
                className="w-full py-2.5 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-medium shadow-xs transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              >
                Continue to journal
              </button>
            </div>
          )}

          {mode === 'unlock' && (
            <form onSubmit={handleUnlockSubmit} className="space-y-4">
              <div className="flex items-start space-x-3">
                <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-zinc-950">Unlock your journal</h1>
                  <p className="mt-1 text-xs text-zinc-500 leading-relaxed">
                    Enter your passphrase to decrypt your reflections locally in memory for this
                    session.
                  </p>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
                >
                  {error}
                </div>
              )}

              <div>
                <label
                  htmlFor="unlock-passphrase-input"
                  className="block text-xs font-medium text-zinc-700 mb-1"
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
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50/50 px-3.5 py-2.5 pr-10 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassphrase((v) => !v)}
                    aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                  >
                    {showPassphrase ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                id="unlock-passphrase-submit-btn"
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-medium shadow-xs flex items-center justify-center space-x-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Unlocking...</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" />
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
                  }}
                  className="text-xs font-medium text-zinc-500 hover:text-zinc-900 transition-colors cursor-pointer"
                >
                  Forgot passphrase? Use recovery key
                </button>
              </div>
            </form>
          )}

          {mode === 'recover' && (
            <form onSubmit={handleRecoverSubmit} className="space-y-4">
              <div className="flex items-start space-x-3">
                <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-zinc-950">Recover with recovery key</h1>
                  <p className="mt-1 text-xs text-zinc-500 leading-relaxed">
                    Enter the recovery key you saved during setup to unlock your encrypted journal.
                  </p>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
                >
                  {error}
                </div>
              )}

              <div>
                <label
                  htmlFor="recovery-key-input"
                  className="block text-xs font-medium text-zinc-700 mb-1"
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
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50/50 px-3.5 py-2.5 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none transition-colors"
                />
              </div>

              <button
                id="recover-submit-btn"
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-medium shadow-xs flex items-center justify-center space-x-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Recovering...</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" />
                    <span>Unlock with recovery key</span>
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
          <div className="mt-6 pt-4 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-500">
            <span className="truncate max-w-[230px]" title={user.email || user.displayName || user.uid}>
              {user.email || user.displayName || 'Signed in'}
            </span>
            <button
              type="button"
              id="passphrase-gate-signout-btn"
              onClick={onSignOut}
              className="inline-flex items-center space-x-1 text-zinc-500 hover:text-zinc-900 font-medium transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
