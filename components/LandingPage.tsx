'use client';

import React from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { Sparkles, ShieldCheck, Database, MessageSquareText, Lock, HelpCircle } from 'lucide-react';
import { PWAInstallButton } from '@/components/PWAInstallButton';

export function LandingPage() {
  const { signInWithGoogle, signInAsGuest, loading, error } = useAuth();

  return (
    <div className="min-h-screen bg-[var(--surface)] text-[var(--on-surface)] flex flex-col justify-between selection:bg-[var(--primary-container)] selection:text-[var(--on-primary-container)]">
      {/* Top Bar — Z-0 hairline header (no docked full-bleed glass) */}
      <header className="px-6 py-4 max-w-6xl mx-auto w-full flex items-center justify-between border-b border-[var(--outline)] gap-3">
        <div className="flex items-center space-x-2.5 min-w-0">
          <div className="w-8 h-8 rounded bg-[var(--primary)] border border-[#B59000] flex items-center justify-center text-[var(--on-primary)] shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <span className="eh-title-md text-[var(--on-surface)] whitespace-nowrap">
            Write Frankly
          </span>
        </div>

        <div className="flex items-center space-x-2 shrink-0">
          <PWAInstallButton variant="pill" />
          <button
            id="landing-guest-header-btn"
            onClick={signInAsGuest}
            className="eh-keycap-ghost hidden sm:inline-flex items-center px-3 rounded eh-label-lg cursor-pointer whitespace-nowrap"
          >
            <span>Explore as Guest</span>
          </button>
          <button
            id="landing-header-login-btn"
            onClick={signInWithGoogle}
            disabled={loading}
            className="eh-keycap inline-flex items-center px-4 rounded eh-label-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <span>Sign In</span>
          </button>
        </div>
      </header>

      {/* Main Hero */}
      <main className="max-w-5xl mx-auto px-6 py-14 sm:py-20 w-full">
        {error && (
          <div
            id="auth-error-banner"
            role="alert"
            className="mb-10 p-4 rounded bg-[var(--error-container)] border border-[var(--error)] text-[var(--on-error-container)] text-left max-w-xl mx-auto flex items-start space-x-3"
          >
            <ShieldCheck className="w-5 h-5 text-[var(--error)] dark:text-[var(--on-error-container)] shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="eh-label-lg">Authentication Notice</p>
              <p className="eh-body-sm mt-1">{error}</p>
              <button
                id="error-guest-fallback-btn"
                onClick={signInAsGuest}
                className="mt-3 eh-keycap-primary inline-flex items-center px-4 rounded eh-label-md cursor-pointer"
              >
                Continue in Guest Mode &rarr;
              </button>
            </div>
          </div>
        )}

        <div className="text-left max-w-4xl">
          <p className="eh-editorial-accent text-[var(--on-surface-variant)] mb-4">
            Private, unvarnished journaling companion.
          </p>

          <h1 className="eh-display-lg text-[var(--on-surface)]">
            Say the thought out loud. Performative-free.
          </h1>

          <p className="mt-6 eh-body-lg text-[var(--on-surface-variant)] max-w-2xl">
            A steady, grounded space to think out loud. No therapy-speak, no corporate cheerleading, no moralizing — just honest talk to see your situation clearly.
          </p>

          {/* Primary CTA */}
          <div className="mt-8 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <button
              id="google-signin-btn"
              onClick={signInWithGoogle}
              disabled={loading}
              className="eh-keycap-primary px-6 rounded eh-label-lg flex items-center justify-center space-x-2.5 cursor-pointer disabled:opacity-50"
            >
              {/* Google Icon */}
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M12 5c1.6 0 3 .6 4.1 1.7l3.1-3.1C17.3 1.8 14.8 1 12 1 7.5 1 3.7 3.6 1.9 7.3l3.7 2.9C6.5 7.4 9 5 12 5z"
                />
                <path
                  fill="#4285F4"
                  d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.6h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.9z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.6 14.8c-.3-.8-.4-1.8-.4-2.8s.2-2 .4-2.8L1.9 6.3C.7 8.7 0 10.3 0 12s.7 3.3 1.9 5.7l3.7-2.9z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3 0-5.5-2.4-6.4-5.2L1.9 16C3.7 19.7 7.5 23 12 23z"
                />
              </svg>
              <span>{loading ? 'Connecting to Google...' : 'Continue with Google'}</span>
            </button>

            <button
              id="landing-guest-cta-btn"
              onClick={signInAsGuest}
              className="eh-keycap px-6 rounded eh-label-lg cursor-pointer"
            >
              <span>Continue as Guest</span>
            </button>
          </div>

          <p className="mt-3 eh-body-sm text-[var(--on-surface-variant)]">
            No passwords stored. Secure authentication handled natively by Google&apos;s Firebase.
          </p>
        </div>

        {/* Feature Grid — Hairline-separated columns (Anti-Card Rule) */}
        <div className="mt-16 sm:mt-24 border-t border-b border-[var(--outline)] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[var(--outline)] text-left">
          <div className="py-6 md:pr-6">
            <div className="flex items-center space-x-2.5 mb-3">
              <ShieldCheck className="w-4 h-4 text-[var(--on-surface)] shrink-0" />
              <span className="eh-label-sm text-[var(--on-surface-variant)]">01</span>
            </div>
            <h3 className="eh-title-md text-[var(--on-surface)]">
              Zero-Exposure Privacy
            </h3>
            <p className="mt-2 eh-body-md text-[var(--on-surface-variant)]">
              Strict Firestore security rules enforce data isolation. Your unedited, unfiltered thoughts stay strictly yours.
            </p>
          </div>

          <div className="py-6 md:px-6">
            <div className="flex items-center space-x-2.5 mb-3">
              <MessageSquareText className="w-4 h-4 text-[var(--on-surface)] shrink-0" />
              <span className="eh-label-sm text-[var(--on-surface-variant)]">02</span>
            </div>
            <h3 className="eh-title-md text-[var(--on-surface)]">
              Unvarnished Clarity
            </h3>
            <p className="mt-2 eh-body-md text-[var(--on-surface-variant)]">
              No generic nod-alongs or unearned silver linings. One sharp question at a time that asks what you are looking for.
            </p>
          </div>

          <div className="py-6 md:pl-6">
            <div className="flex items-center space-x-2.5 mb-3">
              <Database className="w-4 h-4 text-[var(--on-surface)] shrink-0" />
              <span className="eh-label-sm text-[var(--on-surface-variant)]">03</span>
            </div>
            <h3 className="eh-title-md text-[var(--on-surface)]">
              All-time Recorded
            </h3>
            <p className="mt-2 eh-body-md text-[var(--on-surface-variant)]">
              Continuous Firestore sync ensures your journal history is private, safely stored, and accessible anytime.
            </p>
          </div>
        </div>

        {/* Semantic FAQ Section — Hairline-separated editorial list (Anti-Card Rule) */}
        <section id="faq" aria-labelledby="faq-heading" className="max-w-4xl py-16 text-left">
          <div className="flex items-center space-x-2 mb-3">
            <HelpCircle className="w-4 h-4 text-[var(--on-surface-variant)]" />
            <span className="eh-label-lg text-[var(--on-surface-variant)]">
              Frequently Asked Questions
            </span>
          </div>
          <h2 id="faq-heading" className="eh-headline-lg text-[var(--on-surface)] mb-8">
            Privacy, Architecture &amp; The Frankly Companion
          </h2>

          <div className="border-t border-[var(--outline)] divide-y divide-[var(--outline)]">
            <article id="faq-item-privacy" className="py-6">
              <div className="flex items-start space-x-4">
                <div className="w-8 h-8 rounded bg-[var(--surface-container)] border border-[var(--outline)] flex items-center justify-center text-[var(--on-surface)] shrink-0 mt-0.5">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="eh-title-md text-[var(--on-surface)] mb-2">
                    How does Write-Frankly guarantee privacy?
                  </h3>
                  <p className="eh-body-md text-[var(--on-surface-variant)]">
                    Write-Frankly guarantees privacy through <strong className="text-[var(--on-surface)] font-semibold">Zero-Knowledge Encryption</strong> and <strong className="text-[var(--on-surface)] font-semibold">Client-Side Key Derivation</strong>. All personal journal entries and reflection archives are encrypted directly in your browser using authenticated <strong className="text-[var(--on-surface)] font-semibold">AES-GCM (256-bit)</strong> before persistence to Cloud Firestore. Plaintext content is never transmitted across the wire or viewable by server administrators.
                  </p>
                </div>
              </div>
            </article>

            <article id="faq-item-guest-mode" className="py-6">
              <div className="flex items-start space-x-4">
                <div className="w-8 h-8 rounded bg-[var(--surface-container)] border border-[var(--outline)] flex items-center justify-center text-[var(--on-surface)] shrink-0 mt-0.5">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="eh-title-md text-[var(--on-surface)] mb-2">
                    Can I try Frankly without an account?
                  </h3>
                  <p className="eh-body-md text-[var(--on-surface-variant)]">
                    Yes. Write-Frankly features a 1-entry <strong className="text-[var(--on-surface)] font-semibold">Ephemeral In-Memory Processing</strong> guest mode requiring zero authentication, credentials, or Google account association. You can think out loud, receive an <strong className="text-[var(--on-surface)] font-semibold">Empathetic AI Debrief</strong>, and directly export your session payload before closing the tab.
                  </p>
                </div>
              </div>
            </article>

            <article id="faq-item-ai-models" className="py-6">
              <div className="flex items-start space-x-4">
                <div className="w-8 h-8 rounded bg-[var(--surface-container)] border border-[var(--outline)] flex items-center justify-center text-[var(--on-surface)] shrink-0 mt-0.5">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="eh-title-md text-[var(--on-surface)] mb-2">
                    What AI models power the Frankly companion?
                  </h3>
                  <p className="eh-body-md text-[var(--on-surface-variant)]">
                    Frankly is powered by the Google Gemini API (including <strong className="text-[var(--on-surface)] font-semibold">gemini-3.6-flash</strong>, <strong className="text-[var(--on-surface)] font-semibold">gemini-3.1-flash-lite</strong>, and <strong className="text-[var(--on-surface)] font-semibold">gemini-3.7-flash</strong> via an automated resilient fallback protocol). Prompts are processed strictly on server-side API proxies with <strong className="text-[var(--on-surface)] font-semibold">Automated PII Scrubbing</strong>. Your reflections are never stored or retained for model training.
                  </p>
                </div>
              </div>
            </article>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[var(--outline)] py-6 px-6 eh-body-sm text-[var(--on-surface-variant)]">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <p id="footer-tagline">Write-Frankly &bull; Zero-Knowledge Private Journal with AI Debrief</p>
          <div className="flex items-center space-x-5">
            <a href="#faq" className="eh-focus-ring rounded px-1 py-2 text-[var(--accent)] hover:underline">
              FAQ
            </a>
            <Link href="/privacy" className="eh-focus-ring rounded px-1 py-2 text-[var(--accent)] hover:underline">
              Privacy Policy
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

