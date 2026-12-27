export const GLOBAL_DAILY_GEMINI_CAP = 100;
export const PER_IP_DAILY_GEMINI_CAP = 15;
export const USAGE_KEY_TTL_SECONDS = 48 * 60 * 60;

export type UsageRejectReason =
  | "billing_paused"
  | "global_daily_cap"
  | "ip_daily_cap"
  | "store_unavailable";

export type UsageReserveResult =
  | { ok: true; globalCount: number; ipCount: number }
  | { ok: false; reason: UsageRejectReason };

export interface UsageReserveInput {
  day: string;
  ipHash: string;
  globalDailyCap: number;
  ipDailyCap: number;
}

export interface UsageStore {
  reserve(input: UsageReserveInput): Promise<UsageReserveResult>;
  /** Returns true when the pause was persisted to the shared store, false otherwise. */
  setBillingPaused(reason: string): Promise<boolean>;
}

const LA_DATE_PARTS_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Returns the YYYY-MM-DD calendar date in America/Los_Angeles for the given timestamp.
 */
export function getLosAngelesDay(nowMs: number = Date.now()): string {
  const parts = LA_DATE_PARTS_FORMATTER.formatToParts(new Date(nowMs));
  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

/**
 * Exact seconds remaining until the next America/Los_Angeles midnight (minimum 60 s),
 * accounting for 23-hour spring-forward and 25-hour fall-back daylight-saving days.
 */
export function secondsUntilNextLosAngelesDay(nowMs: number = Date.now()): number {
  const currentDay = getLosAngelesDay(nowMs);
  let low = Math.floor(nowMs / 1000) * 1000;
  let high = low + 26 * 3600 * 1000;

  while (high - low > 1000) {
    const mid = Math.floor((low + high) / 2000) * 1000;
    if (getLosAngelesDay(mid) === currentDay) {
      low = mid;
    } else {
      high = mid;
    }
  }

  const remainingSeconds = Math.ceil((high - nowMs) / 1000);
  return Math.max(60, remainingSeconds);
}

/**
 * Hashes a client IP with SHA-256 scoped to the America/Los_Angeles day (and optional salt)
 * so raw IPs are never stored and daily hashes cannot be correlated across days.
 */
export async function hashClientIpForDay(
  ip: string,
  day: string,
  salt = ""
): Promise<string> {
  const data = new TextEncoder().encode(`kf-ip-v1:${day}:${salt}:${ip}`);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Atomic Redis Lua script:
 * - KEYS[1]: persistent billing pause key
 * - KEYS[2]: global daily counter key
 * - KEYS[3]: per-IP daily counter key
 * - ARGV[1]: global daily cap
 * - ARGV[2]: per-IP daily cap
 * - ARGV[3]: TTL in seconds for daily counter keys
 *
 * Checks pause and both caps BEFORE incrementing so rejected calls never consume slots,
 * and increments both counters atomically inside a single server-side execution so
 * concurrent requests across multiple serverless instances cannot exceed the caps.
 */
export const RESERVE_USAGE_LUA = [
  "if redis.call('EXISTS', KEYS[1]) == 1 then",
  "  return {'billing_paused', 0, 0}",
  "end",
  "local g = tonumber(redis.call('GET', KEYS[2]) or '0')",
  "local gCap = tonumber(ARGV[1])",
  "if g >= gCap then",
  "  return {'global_daily_cap', g, 0}",
  "end",
  "local ip = tonumber(redis.call('GET', KEYS[3]) or '0')",
  "local ipCap = tonumber(ARGV[2])",
  "if ip >= ipCap then",
  "  return {'ip_daily_cap', g, ip}",
  "end",
  "local ttl = tonumber(ARGV[3])",
  "local newG = redis.call('INCR', KEYS[2])",
  "if newG == 1 or redis.call('TTL', KEYS[2]) < 0 then",
  "  redis.call('EXPIRE', KEYS[2], ttl)",
  "end",
  "local newIp = redis.call('INCR', KEYS[3])",
  "if newIp == 1 or redis.call('TTL', KEYS[3]) < 0 then",
  "  redis.call('EXPIRE', KEYS[3], ttl)",
  "end",
  "return {'ok', newG, newIp}",
].join("\n");

export interface UpstashRedisUsageStoreOptions {
  restUrl: string;
  restToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  keyPrefix?: string;
  /** Backoff delays (ms) between retry attempts when persisting a billing pause. */
  pauseRetryDelaysMs?: number[];
  /** Optional logger for non-sensitive operational warnings (never logs secrets or user data). */
  logError?: (message: string) => void;
}

/**
 * Persistent usage store backed by Upstash Redis over its HTTPS REST API.
 * Uses zero external npm dependencies and fails closed whenever the store is unreachable.
 */
export class UpstashRedisUsageStore implements UsageStore {
  private readonly restUrl: string;
  private readonly restToken: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly keyPrefix: string;
  private readonly pauseRetryDelaysMs: number[];
  private readonly logError: (message: string) => void;

  constructor(options: UpstashRedisUsageStoreOptions) {
    this.restUrl = options.restUrl.replace(/\/+$/, "");
    this.restToken = options.restToken;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.keyPrefix = options.keyPrefix ?? "kf:extract";
    this.pauseRetryDelaysMs = options.pauseRetryDelaysMs ?? [100, 250];
    this.logError = options.logError ?? ((msg) => console.error(msg));
  }

  private pauseKey(): string {
    return `${this.keyPrefix}:billing_paused`;
  }

  private globalDayKey(day: string): string {
    return `${this.keyPrefix}:day:${day}:global`;
  }

  private ipDayKey(day: string, ipHash: string): string {
    return `${this.keyPrefix}:day:${day}:ip:${ipHash}`;
  }

  private async runCommand(command: string[]): Promise<{ ok: true; result: unknown } | { ok: false }> {
    try {
      const response = await this.fetchImpl(this.restUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.restToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        return { ok: false };
      }

      const payload = (await response.json()) as { result?: unknown; error?: unknown };
      if (payload.error !== undefined && payload.error !== null) {
        return { ok: false };
      }
      return { ok: true, result: payload.result };
    } catch {
      return { ok: false };
    }
  }

  async reserve(input: UsageReserveInput): Promise<UsageReserveResult> {
    const res = await this.runCommand([
      "EVAL",
      RESERVE_USAGE_LUA,
      "3",
      this.pauseKey(),
      this.globalDayKey(input.day),
      this.ipDayKey(input.day, input.ipHash),
      String(input.globalDailyCap),
      String(input.ipDailyCap),
      String(USAGE_KEY_TTL_SECONDS),
    ]);

    if (!res.ok || !Array.isArray(res.result) || res.result.length < 1) {
      return { ok: false, reason: "store_unavailable" };
    }

    const status = res.result[0];
    if (status === "ok") {
      return {
        ok: true,
        globalCount: Number(res.result[1] ?? 0),
        ipCount: Number(res.result[2] ?? 0),
      };
    }
    if (status === "billing_paused" || status === "global_daily_cap" || status === "ip_daily_cap") {
      return { ok: false, reason: status };
    }
    return { ok: false, reason: "store_unavailable" };
  }

  async setBillingPaused(reason: string): Promise<boolean> {
    const safeReason = reason.slice(0, 120);
    const totalAttempts = 1 + this.pauseRetryDelaysMs.length;
    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      const res = await this.runCommand(["SET", this.pauseKey(), safeReason]);
      if (res.ok && res.result === "OK") {
        return true;
      }
      const delayMs = this.pauseRetryDelaysMs[attempt];
      if (delayMs !== undefined && delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    this.logError(
      "kit-forecast: failed to persist Gemini billing pause to Upstash Redis after retries; instance remains locally paused."
    );
    return false;
  }
}

export function isValidUpstashRestUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === "https:") return Boolean(parsed.hostname);
    if (parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Builds an UpstashRedisUsageStore from server env vars, or returns null when not configured.
 * Callers MUST fail closed (never call Gemini) when this returns null.
 */
export function createUsageStoreFromEnv(
  env: { UPSTASH_REDIS_REST_URL?: string; UPSTASH_REDIS_REST_TOKEN?: string },
  fetchImpl?: typeof fetch
): UsageStore | null {
  const url = env.UPSTASH_REDIS_REST_URL?.trim();
  const token = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token || !isValidUpstashRestUrl(url)) {
    return null;
  }
  return new UpstashRedisUsageStore({
    restUrl: url,
    restToken: token,
    fetchImpl,
  });
}

/**
 * Deterministic in-memory UsageStore for unit tests ONLY.
 * Never used as a production fallback when Upstash Redis is unconfigured or unavailable.
 */
export class InMemoryUsageStore implements UsageStore {
  private billingPaused = false;
  private billingPauseReason: string | null = null;
  private readonly globalCounts = new Map<string, number>();
  private readonly ipCounts = new Map<string, number>();

  async reserve(input: UsageReserveInput): Promise<UsageReserveResult> {
    if (this.billingPaused) {
      return { ok: false, reason: "billing_paused" };
    }
    const g = this.globalCounts.get(input.day) ?? 0;
    if (g >= input.globalDailyCap) {
      return { ok: false, reason: "global_daily_cap" };
    }
    const ipKey = `${input.day}:${input.ipHash}`;
    const ip = this.ipCounts.get(ipKey) ?? 0;
    if (ip >= input.ipDailyCap) {
      return { ok: false, reason: "ip_daily_cap" };
    }
    const nextG = g + 1;
    const nextIp = ip + 1;
    this.globalCounts.set(input.day, nextG);
    this.ipCounts.set(ipKey, nextIp);
    return { ok: true, globalCount: nextG, ipCount: nextIp };
  }

  async setBillingPaused(reason: string): Promise<boolean> {
    this.billingPaused = true;
    this.billingPauseReason = reason;
    return true;
  }

  clearBillingPaused(): void {
    this.billingPaused = false;
    this.billingPauseReason = null;
  }

  getBillingPauseReason(): string | null {
    return this.billingPauseReason;
  }

  isBillingPaused(): boolean {
    return this.billingPaused;
  }

  getGlobalCount(day: string): number {
    return this.globalCounts.get(day) ?? 0;
  }

  getIpCount(day: string, ipHash: string): number {
    return this.ipCounts.get(`${day}:${ipHash}`) ?? 0;
  }
}
