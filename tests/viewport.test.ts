import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(currentDir, '..');

describe('Viewport Zoom Accessibility (WCAG 2.2 SC 1.4.4)', () => {
  it('app/layout.tsx viewport export allows user pinch-to-zoom', () => {
    const layoutPath = resolve(repoRoot, 'app/layout.tsx');
    const source = readFileSync(layoutPath, 'utf8');

    const viewportMatch = source.match(/export\s+const\s+viewport\s*(?::\s*Viewport)?\s*=\s*\{([\s\S]*?)\};/);
    assert.ok(viewportMatch, 'Expected export const viewport in app/layout.tsx');

    const viewportBlock = viewportMatch[1];

    // Preserve required layout, safe-area, and theme metadata
    assert.match(viewportBlock, /width\s*:\s*['"]device-width['"]/);
    assert.match(viewportBlock, /initialScale\s*:\s*1\b/);
    assert.match(viewportBlock, /viewportFit\s*:\s*['"]cover['"]/);
    assert.match(viewportBlock, /themeColor\s*:\s*['"]#0a0a0a['"]/);

    // Must not disable user scaling
    assert.doesNotMatch(
      viewportBlock,
      /userScalable\s*:\s*false\b/,
      'app/layout.tsx viewport must not set userScalable: false'
    );

    // Must not cap maximumScale below 2 (200% zoom)
    const maxScaleMatch = viewportBlock.match(/maximumScale\s*:\s*([0-9]+(?:\.[0-9]+)?)/);
    if (maxScaleMatch) {
      const maxScale = Number(maxScaleMatch[1]);
      assert.ok(
        maxScale >= 2,
        `app/layout.tsx viewport maximumScale (${maxScale}) must be >= 2 or omitted`
      );
    }
  });

  it('public/offline.html viewport meta tag allows user pinch-to-zoom', () => {
    const offlinePath = resolve(repoRoot, 'public/offline.html');
    const html = readFileSync(offlinePath, 'utf8');

    const metaMatch = html.match(/<meta\s+name=["']viewport["']\s+content=["']([^"']+)["']/i);
    assert.ok(metaMatch, 'Expected <meta name="viewport"> in public/offline.html');

    const content = metaMatch[1];
    const directives = new Map<string, string>();
    for (const part of content.split(',')) {
      const [rawKey, rawValue] = part.split('=');
      if (rawKey) {
        directives.set(rawKey.trim().toLowerCase(), (rawValue ?? '').trim().toLowerCase());
      }
    }

    assert.strictEqual(directives.get('width'), 'device-width');
    assert.strictEqual(directives.get('initial-scale'), '1.0');
    assert.strictEqual(directives.get('viewport-fit'), 'cover');

    const userScalable = directives.get('user-scalable');
    assert.notStrictEqual(
      userScalable,
      'no',
      'public/offline.html viewport must not set user-scalable=no'
    );
    assert.notStrictEqual(
      userScalable,
      '0',
      'public/offline.html viewport must not set user-scalable=0'
    );

    const maxScaleRaw = directives.get('maximum-scale');
    if (maxScaleRaw !== undefined) {
      const maxScale = Number(maxScaleRaw);
      assert.ok(
        !Number.isNaN(maxScale) && maxScale >= 2,
        `public/offline.html viewport maximum-scale (${maxScaleRaw}) must be >= 2 or omitted`
      );
    }
  });
});
