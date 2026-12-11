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

describe('Shared Accessible UI Primitives & Migrations (WCAG 2.2 SC 2.1.1, 2.4.7, 4.1.2)', () => {
  it('defines shared :focus-visible ring styles under components/ui/focus-styles.ts', () => {
    const source = readRepoFile('components/ui/focus-styles.ts');
    assert.match(source, /FOCUS_VISIBLE_RING_CLASSES/);
    assert.match(source, /PEER_FOCUS_VISIBLE_RING_CLASSES/);
    assert.match(source, /focus-visible:ring-2/);
    assert.match(source, /peer-focus-visible:ring-2/);
  });

  it('implements SelectableListItem with native <button type="button"> inside <li> and aria-current="true"', () => {
    const source = readRepoFile('components/ui/SelectableListItem.tsx');
    assert.match(source, /<li\b/);
    assert.match(source, /<button[\s\S]*type="button"/);
    assert.match(source, /aria-current=\{isSelected \? 'true' : undefined\}/);
    assert.match(source, /FOCUS_VISIBLE_RING_CLASSES/);
  });

  it('implements IconActionButton enforcing type="button", required aria-label, aria-hidden icon wrapper, and focus reveal', () => {
    const source = readRepoFile('components/ui/IconActionButton.tsx');
    assert.match(source, /'aria-label':\s*string/);
    assert.match(source, /type="button"/);
    assert.match(source, /aria-label=\{ariaLabel\}/);
    assert.match(source, /aria-hidden="true"/);
    assert.match(source, /group-focus-within:opacity-100/);
    assert.match(source, /focus:opacity-100/);
    assert.match(source, /focus-visible:opacity-100/);
    assert.match(source, /FOCUS_VISIBLE_RING_CLASSES/);
  });

  it('implements RadioCardGroup with native <fieldset>, <legend>, visually hidden <input type="radio">, and <label> cards', () => {
    const source = readRepoFile('components/ui/RadioCardGroup.tsx');
    assert.match(source, /<fieldset\b/);
    assert.match(source, /<legend\b/);
    assert.match(source, /type="radio"/);
    assert.match(source, /className="peer sr-only"/);
    assert.match(source, /<label[\s\S]*htmlFor=\{inputId\}/);
    assert.match(source, /PEER_FOCUS_VISIBLE_RING_CLASSES/);
  });

  it('migrates Dashboard #history-sidebar entries to SelectableListItem inside <ul> without heading/paragraph elements inside buttons', () => {
    const source = readRepoFile('components/Dashboard.tsx');
    assert.match(source, /from\s+['"]@\/components\/ui\/SelectableListItem['"]/);
    assert.match(source, /<ul\b[^>]*aria-label="Saved reflections"/);
    assert.match(source, /<SelectableListItem[\s\S]*id=\{`entry-item-\$\{entry\.id\}`\}/);
    assert.match(source, /isSelected=\{isSelected\}/);

    // Ensure the SelectableListItem block does not nest <h3> or <p> inside <button>
    const itemMatch = source.match(/<SelectableListItem[\s\S]*?<\/SelectableListItem>/);
    assert.ok(itemMatch, 'Expected SelectableListItem usage in Dashboard.tsx');
    assert.doesNotMatch(itemMatch[0], /<h[1-6]\b/);
    assert.doesNotMatch(itemMatch[0], /<p\b/);
    assert.doesNotMatch(itemMatch[0], /<div\b/);
  });

  it('migrates Dashboard message copy button to IconActionButton with contextual labels and polite role="status" live region', () => {
    const source = readRepoFile('components/Dashboard.tsx');
    assert.match(source, /from\s+['"]@\/components\/ui\/IconActionButton['"]/);
    assert.match(source, /<IconActionButton[\s\S]*id=\{`copy-msg-btn-\$\{msg\.id\}`\}/);
    assert.match(
      source,
      /aria-label=\{copiedMessageId === msg\.id \? 'Copied message' : 'Copy message'\}/
    );
    assert.match(source, /revealOnHoverOrFocus/);
    assert.match(
      source,
      /<div[\s\S]*id="copy-status-live-region"[\s\S]*role="status"[\s\S]*aria-live="polite"/
    );
  });

  it('migrates PersonalitySettings persona selector onto RadioCardGroup and keeps modal open on persona selection', () => {
    const source = readRepoFile('components/PersonalitySettings.tsx');
    assert.match(source, /from\s+['"]@\/components\/ui\/RadioCardGroup['"]/);
    assert.match(source, /<RadioCardGroup<AIPersonality>/);
    assert.match(source, /cardId:\s*`personality-card-\$\{option\.id\}`/);
    assert.match(source, /testId:\s*`personality-card-\$\{option\.alias \|\| option\.id\}`/);

    // Must not use legacy custom div role="radio" with tabIndex={0} on every card
    assert.doesNotMatch(source, /role="radiogroup"/);
    assert.doesNotMatch(source, /role="radio"/);

    // handleSelectPersonality must persist via onSave without calling onClose()
    const handlerMatch = source.match(
      /const handleSelectPersonality\s*=\s*async[\s\S]*?\n  \};/
    );
    assert.ok(handlerMatch, 'Expected handleSelectPersonality in PersonalitySettings.tsx');
    assert.match(handlerMatch[0], /await onSave\(updated\)/);
    assert.doesNotMatch(
      handlerMatch[0],
      /onClose\s*\(/,
      'handleSelectPersonality must not call onClose() so ArrowUp/ArrowDown exploration keeps the modal open'
    );
  });
});
