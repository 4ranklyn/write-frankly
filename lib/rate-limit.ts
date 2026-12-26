export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface SlidingWindowOptions {
  windowMs: number;
  maxRequests: number;
  maxKeys?: number;
}

/**
 * Bounded in-memory sliding-window rate limiter keyed by user ID (or fallback identifier).
 * Evicts expired keys first, then oldest keys when maxKeys is reached to bound memory usage.
 */
export class SlidingWindowRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxKeys: number;
  private readonly store = new Map<string, number[]>();

  constructor(options: SlidingWindowOptions) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
    this.maxKeys = options.maxKeys ?? 5000;
  }

  check(key: string, now: number = Date.now(), maxRequestsOverride?: number): RateLimitResult {
    const limit = maxRequestsOverride ?? this.maxRequests;
    const cutoff = now - this.windowMs;

    const existing = this.store.get(key);
    const activeTimestamps = existing ? existing.filter((ts) => ts > cutoff) : [];

    if (activeTimestamps.length >= limit) {
      const oldestActive = activeTimestamps[0];
      const retryAfterMs = Math.max(1000, oldestActive + this.windowMs - now);
      this.store.set(key, activeTimestamps);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    if (!this.store.has(key) && this.store.size >= this.maxKeys) {
      this.evict(now);
    }

    activeTimestamps.push(now);
    // Refresh insertion order for LRU-like eviction
    this.store.delete(key);
    this.store.set(key, activeTimestamps);

    return {
      allowed: true,
      remaining: Math.max(0, limit - activeTimestamps.length),
      retryAfterSeconds: 0,
    };
  }

  private evict(now: number): void {
    const cutoff = now - this.windowMs;
    for (const [k, timestamps] of this.store.entries()) {
      const valid = timestamps.filter((ts) => ts > cutoff);
      if (valid.length === 0) {
        this.store.delete(k);
      }
    }
    while (this.store.size >= this.maxKeys) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }

  reset(): void {
    this.store.clear();
  }
}

export interface BoundedTtlCacheOptions {
  ttlMs: number;
  maxEntries?: number;
}

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

/**
 * Bounded in-memory TTL cache with expired-first then oldest-entry eviction.
 */
export class BoundedTtlCache<V> {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly store = new Map<string, CacheEntry<V>>();

  constructor(options: BoundedTtlCacheOptions) {
    this.ttlMs = options.ttlMs;
    this.maxEntries = options.maxEntries ?? 2000;
  }

  get(key: string, now: number = Date.now()): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: V, now: number = Date.now()): void {
    if (!this.store.has(key) && this.store.size >= this.maxEntries) {
      this.evict(now);
    }
    this.store.delete(key);
    this.store.set(key, {
      value,
      expiresAt: now + this.ttlMs,
    });
  }

  private evict(now: number): void {
    for (const [k, entry] of this.store.entries()) {
      if (entry.expiresAt <= now) {
        this.store.delete(k);
      }
    }
    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }

  clear(): void {
    this.store.clear();
  }
}

// Shared route instances (kept outside route.ts so Next.js route exports stay clean)
export const reflectRateLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  maxKeys: 5000,
});

export const REFLECT_ANONYMOUS_MAX_REQUESTS = 5;

export const geocodeRateLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  maxKeys: 5000,
});

export const geocodeCache = new BoundedTtlCache<string>({
  ttlMs: 15 * 60_000, // 15 minutes
  maxEntries: 2000,
});
