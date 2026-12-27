import { neon } from "@neondatabase/serverless";

export const GLOBAL_DAILY_GEMINI_CAP = 100;
export const PER_IP_DAILY_GEMINI_CAP = 15;
export const USAGE_RETENTION_HOURS = 48;
/**
 * Default timeout (12 s) for Neon HTTPS SQL requests, allowing enough time
 * for a Neon Free compute to wake from scale-to-zero sleep.
 */
export const DEFAULT_NEON_TIMEOUT_MS = 12_000;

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

export interface SetBillingPausedOptions {
  /** Absolute epoch ms deadline (from the same clock as nowMs) to stay inside the function time limit. */
  deadlineMs?: number;
}

export interface UsageStore {
  reserve(input: UsageReserveInput): Promise<UsageReserveResult>;
  /** Returns true when the pause was persisted to the shared store, false otherwise. */
  setBillingPaused(reason: string, options?: SetBillingPausedOptions): Promise<boolean>;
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
 * Hashes a client IP with SHA-256 scoped to the America/Los_Angeles day (and secret salt)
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

export const RESERVE_USAGE_SQL =
  "SELECT status, global_count, ip_count FROM public.extract_usage_reserve($1::date, $2::text, $3::integer, $4::integer)";

export const SET_BILLING_PAUSED_SQL =
  "SELECT public.extract_usage_set_billing_paused($1::text) AS paused";

export type NeonQueryRunner = (
  query: string,
  params: unknown[],
  signal: AbortSignal
) => Promise<Record<string, unknown>[]>;

export interface NeonUsageStoreOptions {
  databaseUrl: string;
  /** Timeout (ms) per Neon HTTPS SQL call; defaults to 12,000 ms for Neon cold-wake headroom. */
  timeoutMs?: number;
  /** Backoff delays (ms) between retry attempts when persisting a billing pause. */
  pauseRetryDelaysMs?: number[];
  /** Injectable query runner for deterministic unit tests. */
  queryImpl?: NeonQueryRunner;
  /** Optional clock (epoch ms) for deterministic deadline budget tests. */
  nowMs?: () => number;
  /** Optional logger for non-sensitive operational warnings (never logs secrets or user data). */
  logError?: (message: string) => void;
}

/**
 * Persistent usage store backed by Neon Postgres over HTTPS (@neondatabase/serverless).
 * Calls the least-privilege SECURITY DEFINER RPCs defined in db/migrations/202612270001_extract_usage_limits.sql
 * and fails closed whenever the database is unconfigured or unreachable.
 */
export class NeonUsageStore implements UsageStore {
  private readonly queryRunner: NeonQueryRunner;
  private readonly timeoutMs: number;
  private readonly pauseRetryDelaysMs: number[];
  private readonly nowMs: () => number;
  private readonly logError: (message: string) => void;

  constructor(options: NeonUsageStoreOptions) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_NEON_TIMEOUT_MS;
    this.pauseRetryDelaysMs = options.pauseRetryDelaysMs ?? [250, 750];
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.logError = options.logError ?? ((msg) => console.error(msg));

    if (options.queryImpl) {
      this.queryRunner = options.queryImpl;
    } else {
      const sql = neon(options.databaseUrl);
      this.queryRunner = async (query, params, signal) => {
        const rows = await sql.query(query, params, { fetchOptions: { signal } });
        return rows as Record<string, unknown>[];
      };
    }
  }

  private async runQuery(
    query: string,
    params: unknown[],
    timeoutMs: number = this.timeoutMs
  ): Promise<{ ok: true; rows: Record<string, unknown>[] } | { ok: false }> {
    if (timeoutMs <= 0) {
      return { ok: false };
    }
    try {
      const signal = AbortSignal.timeout(timeoutMs);
      const rows = await this.queryRunner(query, params, signal);
      if (!Array.isArray(rows)) {
        return { ok: false };
      }
      return { ok: true, rows };
    } catch {
      return { ok: false };
    }
  }

  async reserve(input: UsageReserveInput): Promise<UsageReserveResult> {
    const res = await this.runQuery(RESERVE_USAGE_SQL, [
      input.day,
      input.ipHash,
      input.globalDailyCap,
      input.ipDailyCap,
    ]);

    if (!res.ok || res.rows.length < 1) {
      return { ok: false, reason: "store_unavailable" };
    }

    const row = res.rows[0];
    const status = row?.status;
    if (status === "ok") {
      return {
        ok: true,
        globalCount: Number(row.global_count ?? 0),
        ipCount: Number(row.ip_count ?? 0),
      };
    }
    if (status === "billing_paused" || status === "global_daily_cap" || status === "ip_daily_cap") {
      return { ok: false, reason: status };
    }
    return { ok: false, reason: "store_unavailable" };
  }

  async setBillingPaused(reason: string, options?: SetBillingPausedOptions): Promise<boolean> {
    const safeReason = reason.slice(0, 120);
    const totalAttempts = 1 + this.pauseRetryDelaysMs.length;
    const deadlineMs = options?.deadlineMs;

    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      const remainingMs =
        deadlineMs !== undefined ? deadlineMs - this.nowMs() : this.timeoutMs;
      if (remainingMs <= 0) {
        break;
      }

      const attemptTimeoutMs = Math.min(this.timeoutMs, remainingMs);
      const res = await this.runQuery(SET_BILLING_PAUSED_SQL, [safeReason], attemptTimeoutMs);
      if (res.ok && res.rows.length >= 1 && res.rows[0]?.paused === true) {
        return true;
      }

      const delayMs = this.pauseRetryDelaysMs[attempt];
      if (delayMs !== undefined) {
        if (deadlineMs !== undefined && deadlineMs - this.nowMs() <= delayMs) {
          break;
        }
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }
    this.logError(
      "kit-forecast: failed to persist Gemini billing pause to Neon Postgres after retries; instance remains locally paused."
    );
    return false;
  }
}

export function isValidNeonDatabaseUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
      return false;
    }
    const dbName = parsed.pathname.replace(/^\/+/, "");
    return Boolean(parsed.hostname && dbName);
  } catch {
    return false;
  }
}

/**
 * Builds a NeonUsageStore from KIT_FORECAST_DB_URL, or returns null when not configured.
 * Callers MUST fail closed (never call Gemini) when this returns null.
 */
export function createUsageStoreFromEnv(
  env: { KIT_FORECAST_DB_URL?: string }
): UsageStore | null {
  const url = env.KIT_FORECAST_DB_URL?.trim();
  if (!url || !isValidNeonDatabaseUrl(url)) {
    return null;
  }
  return new NeonUsageStore({ databaseUrl: url });
}

/**
 * Deterministic in-memory UsageStore for unit tests ONLY.
 * Never used as a production fallback when Neon Postgres is unconfigured or unavailable.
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

  isBillingPaused(): boolean {
    return this.billingPaused;
  }

  getBillingPauseReason(): string | null {
    return this.billingPauseReason;
  }

  getGlobalCount(day: string): number {
    return this.globalCounts.get(day) ?? 0;
  }

  getIpCount(day: string, ipHash: string): number {
    return this.ipCounts.get(`${day}:${ipHash}`) ?? 0;
  }
}
