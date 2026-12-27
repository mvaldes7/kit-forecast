export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface SlidingWindowConfig {
  maxRequests: number;
  windowMs: number;
}

/**
 * Lightweight per-instance sliding-window rate limiter keyed by Vercel's trusted client IP.
 *
 * Serverless limitation: Vercel Functions (including Fluid Compute) scale to zero when idle
 * and can run across multiple warm instances concurrently, so in-memory state is best-effort
 * per warm instance rather than a globally consistent quota. For private single-owner hosting
 * behind Vercel Authentication ("All Deployments") this guards against accidental bursts;
 * if ever opened publicly, add Vercel Firewall rate-limiting rules or an external store (Redis).
 */
export class InMemoryRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(config: SlidingWindowConfig) {
    this.maxRequests = config.maxRequests;
    this.windowMs = config.windowMs;
  }

  check(key: string, nowMs = Date.now()): RateLimitResult {
    const cutoff = nowMs - this.windowMs;
    const prev = this.hits.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.hits.set(key, recent);
      return { allowed: false, retryAfterSeconds };
    }

    recent.push(nowMs);
    this.hits.set(key, recent);

    // Prevent unbounded map growth under rotating IPs
    if (this.hits.size > 2000) {
      for (const [k, timestamps] of this.hits) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
          this.hits.delete(k);
        }
      }
    }

    return { allowed: true, retryAfterSeconds: 0 };
  }
}
