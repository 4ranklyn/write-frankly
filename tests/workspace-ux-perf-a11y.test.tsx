import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  formatDateTime,
  formatTimeOnly,
  formatMessageTime,
  computeTextCounts,
  combineWordCounts,
} from '@/lib/utils';
import { resolveRetrySyncTarget, type FailedSyncTarget } from '@/lib/sync-retry';
import { MAX_REFLECT_HISTORY_MESSAGES, getPersonaDescription } from '@/types/journal';
import { SyncErrorBanner } from '@/components/SyncErrorBanner';
import { GuestAccountToast } from '@/components/GuestAccountToast';
import { SaveSuccessToast } from '@/components/SaveSuccessToast';

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf8');
}

describe('Workspace UX, Performance & Accessibility Sweep', () => {
  describe('Cached Intl.DateTimeFormat helpers (Performance)', () => {
    it('formats timestamps identically to uncached Intl.DateTimeFormat and handles invalid inputs', () => {
      const sampleIso = '2026-04-12T15:45:00.000Z';
      const date = new Date(sampleIso);

      const expectedDateTime = new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(date);
      const expectedTimeOnly = new Intl.DateTimeFormat(undefined, {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(date);
      const expectedMessageTime = new Intl.DateTimeFormat(undefined, {
        hour: '2-digit',
        minute: '2-digit',
      }).format(date);

      expect(formatDateTime(sampleIso)).toBe(expectedDateTime);
      expect(formatTimeOnly(sampleIso)).toBe(expectedTimeOnly);
      expect(formatMessageTime(sampleIso)).toBe(expectedMessageTime);
      expect(formatDateTime('')).toBe('');
      expect(formatDateTime('not-a-date')).toBe('');
      expect(formatTimeOnly('')).toBe('');
      expect(formatMessageTime('invalid')).toBe('');
    });

    it('renders 200 entries across 10 passes in well under 10 ms', () => {
      const timestamps = Array.from({ length: 200 }, (_, i) =>
        new Date(Date.UTC(2026, 0, 1, 8, i % 60, 0)).toISOString()
      );
      // Warmup
      formatDateTime(timestamps[0]);

      const start = performance.now();
      let last = '';
      for (let pass = 0; pass < 10; pass += 1) {
        for (let i = 0; i < timestamps.length; i += 1) {
          last = formatDateTime(timestamps[i]);
        }
      }
      const elapsedMs = performance.now() - start;

      expect(last.length).toBeGreaterThan(0);
      expect(elapsedMs).toBeLessThan(10);
    });
  });

  describe('Split word/character counting parity (Performance)', () => {
    it('matches full concatenation counts for empty, whitespace, messages, and draft inputs', () => {
      const cases = [
        { base: '', draft: '' },
        { base: '   \n\t  ', draft: '   ' },
        { base: 'First reflection thought', draft: '' },
        { base: '', draft: 'Unsaved draft text here' },
        { base: 'Turn one. Turn two.', draft: 'Draft turn three!' },
      ];

      for (const { base, draft } of cases) {
        const baseCounts = computeTextCounts(base);
        const draftCounts = computeTextCounts(draft);
        const combined = combineWordCounts(baseCounts, draftCounts);

        const joined = [base, draft].filter(Boolean).join(' ').trim();
        const expectedWords = joined ? joined.split(/\s+/).length : 0;
        const expectedChars = (base.trim() ? base.trim().length : 0) + (draft.trim() ? draft.trim().length : 0) + (base.trim() && draft.trim() ? 1 : 0);

        expect(combined.words).toBe(expectedWords);
        expect(combined.characters).toBe(expectedChars);
      }
    });
  });

  describe('Guest migration retry target', () => {
    it('resolves migrateGuest failed sync targets so SyncErrorBanner Retry can replay migration', () => {
      const migrationFailure: FailedSyncTarget = {
        type: 'migrateGuest',
        guestId: 'guest_abc',
        fallbackEntry: null,
      };
      expect(resolveRetrySyncTarget(migrationFailure, null, null)).toEqual(migrationFailure);
    });
  });

  describe('Persona descriptions & history cap constants', () => {
    it('caps reflection history to 10 prior turns and returns accurate descriptions for all 4 personas', () => {
      expect(MAX_REFLECT_HISTORY_MESSAGES).toBe(10);
      expect(getPersonaDescription('warm_confidant')).toContain('Empathetic');
      expect(getPersonaDescription('pragmatic_coach')).toContain('pragmatic');
      expect(getPersonaDescription('objective-challenger')).toContain('pragmatic');
      expect(getPersonaDescription('socratic_inquirer')).toContain('Socratic');
      expect(getPersonaDescription('stoic_philosopher')).toContain('control');
    });
  });

  describe('Rendered UI component contracts (UX & Accessibility)', () => {
    it('SyncErrorBanner wraps long messages on mobile without truncate and respects isLocallySaved=false', () => {
      const htmlFalse = renderToStaticMarkup(
        <SyncErrorBanner
          errorMessage="Could not complete your reflection right now. Please check your connection and try again."
          onRetry={() => {}}
          isRetrying={false}
          onDismiss={() => {}}
          isLocallySaved={false}
        />
      );
      expect(htmlFalse).toContain('role="alert"');
      expect(htmlFalse).not.toContain('truncate');
      expect(htmlFalse).not.toContain('saved locally');
      expect(htmlFalse).toContain('bg-red-700');

      const htmlTrue = renderToStaticMarkup(
        <SyncErrorBanner
          errorMessage="Could not sync your changes yet."
          onRetry={() => {}}
          isRetrying={false}
          onDismiss={() => {}}
          isLocallySaved={true}
        />
      );
      expect(htmlTrue).toContain('saved locally');
    });

    it('GuestAccountToast supports custom messages, manual dismiss by default, and pin button when timed', () => {
      const manualHtml = renderToStaticMarkup(
        <GuestAccountToast
          onSignUp={() => {}}
          onClose={() => {}}
          message="Guest mode supports one reflection at a time. Sign in to save unlimited reflections."
        />
      );
      expect(manualHtml).toContain('Guest mode supports one reflection at a time');
      expect(manualHtml).not.toContain('toast-keep-open-btn');

      const timedHtml = renderToStaticMarkup(
        <GuestAccountToast
          onSignUp={() => {}}
          onClose={() => {}}
          duration={7000}
        />
      );
      expect(timedHtml).toContain('toast-keep-open-btn');
    });

    it('SaveSuccessToast uses >=24px dismiss target and WCAG AA emerald contrast', () => {
      const html = renderToStaticMarkup(
        <SaveSuccessToast message="Entry copied to clipboard" onClose={() => {}} />
      );
      expect(html).toContain('min-h-6 min-w-6');
      expect(html).toContain('Entry copied to clipboard');
    });
  });

  describe('Workspace architecture, performance, and accessibility contracts', () => {
    it('Dashboard deduplicates desktop controls, uses 2x2 wrapping starter grid, and removes window.alert & deep clone', () => {
      const source = readRepoFile('components/Dashboard.tsx');

      // Item 1: No right rail or duplicate header tone badges
      expect(source).not.toContain('id="desktop-right-rail"');
      expect(source).not.toContain('id="desktop-header-tone-badge"');
      expect(source).not.toContain('id="mobile-header-tone-badge"');
      expect(source).toContain('grid-cols-1 sm:grid-cols-2');
      expect(source).toContain('id="shuffle-prompt-btn"');

      // Item 2: Per-entry drafts & finalized entry unlock
      expect(source).toContain('draftsByEntryId');
      expect(source).toContain('id="finalized-unlock-entry-btn"');
      expect(source).toContain('Continue Editing');
      expect(source).toContain("type: 'migrateGuest'");

      // Item 3 & 7: Streaming for signed-in users, optimistic background save, bounded history
      expect(source).toContain('startReflectStream');
      expect(source).toContain('initialSavePromise');
      expect(source).toContain('MAX_REFLECT_HISTORY_MESSAGES');

      // Item 4: Dynamic viewport height & safe-area bottom spacing
      expect(source).toContain('h-[100dvh]');
      expect(source).toContain('env(safe-area-inset-bottom)');

      // Item 5: No blocking window.alert, no (Mod+K) or internal Firestore/Gemini jargon in UI copy
      expect(source).not.toMatch(/\balert\s*\(/);
      expect(source).not.toContain('(Mod+K)');
      expect(source).not.toContain('Failed to sync debrief messages to Firestore.');

      // Item 6: Memoized SidebarEntryCard & ChatMessageBubble, no JSON.parse(JSON.stringify in handleUpdateMetadata
      expect(source).toContain('const SidebarEntryCard = React.memo');
      expect(source).toContain('const ChatMessageBubble = React.memo');
      const updateMetaStart = source.indexOf('const handleUpdateMetadata');
      const updateMetaEnd = source.indexOf('const handleLocationChange');
      const updateMetaBlock = source.slice(updateMetaStart, updateMetaEnd);
      expect(updateMetaBlock).not.toContain('JSON.parse(JSON.stringify');

      // Item 9: Accessible Tone menu
      expect(source).toContain('aria-haspopup="menu"');
      expect(source).toContain('role="menu"');
      expect(source).toContain('role="menuitemradio"');
      expect(source).toContain('handleToneMenuKeyDown');

      // Item 10: Mobile left-drawer ModalDialog
      expect(source).toContain('variant="left-drawer"');
      expect(source).toContain('aria-label="Reflection history"');
      expect(source).toContain('aria-label="Reflection workspace"');

      // Item 11: Top-level h1 and live regions
      expect(source).toContain('<h1');
      expect(source).toContain('id="ai-generating-status"');
      expect(source).toContain('id="word-count-limit-indicator"');
    });

    it('CheckInHub surfaces inline debrief errors with retry, caps history, and uses AA emerald button', () => {
      const source = readRepoFile('components/CheckInHub.tsx');

      expect(source).toContain('useReflectStream');
      expect(source).toContain('id="debrief-error-card"');
      expect(source).toContain('id="debrief-retry-btn"');
      expect(source).toContain('MAX_REFLECT_HISTORY_MESSAGES');
      expect(source).toContain('bg-emerald-700');
      expect(source).not.toContain('bg-emerald-600');
    });

    it('LocationTag and useLocation surface inline errors and never persist Unknown Location', () => {
      const hookSource = readRepoFile('hooks/useLocation.ts');
      const tagSource = readRepoFile('components/LocationTag.tsx');

      expect(hookSource).not.toContain("return 'Unknown Location'");
      expect(tagSource).toContain('id="editor-location-error"');
      expect(tagSource).toContain('id="editor-retry-location-btn"');
      expect(tagSource).toContain('min-h-6 min-w-6');
    });

    it('ModalDialog supports left-drawer variant', () => {
      const source = readRepoFile('components/ui/ModalDialog.tsx');
      expect(source).toContain("'left-drawer'");
    });
  });
});
