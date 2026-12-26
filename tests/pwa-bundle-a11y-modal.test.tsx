import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setupServiceWorkerRegistration } from '@/components/PWAProvider';
import {
  PERSONALITY_OPTIONS as JOURNAL_PERSONALITY_OPTIONS,
  type UserPreferences,
} from '@/types/journal';
import {
  PERSONALITY_OPTIONS as REEXPORTED_PERSONALITY_OPTIONS,
  PersonalitySettings,
  flushCustomToneOnDismiss,
} from '@/components/PersonalitySettings';
import NotFound from '@/app/not-found';

const repoRoot = resolve(process.cwd());

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8');
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement('a', { href, ...props }, children),
}));

const mockUseAuth = vi.fn();
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('@/components/PWAInstallButton', () => ({
  PWAInstallButton: () => null,
}));

vi.mock('@/components/ui/ModalDialog', () => ({
  ModalDialog: ({
    open,
    children,
  }: {
    open: boolean;
    children: React.ReactNode;
  }) => (open ? React.createElement('div', { 'data-testid': 'mock-modal-dialog' }, children) : null),
  ModalDialogTitle: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
  ModalDialogDescription: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

import { LandingPage } from '@/components/LandingPage';

describe('Task 1: PWAProvider service worker registration & layout mounting', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalNavigator = globalThis.navigator;

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: originalDocument,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true,
      writable: true,
    });
  });

  it('registers /sw.js immediately when document.readyState is complete', () => {
    const register = vi.fn().mockResolvedValue({ onupdatefound: null });
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();

    Object.defineProperty(globalThis, 'window', {
      value: { addEventListener, removeEventListener },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: { readyState: 'complete' },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: { serviceWorker: { register } },
      configurable: true,
      writable: true,
    });

    const cleanup = setupServiceWorkerRegistration();

    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(addEventListener).not.toHaveBeenCalled();

    cleanup();
    expect(removeEventListener).not.toHaveBeenCalled();
  });

  it('attaches a load listener when document.readyState is not complete and cleans it up on unmount', () => {
    const register = vi.fn().mockResolvedValue({ onupdatefound: null });
    let capturedListener: (() => void) | null = null;
    const addEventListener = vi.fn((event: string, listener: () => void) => {
      if (event === 'load') {
        capturedListener = listener;
      }
    });
    const removeEventListener = vi.fn();

    Object.defineProperty(globalThis, 'window', {
      value: { addEventListener, removeEventListener },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: { readyState: 'loading' },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: { serviceWorker: { register } },
      configurable: true,
      writable: true,
    });

    const cleanup = setupServiceWorkerRegistration();

    expect(register).not.toHaveBeenCalled();
    expect(addEventListener).toHaveBeenCalledWith('load', expect.any(Function));

    // Simulating the load event registers /sw.js
    expect(capturedListener).not.toBeNull();
    capturedListener!();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });

    // Cleanup removes the exact listener
    cleanup();
    expect(removeEventListener).toHaveBeenCalledWith('load', capturedListener);
  });

  it('mounts PWAProvider in app/layout.tsx and removes duplicate mounting from app/page.tsx', () => {
    const layoutSource = readRepoFile('app/layout.tsx');
    const pageSource = readRepoFile('app/page.tsx');

    expect(layoutSource).toContain("import { PWAProvider } from '@/components/PWAProvider'");
    expect(layoutSource).toContain('<PWAProvider>{children}</PWAProvider>');
    expect(pageSource).not.toContain('PWAProvider');
  });
});

describe('Task 2: Dynamic Dashboard import & PERSONALITY_OPTIONS extraction', () => {
  it('dynamically imports Dashboard with ssr: false and reuses the sanctuary loading fallback', () => {
    const pageSource = readRepoFile('app/page.tsx');

    expect(pageSource).not.toMatch(/import\s+\{\s*Dashboard\s*\}\s+from\s+['"]@\/components\/Dashboard['"]/);
    expect(pageSource).toMatch(
      /const\s+Dashboard\s*=\s*dynamic\(\s*\(\)\s*=>\s*import\(['"]@\/components\/Dashboard['"]\)/
    );
    expect(pageSource).toContain('ssr: false');
    expect(pageSource).toContain('SanctuaryLoadingFallback');
  });

  it('moves PERSONALITY_OPTIONS to types/journal.ts and re-exports it from PersonalitySettings.tsx', () => {
    expect(JOURNAL_PERSONALITY_OPTIONS.length).toBeGreaterThanOrEqual(3);
    expect(REEXPORTED_PERSONALITY_OPTIONS).toBe(JOURNAL_PERSONALITY_OPTIONS);
  });
});

describe('Task 3: PersonalitySettings Escape edit persistence, single close button & dark contrast', () => {
  it('flushes trimmed customTone via onSave when dirty on dismiss/Escape and skips save when unchanged', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const prefs: UserPreferences = {
      personality: 'warm_confidant',
      customToneDirective: 'Initial directive',
    };

    const dirtyResult = await flushCustomToneOnDismiss({
      currentPreferences: prefs,
      selectedPersonality: 'pragmatic_coach',
      customTone: '  Be concise and direct  ',
      lastSavedDirective: 'Initial directive',
      onSave,
    });

    expect(dirtyResult).toEqual({
      saved: true,
      trimmedDirective: 'Be concise and direct',
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      ...prefs,
      personality: 'pragmatic_coach',
      customToneDirective: 'Be concise and direct',
    });

    onSave.mockClear();

    const cleanResult = await flushCustomToneOnDismiss({
      currentPreferences: prefs,
      selectedPersonality: 'pragmatic_coach',
      customTone: '  Be concise and direct  ',
      lastSavedDirective: 'Be concise and direct',
      onSave,
    });

    expect(cleanResult).toEqual({
      saved: false,
      trimmedDirective: 'Be concise and direct',
    });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('wires ModalDialog onOpenChange(false), header X, and footer Done to handleDismiss with no duplicate header Done button', () => {
    const source = readRepoFile('components/PersonalitySettings.tsx');

    expect(source).not.toContain('id="done-personality-settings-btn"');
    expect(source).toContain('id="close-personality-settings-btn"');
    expect(source).toContain('id="save-personality-btn"');
    expect(source).toMatch(/onOpenChange=\{\(open\)\s*=>\s*\{[\s\S]*?handleDismiss\(\)/);

    const html = renderToStaticMarkup(
      <PersonalitySettings
        isOpen={true}
        onClose={() => {}}
        currentPreferences={{
          personality: 'pragmatic_coach',
          customToneDirective: 'Keep answers brief',
        }}
        onSave={() => {}}
      />
    );

    expect(html).not.toContain('done-personality-settings-btn');
    expect(html).toContain('id="close-personality-settings-btn"');
    expect(html).toContain('id="save-personality-btn"');
    expect(html).toContain('Automatically saved on close');
    expect(html).toContain('dark:border-zinc-100');
    expect(html).toContain('dark:ring-zinc-100');
    expect(html).not.toContain('focus:outline-hidden');
  });
});

describe('Tasks 4 & 5: Global WCAG AA contrast tokens & focus-visible rules', () => {
  it('defines AA-compliant semantic contrast tokens and global two-color focus-visible rules in app/globals.css', () => {
    const css = readRepoFile('app/globals.css');

    expect(css).toContain('@theme inline');
    expect(css).toContain('--color-primary: var(--primary);');
    expect(css).toContain('--color-text-muted: #52525c;');
    expect(css).toContain('--color-text-muted-dark: #a1a1a1;');
    expect(css).toContain('--color-action-success: #007a55;');
    expect(css).toContain('--color-action-success-hover: #006045;');
    expect(css).toContain('@media (prefers-color-scheme: dark)');
    expect(css).toContain('--primary: #f4f4f5;');
    expect(css).toContain(':focus-visible');
    expect(css).toContain('@media (forced-colors: active)');

    // Verify WCAG 2.2 AA (>= 4.5:1) contrast ratios for all semantic tokens
    expect(contrastRatio('#52525c', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#52525c', '#fafafa')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#52525c', '#f3f3f4')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#a1a1a1', '#171717')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', '#007a55')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', '#006045')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Tasks 6 & 7: LandingPage alert live region, plain copy, heading hierarchy & NotFound landmark', () => {
  it('renders LandingPage with sequential headings (h1 -> h2 -> h3), accessible login error alert, and plain copy', () => {
    mockUseAuth.mockReturnValue({
      signInWithGoogle: vi.fn(),
      signInAsGuest: vi.fn(),
      loading: false,
      isSigningIn: false,
      error: 'Popup was blocked by the browser.',
      clearError: vi.fn(),
    });

    const html = renderToStaticMarkup(<LandingPage />);

    // Sequential heading order check: no skipped heading levels
    const headingLevels = Array.from(html.matchAll(/<h([1-6])\b/g)).map((m) =>
      Number(m[1])
    );
    expect(headingLevels.length).toBeGreaterThanOrEqual(8);
    expect(headingLevels[0]).toBe(1);
    for (let i = 1; i < headingLevels.length; i++) {
      expect(headingLevels[i] - headingLevels[i - 1]).toBeLessThanOrEqual(1);
    }
    expect(headingLevels).toEqual([1, 2, 2, 2, 2, 3, 3, 3]);

    // Accessible login error live region with actions
    expect(html).toContain('id="auth-error-banner"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-live="assertive"');
    expect(html).toContain('id="error-retry-signin-btn"');
    expect(html).toContain('id="error-guest-fallback-btn"');
    expect(html).toContain('id="error-dismiss-btn"');

    // Plain user-friendly copy (no internal engineering jargon)
    expect(html).not.toContain('resilient fallback protocol');
    expect(html).not.toContain('Automated PII Scrubbing');
    expect(html).not.toContain('handled natively by Google');
    expect(html).not.toContain('text-zinc-400');
  });

  it('wraps NotFound content in a main landmark with an h1 heading', () => {
    const html = renderToStaticMarkup(<NotFound />);

    expect(html).toMatch(/^<main\b/);
    expect(html).toContain('</main>');
    expect(html).toMatch(/<h1[^>]*>404<\/h1>/);
  });
});
