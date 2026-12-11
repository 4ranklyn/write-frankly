import React from 'react';
import Link from 'next/link';

export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-white dark:bg-neutral-950 text-neutral-700 dark:text-neutral-300 py-16 px-6 sm:py-24 font-sans">
      <main id="privacy-policy-main" className="max-w-[660px] mx-auto">
        <header className="mb-10">
          <nav aria-label="Breadcrumb" className="mb-8">
            <Link
              id="privacy-policy-back-link"
              href="/"
              className="inline-block text-sm text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 transition-colors duration-150"
            >
              ← Back to Write-Frankly
            </Link>
          </nav>

          <h1
            id="privacy-policy-heading"
            className="text-3xl font-bold tracking-tight text-neutral-900 dark:text-neutral-50 mb-2"
          >
            Privacy Policy for Write-Frankly
          </h1>
          <p
            id="privacy-policy-updated"
            className="text-sm text-neutral-500 dark:text-neutral-400"
          >
            Last updated: December 2026
          </p>
        </header>

        <section
          id="privacy-policy-summary"
          aria-labelledby="summary-heading"
          className="bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-md p-6 mb-10"
        >
          <h2
            id="summary-heading"
            className="text-base font-semibold text-neutral-900 dark:text-neutral-50 mb-2"
          >
            Plain-Language Summary
          </h2>
          <p className="text-[15px] leading-relaxed text-neutral-700 dark:text-neutral-300">
            Your journal entries are encrypted in your browser with your own passphrase before they
            are stored in Cloud Firestore. If you choose to use optional AI debriefs or location
            tagging, those features send the relevant request through Write-Frankly&apos;s server
            proxies to Google Gemini and Google Maps respectively.
          </p>
        </section>

        <div
          id="privacy-policy-content"
          className="divide-y divide-neutral-200 dark:divide-neutral-800"
        >
          <section
            id="privacy-policy-auth"
            aria-labelledby="auth-heading"
            className="py-7 first:pt-2"
          >
            <h2
              id="auth-heading"
              className="text-lg font-semibold text-neutral-900 dark:text-neutral-50 mb-2.5"
            >
              Account Authentication
            </h2>
            <p
              id="privacy-policy-auth-statement"
              className="text-[15px] leading-relaxed text-neutral-700 dark:text-neutral-300"
            >
              Write-Frankly uses Firebase Authentication (Google Sign-In) to authenticate your
              account. We access only your basic Google profile information—specifically your name,
              email address, and profile image—solely to identify your account and manage your
              session. You can also try Write-Frankly in browser-local Guest Mode without creating
              an account or signing in.
            </p>
          </section>

          <section
            id="privacy-policy-storage"
            aria-labelledby="storage-heading"
            className="py-7"
          >
            <h2
              id="storage-heading"
              className="text-lg font-semibold text-neutral-900 dark:text-neutral-50 mb-2.5"
            >
              Encrypted Cloud Storage
            </h2>
            <p
              id="privacy-policy-encryption-statement"
              className="text-[15px] leading-relaxed text-neutral-700 dark:text-neutral-300"
            >
              All journal entries—including titles, initial thoughts, reflections, summaries, moods,
              tags, and locations—are encrypted client-side in your browser using a user-chosen
              passphrase (PBKDF2-SHA256 key derivation and AES-256-GCM encryption) before being
              saved to Cloud Firestore. Write-Frankly&apos;s servers never receive your passphrase
              or raw encryption key. If client-side encryption is unavailable or locked, saving is
              halted immediately so plaintext data is never written to Cloud Firestore. We do not
              sell or rent your personal data.
            </p>
          </section>

          <section
            id="privacy-policy-ai"
            aria-labelledby="gemini-heading"
            className="py-7"
          >
            <h2
              id="gemini-heading"
              className="text-lg font-semibold text-neutral-900 dark:text-neutral-50 mb-2.5"
            >
              AI Debrief via Google Gemini
            </h2>
            <p
              id="privacy-policy-gemini-statement"
              className="text-[15px] leading-relaxed text-neutral-700 dark:text-neutral-300"
            >
              When you ask Frankly for an AI debrief, common personally identifiable information
              (PII) is automatically scrubbed from your reflection text before it is sent through
              Write-Frankly&apos;s server proxy (<code>/api/gemini/reflect</code>) to the Google
              Gemini API. AI debriefs are generated remotely by Google Gemini rather than on your
              device, and your reflections are not used for model training.
            </p>
          </section>

          <section
            id="privacy-policy-location"
            aria-labelledby="location-heading"
            className="py-7"
          >
            <h2
              id="location-heading"
              className="text-lg font-semibold text-neutral-900 dark:text-neutral-50 mb-2.5"
            >
              Optional Location Tagging via Google Maps
            </h2>
            <p
              id="privacy-policy-location-statement"
              className="text-[15px] leading-relaxed text-neutral-700 dark:text-neutral-300"
            >
              If you choose to tag an entry with your city, your browser&apos;s geographic
              coordinates are sent through Write-Frankly&apos;s server proxy (
              <code>/api/location/geocode</code>) to the Google Maps Geocoding API solely to resolve
              a human-readable locality name. Location tagging is entirely optional and only runs
              when you initiate it.
            </p>
          </section>
        </div>

        <footer className="mt-8 pt-7 border-t border-neutral-200 dark:border-neutral-800">
          <p
            id="privacy-policy-revoke-statement"
            className="text-sm leading-relaxed text-neutral-500 dark:text-neutral-400"
          >
            You may revoke access to your Google account at any time via your Google Account
            Security settings.
          </p>
        </footer>
      </main>
    </div>
  );
}
