import { describe, it, expect } from 'vitest';
import nextConfig from '@/next.config';

describe('Next.js HTTP Security Headers & Service Worker Cache-Control', () => {
  it('configures baseline security headers on /(.*) and no-cache on /sw.js', async () => {
    expect(typeof nextConfig.headers).toBe('function');
    const rules = await nextConfig.headers!();

    const globalRule = rules.find((r) => r.source === '/(.*)');
    expect(globalRule).toBeDefined();

    const headerMap = new Map(
      globalRule!.headers.map((h) => [h.key.toLowerCase(), h.value])
    );

    const csp = headerMap.get('content-security-policy');
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");

    expect(headerMap.get('x-frame-options')).toBe('DENY');
    expect(headerMap.get('x-content-type-options')).toBe('nosniff');
    expect(headerMap.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(headerMap.get('strict-transport-security')).toBe(
      'max-age=63072000; includeSubDomains; preload'
    );

    const swRule = rules.find((r) => r.source === '/sw.js');
    expect(swRule).toBeDefined();
    const swHeaderMap = new Map(
      swRule!.headers.map((h) => [h.key.toLowerCase(), h.value])
    );
    expect(swHeaderMap.get('cache-control')).toBe('no-cache, no-store, must-revalidate');
  });
});
