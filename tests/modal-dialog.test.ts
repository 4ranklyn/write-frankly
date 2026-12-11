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

describe('ModalDialog Primitive & Overlay Accessibility (WCAG 2.2 SC 2.1.1, 2.1.2, 2.4.3, 4.1.2)', () => {
  it('declares @radix-ui/react-dialog in package.json dependencies', () => {
    const pkg = JSON.parse(readRepoFile('package.json')) as {
      dependencies?: Record<string, string>;
    };
    assert.ok(
      pkg.dependencies?.['@radix-ui/react-dialog'],
      'Expected @radix-ui/react-dialog in package.json dependencies'
    );
  });

  it('implements shared ModalDialog primitive over @radix-ui/react-dialog with center and bottom-sheet variants', () => {
    const source = readRepoFile('components/ui/ModalDialog.tsx');

    assert.match(source, /import\s+\*\s+as\s+Dialog\s+from\s+['"]@radix-ui\/react-dialog['"]/);
    assert.match(source, /<Dialog\.Root\b/);
    assert.match(source, /<Dialog\.Portal\b/);
    assert.match(source, /<Dialog\.Overlay\b/);
    assert.match(source, /<Dialog\.Content\b/);
    assert.match(source, /aria-modal="true"/);
    assert.match(source, /onOpenAutoFocus=\{handleOpenAutoFocus\}/);
    assert.match(source, /onCloseAutoFocus=\{handleCloseAutoFocus\}/);
    assert.match(source, /Dialog\.Title\b/);
    assert.match(source, /Dialog\.Description\b/);
    assert.match(source, /['"]center['"]/);
    assert.match(source, /['"]bottom-sheet['"]/);
    assert.match(source, /\bopen\s*:/);
    assert.match(source, /\bonOpenChange\s*:/);
    assert.match(source, /\btitle\?\s*:/);
    assert.match(source, /\bdescription\?\s*:/);
    assert.match(source, /\bariaLabel\?\s*:/);
  });

  it('migrates CheckInHub onto ModalDialog with ModalDialogTitle', () => {
    const source = readRepoFile('components/CheckInHub.tsx');

    assert.match(source, /from\s+['"]@\/components\/ui\/ModalDialog['"]/);
    assert.match(source, /<ModalDialog\b[\s\S]*overlayId="checkin-hub-modal-overlay"/);
    assert.match(source, /contentId="checkin-hub-modal-card"/);
    assert.match(source, /<ModalDialogTitle\b/);
  });

  it('migrates GuestModeBanner onto ModalDialog with ModalDialogTitle and ModalDialogDescription', () => {
    const source = readRepoFile('components/GuestModeBanner.tsx');

    assert.match(source, /from\s+['"]@\/components\/ui\/ModalDialog['"]/);
    assert.match(source, /<ModalDialog\b[\s\S]*open=\{isOpen\}/);
    assert.match(source, /overlayId="guest-mode-callout-banner"/);
    assert.match(source, /contentId="guest-mode-bottom-sheet"/);
    assert.match(source, /<ModalDialogTitle\b/);
    assert.match(source, /<ModalDialogDescription\b/);
  });

  it('migrates PersonalitySettings onto ModalDialog and removes duplicate Escape key listener', () => {
    const source = readRepoFile('components/PersonalitySettings.tsx');

    assert.match(source, /from\s+['"]@\/components\/ui\/ModalDialog['"]/);
    assert.match(source, /<ModalDialog\b[\s\S]*open=\{isOpen\}/);
    assert.match(source, /overlayId="personality-settings-modal"/);
    assert.match(source, /contentId="personality-settings-card"/);
    assert.match(source, /<ModalDialogTitle\b/);
    assert.doesNotMatch(
      source,
      /window\.addEventListener\(\s*['"]keydown['"]/,
      'PersonalitySettings should rely on ModalDialog for Escape dismissal instead of a manual window keydown listener'
    );
  });

  it('migrates PWAInstallButton iOS modal onto ModalDialog with accessible close label', () => {
    const source = readRepoFile('components/PWAInstallButton.tsx');

    assert.match(source, /from\s+['"]@\/components\/ui\/ModalDialog['"]/);
    assert.match(source, /<ModalDialog\b[\s\S]*open=\{showIOSModal\}/);
    assert.match(source, /contentId="pwa-ios-instructions-modal"/);
    assert.match(source, /<ModalDialogTitle\b/);
    // IconButton enforces ariaLabel and renders aria-label on the native <button>
    assert.match(source, /(?:aria-label|ariaLabel)="Close install instructions"/);
  });

  it('migrates Dashboard mobile overflow sheet onto ModalDialog bottom-sheet and cleans up redundant modal Escape branches', () => {
    const source = readRepoFile('components/Dashboard.tsx');

    assert.match(source, /from\s+['"]@\/components\/ui\/ModalDialog['"]/);
    assert.match(
      source,
      /<ModalDialog\b[\s\S]*variant="bottom-sheet"[\s\S]*contentId="mobile-overflow-sheet"/
    );
    assert.match(source, /<ModalDialogTitle\b/);

    // Non-modal tone popover Escape handling must remain intact
    assert.match(source, /e\.key === 'Escape' && isTonePopUpOpen/);

    // Redundant modal Escape branches must be removed from Dashboard's global keydown listener
    assert.doesNotMatch(
      source,
      /else if\s*\(\s*mobileMenuOpen\s*\)/,
      'Dashboard global Escape handler should not duplicate mobileMenuOpen dismissal'
    );
    assert.doesNotMatch(
      source,
      /else if\s*\(\s*isPersonalitySettingsOpen\s*\)/,
      'Dashboard global Escape handler should not duplicate PersonalitySettings dismissal'
    );
    assert.doesNotMatch(
      source,
      /else if\s*\(\s*isCheckInHubOpen\s*\)/,
      'Dashboard global Escape handler should not duplicate CheckInHub dismissal'
    );
  });
});
