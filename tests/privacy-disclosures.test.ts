import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(currentDir, '..');

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8');
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ');
}

describe('Privacy & AI Disclosure Alignment', () => {
  const publicFiles = [
    'app/layout.tsx',
    'components/LandingPage.tsx',
    'app/privacy/page.tsx',
  ] as const;

  it('removes misleading on-device AI, zero-exposure, and zero-knowledge claims from public surfaces', () => {
    const forbiddenPatterns = [
      /on-device\s+ai/i,
      /zero[- ]exposure/i,
      /zero[- ]knowledge/i,
    ];

    for (const file of publicFiles) {
      const source = readRepoFile(file);
      for (const pattern of forbiddenPatterns) {
        assert.doesNotMatch(
          source,
          pattern,
          `${file} must not contain misleading claim matching ${pattern}`
        );
      }
    }
  });

  it('app/privacy/page.tsx discloses Firebase, Cloud Firestore, Google Gemini, Google Maps, and passphrase encryption', () => {
    const source = normalizeWhitespace(readRepoFile('app/privacy/page.tsx'));

    // Four required sections + summary
    assert.match(source, /Plain-Language Summary/);
    assert.match(source, /Account Authentication/);
    assert.match(source, /Encrypted Cloud Storage/);
    assert.match(source, /AI Debrief via Google Gemini/);
    assert.match(source, /Optional Location Tagging via Google Maps/);

    // Explicit architecture disclosures
    assert.match(source, /Firebase Authentication/);
    assert.match(source, /Guest Mode/);
    assert.match(source, /PBKDF2-SHA256/);
    assert.match(source, /AES-256-GCM/);
    assert.match(source, /Cloud Firestore/);
    assert.match(source, /\/api\/gemini\/reflect/);
    assert.match(source, /Google Gemini API/);
    assert.match(source, /\/api\/location\/geocode/);
    assert.match(source, /Google Maps Geocoding API/);
  });

  it('app/privacy/page.tsx uses valid high-contrast dark-mode neutral classes', () => {
    const source = readRepoFile('app/privacy/page.tsx');

    assert.doesNotMatch(source, /dark:text-zinc-450/, 'Invalid Tailwind class dark:text-zinc-450 must be removed');
    assert.doesNotMatch(source, /dark:hover:text-neutral-800/, 'Low-contrast dark:hover:text-neutral-800 must be removed');
    assert.match(source, /dark:bg-neutral-950/);
    assert.match(source, /dark:text-neutral-50/);
    assert.match(source, /dark:text-neutral-300/);
    assert.match(source, /dark:hover:text-neutral-100/);
  });

  it('components/LandingPage.tsx links directly to /privacy and matches app/layout.tsx disclosures', () => {
    const landingSource = readRepoFile('components/LandingPage.tsx');
    const layoutSource = readRepoFile('app/layout.tsx');

    // Landing page links directly to /privacy
    assert.match(landingSource, /href="\/privacy"/);
    assert.match(landingSource, /Encrypted Cloud Storage/);
    assert.match(landingSource, /PBKDF2-SHA256/);
    assert.match(landingSource, /AES-256-GCM/);
    assert.match(landingSource, /Cloud Firestore/);
    assert.match(landingSource, /\/api\/gemini\/reflect/);
    assert.match(landingSource, /Google Gemini/);
    assert.match(landingSource, /Google Maps Geocoding/);

    // Layout metadata and JSON-LD stay aligned with LandingPage and PrivacyPolicy
    assert.match(layoutSource, /Cloud Firestore/);
    assert.match(layoutSource, /PBKDF2-SHA256/);
    assert.match(layoutSource, /AES-256-GCM/);
    assert.match(layoutSource, /Google Gemini/);
    assert.match(layoutSource, /\/api\/gemini\/reflect/);
    assert.match(layoutSource, /Google Maps Geocoding/);
    assert.match(layoutSource, /\/api\/location\/geocode/);
    assert.match(layoutSource, /Firebase Authentication/);
  });
});
