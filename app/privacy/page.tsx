import React from 'react';
import Link from 'next/link';

export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-[var(--surface)] text-[var(--on-surface)]">
      <main id="privacy-policy-main" className="max-w-2xl mx-auto px-6 py-16">
        <div className="mb-8">
          <Link
            id="privacy-policy-back-link"
            href="/"
            className="eh-focus-ring rounded eh-label-lg text-[var(--accent)] hover:underline inline-flex items-center gap-1 min-h-[44px]"
          >
            &larr; Back to Write-Frankly
          </Link>
        </div>
        <h1 id="privacy-policy-heading" className="eh-headline-lg text-[var(--on-surface)] mb-2">
          Privacy Policy for Write-Frankly
        </h1>
        <p id="privacy-policy-updated" className="eh-body-sm text-[var(--on-surface-variant)] pb-6 mb-6 border-b border-[var(--outline)]">
          Last updated: September 2026
        </p>
        <section id="privacy-policy-content" className="space-y-4 eh-body-lg text-[var(--on-surface-variant)]">
          <p id="privacy-policy-auth-statement" className="text-[var(--on-surface)]">
            Write-Frankly accesses your Google account profile information (name, email, and profile image) solely for identity authentication via Google Sign-In.
          </p>
          <p id="privacy-policy-encryption-statement" className="text-[var(--on-surface)]">
            We do not sell, rent, or share your personal data with third parties. All journal entries and reflections are encrypted locally on the client device using zero-knowledge encryption keys before persistence.
          </p>
          <p id="privacy-policy-revoke-statement" className="text-[var(--on-surface)]">
            You may revoke access to your Google account at any time via your Google Account Security settings.
          </p>
        </section>
      </main>
    </div>
  );
}
