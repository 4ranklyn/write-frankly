import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const mockUseAuth = vi.fn();
const mockClearEncryptionKey = vi.fn();
const mockChangeUserPassphrase = vi.fn();
const mockRotateUserRecoveryKey = vi.fn();

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('@/components/PWAInstallButton', () => ({
  PWAInstallButton: () => null,
}));

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) =>
    React.createElement('img', { alt, src }),
}));

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
  googleProvider: {},
}));

vi.mock('@/lib/journal-service', () => ({
  CloudSyncError: class CloudSyncError extends Error {},
  clearEncryptionKey: () => mockClearEncryptionKey(),
  changeUserPassphrase: (...args: unknown[]) => mockChangeUserPassphrase(...args),
  rotateUserRecoveryKey: (...args: unknown[]) => mockRotateUserRecoveryKey(...args),
  subscribeToUserEntries: () => () => {},
  saveJournalEntry: vi.fn(async () => {}),
  deleteJournalEntry: vi.fn(async () => {}),
  saveUserPreferences: vi.fn(async () => {}),
  fetchOlderUserEntries: vi.fn(async () => ({ entries: [], lastVisible: null, hasMore: false })),
  mergeJournalEntries: (a: unknown[]) => a,
  loadGuestDraft: () => null,
  migrateGuestDraftToUser: async () => ({ migrated: false }),
  GUEST_ID_STORAGE_KEY: 'reflect_guest_id',
  DEFAULT_ENTRIES_PAGE_SIZE: 25,
}));

vi.mock('@/hooks/usePreferences', () => ({
  usePreferences: () => ({
    preferences: { personality: 'warm_confidant', customTone: '' },
    updatePreferences: vi.fn(async () => true),
  }),
}));

vi.mock('@/components/ui/ModalDialog', () => ({
  ModalDialog: ({
    open,
    children,
    contentId,
  }: {
    open: boolean;
    children: React.ReactNode;
    contentId?: string;
  }) =>
    open
      ? React.createElement(
          'div',
          { role: 'dialog', 'aria-modal': 'true', id: contentId, 'data-testid': 'mock-modal' },
          children
        )
      : null,
  ModalDialogTitle: ({
    children,
    className,
  }: {
    children: React.ReactNode;
    className?: string;
  }) => React.createElement('h2', { className }, children),
  ModalDialogDescription: ({
    children,
    className,
  }: {
    children: React.ReactNode;
    className?: string;
  }) => React.createElement('p', { className }, children),
}));

import { Dashboard } from '@/components/Dashboard';
import { VaultSecurityModal } from '@/components/VaultSecurityModal';

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf8');
}

describe('VaultSecurityModal Integration in Dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the Vault Security trigger button for authenticated non-guest users with WCAG 2.2 AA attributes', () => {
    mockUseAuth.mockReturnValue({
      user: {
        uid: 'user-auth-123',
        displayName: 'Alex Morgan',
        email: 'alex@example.com',
        photoURL: null,
        isAnonymous: false,
      },
      isSigningIn: false,
      error: null,
      clearError: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOutUser: vi.fn(),
    });

    const html = renderToStaticMarkup(
      <Dashboard sidebarOpen={true} onCloseSidebar={() => {}} onToggleSidebar={() => {}} />
    );

    expect(html).toContain('id="vault-security-btn"');
    expect(html).toContain('aria-label="Vault Security"');
    expect(html).toContain('aria-haspopup="dialog"');

    // Extract the vault-security-btn element markup to verify target size, focus ring, and decorative icon
    const btnStart = html.indexOf('id="vault-security-btn"');
    const btnEnd = html.indexOf('</button>', btnStart);
    const btnHtml = html.slice(Math.max(0, btnStart - 40), btnEnd + 9);

    expect(btnHtml).toContain('type="button"');
    expect(btnHtml).toContain('min-h-6 min-w-6');
    expect(btnHtml).toContain('focus-visible:ring-2');
    expect(btnHtml).toContain('aria-hidden="true"');
  });

  it('hides the Vault Security trigger button for anonymous/guest users', () => {
    mockUseAuth.mockReturnValue({
      user: {
        uid: 'guest_abc123',
        displayName: 'Guest Explorer',
        email: 'guest@reflect.local',
        photoURL: null,
        isAnonymous: true,
      },
      isSigningIn: false,
      error: null,
      clearError: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOutUser: vi.fn(),
    });

    const html = renderToStaticMarkup(
      <Dashboard sidebarOpen={true} onCloseSidebar={() => {}} onToggleSidebar={() => {}} />
    );

    expect(html).not.toContain('id="vault-security-btn"');
    expect(html).not.toContain('id="mobile-sheet-vault-security-btn"');
    expect(html).toContain('Guest Mode');
  });

  it('renders VaultSecurityModal content only when open=true and includes accessible close, tabs, and lock controls', () => {
    const closedHtml = renderToStaticMarkup(
      <VaultSecurityModal
        open={false}
        onOpenChange={() => {}}
        userId="user-auth-123"
        onLockVault={() => {}}
      />
    );
    expect(closedHtml).toBe('');

    const openHtml = renderToStaticMarkup(
      <VaultSecurityModal
        open={true}
        onOpenChange={() => {}}
        userId="user-auth-123"
        onLockVault={() => {}}
      />
    );

    expect(openHtml).toContain('id="vault-security-modal-content"');
    expect(openHtml).toContain('Vault Security');
    expect(openHtml).toContain('Change passphrase');
    expect(openHtml).toContain('Rotate recovery key');
    expect(openHtml).toContain('aria-label="Close vault security"');
    expect(openHtml).toContain('id="vault-lock-now-btn"');
    expect(openHtml).toContain('Lock vault now');
    expect(openHtml).toContain('focus-visible:ring-2');
    expect(openHtml).toContain('aria-hidden="true"');
  });

  it('wires VaultSecurityModal lock, focus return, mobile overflow sheet trigger, and PassphraseGate return cleanly', () => {
    const dashboardSource = readRepoFile('components/Dashboard.tsx');
    const pageSource = readRepoFile('app/page.tsx');
    const modalSource = readRepoFile('components/VaultSecurityModal.tsx');

    // Dashboard wires VaultSecurityModal conditionally for authenticated non-guest users
    expect(dashboardSource).toContain("import { VaultSecurityModal } from '@/components/VaultSecurityModal'");
    expect(dashboardSource).toContain('id="vault-security-btn"');
    expect(dashboardSource).toContain('id="mobile-sheet-vault-security-btn"');
    expect(dashboardSource).toContain('<VaultSecurityModal');
    expect(dashboardSource).toContain('onCloseAutoFocus=');
    expect(dashboardSource).toContain('cancelPendingSync();');
    expect(dashboardSource).toContain('onLockVault?.();');

    // app/page.tsx wires onLockVault to reset unlockedUid so PassphraseGate is shown
    expect(pageSource).toContain('onLockVault={() => setUnlockedUid(null)}');

    // VaultSecurityModal clears encryption key, closes modal, and invokes onLockVault
    expect(modalSource).toContain('clearEncryptionKey();');
    expect(modalSource).toContain('handleOpenChange(false);');
    expect(modalSource).toContain('onLockVault?.();');
    expect(modalSource).toContain('onCloseAutoFocus={onCloseAutoFocus}');
  });
});
