import migrationSql from "../../db/migrations/202612270001_extract_usage_limits.sql?raw";
import { describe, expect, it } from "vitest";
import {
  createUsageStoreFromEnv,
  DEFAULT_NEON_TIMEOUT_MS,
  getLosAngelesDay,
  GLOBAL_DAILY_GEMINI_CAP,
  hashClientIpForDay,
  isValidNeonDatabaseUrl,
  NeonUsageStore,
  PER_IP_DAILY_GEMINI_CAP,
  RESERVE_USAGE_SQL,
  secondsUntilNextLosAngelesDay,
  SET_BILLING_PAUSED_SQL,
  type NeonQueryRunner,
} from "../usageStore";

describe("America/Los_Angeles day & IP hashing helpers", () => {
  it("computes the America/Los_Angeles calendar date across UTC midnight boundaries", () => {
    // 2026-12-28T07:59:59Z is 2026-12-27 23:59:59 PST (UTC-8)
    expect(getLosAngelesDay(Date.parse("2026-12-28T07:59:59Z"))).toBe("2026-12-27");
    // 2026-12-28T08:00:00Z is 2026-12-28 00:00:00 PST (UTC-8)
    expect(getLosAngelesDay(Date.parse("2026-12-28T08:00:00Z"))).toBe("2026-12-28");
    // 2026-07-02T06:59:59Z is 2026-07-01 23:59:59 PDT (UTC-7)
    expect(getLosAngelesDay(Date.parse("2026-07-02T06:59:59Z"))).toBe("2026-07-01");
    // 2026-07-02T07:00:00Z is 2026-07-02 00:00:00 PDT (UTC-7)
    expect(getLosAngelesDay(Date.parse("2026-07-02T07:00:00Z"))).toBe("2026-07-02");
  });

  it("computes exact Retry-After seconds until next America/Los_Angeles midnight including DST days", () => {
    // 23:59:30 PST -> clamped to minimum 60 s
    expect(secondsUntilNextLosAngelesDay(Date.parse("2026-12-28T07:59:30Z"))).toBe(60);
    // Normal winter day 00:00:00 PST -> 24 hours (86,400 s)
    expect(secondsUntilNextLosAngelesDay(Date.parse("2026-12-28T08:00:00Z"))).toBe(86_400);
    // Spring-forward DST day (March 14, 2027 00:00:00 PST) -> 23 hours (82,800 s)
    expect(secondsUntilNextLosAngelesDay(Date.parse("2027-03-14T08:00:00Z"))).toBe(23 * 3600);
    // Fall-back DST day (November 7, 2027 00:00:00 PDT) -> 25 hours (90,000 s)
    expect(secondsUntilNextLosAngelesDay(Date.parse("2027-11-07T07:00:00Z"))).toBe(25 * 3600);
  });

  it("hashes client IPs with SHA-256 rotated by day and optional salt (never raw IP)", async () => {
    const ip = "198.51.100.42";
    const hDay1 = await hashClientIpForDay(ip, "2026-12-27", "salt-a");
    const hDay2 = await hashClientIpForDay(ip, "2026-12-28", "salt-a");
    const hSaltB = await hashClientIpForDay(ip, "2026-12-27", "salt-b");

    expect(hDay1).toMatch(/^[0-9a-f]{64}$/);
    expect(hDay1).not.toContain(ip);
    expect(hDay1).not.toBe(hDay2);
    expect(hDay1).not.toBe(hSaltB);
  });
});

describe("NeonUsageStore", () => {
  const MOCK_DB_URL = "postgresql://kit_forecast_extract:mock-pass@ep-demo.us-west-2.aws.neon.tech/neondb?sslmode=require";

  it("defaults timeout to >= 10 s so Neon Free computes can wake from sleep", () => {
    expect(DEFAULT_NEON_TIMEOUT_MS).toBeGreaterThanOrEqual(10_000);
  });

  it("calls public.extract_usage_reserve over HTTPS SQL with expected parameters and AbortSignal", async () => {
    let seenQuery = "";
    let seenParams: unknown[] = [];
    let seenSignal: AbortSignal | undefined;

    const queryImpl: NeonQueryRunner = async (query, params, signal) => {
      seenQuery = query;
      seenParams = params;
      seenSignal = signal;
      return [{ status: "ok", global_count: 1, ip_count: 1 }];
    };

    const store = new NeonUsageStore({ databaseUrl: MOCK_DB_URL, queryImpl });
    const ipHash = "a".repeat(64);
    const res = await store.reserve({
      day: "2026-12-27",
      ipHash,
      globalDailyCap: GLOBAL_DAILY_GEMINI_CAP,
      ipDailyCap: PER_IP_DAILY_GEMINI_CAP,
    });

    expect(res).toEqual({ ok: true, globalCount: 1, ipCount: 1 });
    expect(seenQuery).toBe(RESERVE_USAGE_SQL);
    expect(seenParams).toEqual([
      "2026-12-27",
      ipHash,
      GLOBAL_DAILY_GEMINI_CAP,
      PER_IP_DAILY_GEMINI_CAP,
    ]);
    expect(seenSignal).toBeDefined();
    expect(seenSignal?.aborted).toBe(false);
  });

  it("maps SQL rejection statuses (billing_paused, global_daily_cap, ip_daily_cap)", async () => {
    for (const reason of ["billing_paused", "global_daily_cap", "ip_daily_cap"] as const) {
      const store = new NeonUsageStore({
        databaseUrl: MOCK_DB_URL,
        queryImpl: async () => [{ status: reason, global_count: 100, ip_count: 15 }],
      });

      const res = await store.reserve({
        day: "2026-12-27",
        ipHash: "b".repeat(64),
        globalDailyCap: 100,
        ipDailyCap: 15,
      });
      expect(res).toEqual({ ok: false, reason });
    }
  });

  it("fails closed (store_unavailable) on query errors, empty rows, or unexpected statuses", async () => {
    const cases: NeonQueryRunner[] = [
      async () => {
        throw new Error("neon cold wake timeout");
      },
      async () => [],
      async () => [{ status: "unexpected_status" }],
    ];

    for (const queryImpl of cases) {
      const store = new NeonUsageStore({ databaseUrl: MOCK_DB_URL, queryImpl });
      const res = await store.reserve({
        day: "2026-12-27",
        ipHash: "c".repeat(64),
        globalDailyCap: 100,
        ipDailyCap: 15,
      });
      expect(res).toEqual({ ok: false, reason: "store_unavailable" });
    }
  });

  it("persists billing pause via extract_usage_set_billing_paused, retries transient failures, and logs if all attempts fail", async () => {
    let attempts = 0;
    let seenQuery = "";
    let seenParams: unknown[] = [];

    const storeRetryOk = new NeonUsageStore({
      databaseUrl: MOCK_DB_URL,
      pauseRetryDelaysMs: [0, 0],
      queryImpl: async (query, params) => {
        attempts += 1;
        seenQuery = query;
        seenParams = params;
        if (attempts < 2) {
          throw new Error("temporary neon error");
        }
        return [{ paused: true }];
      },
    });

    expect(await storeRetryOk.setBillingPaused("paid_tier_signal:2026-12-27")).toBe(true);
    expect(attempts).toBe(2);
    expect(seenQuery).toBe(SET_BILLING_PAUSED_SQL);
    expect(seenParams).toEqual(["paid_tier_signal:2026-12-27"]);

    const logged: string[] = [];
    let failAttempts = 0;
    const storeAllFail = new NeonUsageStore({
      databaseUrl: MOCK_DB_URL,
      pauseRetryDelaysMs: [0, 0],
      logError: (msg) => logged.push(msg),
      queryImpl: async () => {
        failAttempts += 1;
        throw new Error("db unreachable");
      },
    });

    expect(await storeAllFail.setBillingPaused("paid_tier_signal:2026-12-27")).toBe(false);
    expect(failAttempts).toBe(3);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("failed to persist Gemini billing pause to Neon Postgres");
  });

  it("stops retrying setBillingPaused before exceeding the request deadline budget", async () => {
    let fakeNow = 1_000_000;
    let attempts = 0;
    const logged: string[] = [];

    const store = new NeonUsageStore({
      databaseUrl: MOCK_DB_URL,
      timeoutMs: 12_000,
      pauseRetryDelaysMs: [250, 750],
      nowMs: () => fakeNow,
      logError: (msg) => logged.push(msg),
      queryImpl: async () => {
        attempts += 1;
        // Simulate a 10 s timeout on the first attempt that exhausts the remaining budget
        fakeNow += 10_000;
        throw new Error("timeout");
      },
    });

    // Only 8 s left in the whole-request deadline -> 1 attempt runs, then loop stops without retrying
    const saved = await store.setBillingPaused("paid_tier_signal:2026-12-27", {
      deadlineMs: fakeNow + 8_000,
    });
    expect(saved).toBe(false);
    expect(attempts).toBe(1);
    expect(logged).toHaveLength(1);

    // If deadline is already exhausted (0 ms remaining), zero DB attempts run and it fails closed cleanly
    let zeroAttempts = 0;
    const exhaustedStore = new NeonUsageStore({
      databaseUrl: MOCK_DB_URL,
      nowMs: () => fakeNow,
      logError: () => {},
      queryImpl: async () => {
        zeroAttempts += 1;
        return [{ paused: true }];
      },
    });
    expect(
      await exhaustedStore.setBillingPaused("paid_tier_signal:2026-12-27", {
        deadlineMs: fakeNow,
      })
    ).toBe(false);
    expect(zeroAttempts).toBe(0);
  });

  it("validates Neon Postgres URLs and returns null when missing or invalid", () => {
    expect(isValidNeonDatabaseUrl("")).toBe(false);
    expect(isValidNeonDatabaseUrl("https://example.upstash.io")).toBe(false);
    expect(isValidNeonDatabaseUrl("postgresql://user:pass@ep-demo.neon.tech/")).toBe(false);
    expect(isValidNeonDatabaseUrl(MOCK_DB_URL)).toBe(true);

    expect(createUsageStoreFromEnv({})).toBeNull();
    expect(createUsageStoreFromEnv({ KIT_FORECAST_DB_URL: "http://not-postgres" })).toBeNull();
    expect(createUsageStoreFromEnv({ KIT_FORECAST_DB_URL: MOCK_DB_URL })).toBeInstanceOf(
      NeonUsageStore
    );
  });
});

describe("Neon usage limits SQL migration invariants", () => {
  it("defines least-privilege SQL role (no password), consistent advisory lock, CHECK caps, and 48h cleanup", () => {
    const sql = migrationSql;

    expect(sql).toContain("STATUS: UNAPPLIED");
    expect(sql).toContain("create role kit_forecast_extract login noinherit nobypassrls nocreatedb nocreaterole");
    // Never embed a real password in a migration
    expect(sql).not.toMatch(/create roles+kit_forecast_extract[^;]*passwords+'/i);
    expect(sql).toContain("neon_superuser");
    expect(sql).toContain("revoke all on table public.extract_billing_pause from public, kit_forecast_extract");
    expect(sql).toContain("revoke all on table public.extract_usage_global from public, kit_forecast_extract");
    expect(sql).toContain("revoke all on table public.extract_usage_ip from public, kit_forecast_extract");
    expect(sql).toContain("security definer");
    expect(sql).toContain("set search_path = ''");
    expect(sql).toContain("pg_catalog.pg_advisory_xact_lock");
    expect(sql).toContain("interval '48 hours'");
    expect(sql).toContain("check (calls between 0 and 100)");
    expect(sql).toContain("check (calls between 0 and 15)");
    expect(sql).toContain("grant execute on function public.extract_usage_reserve");
    expect(sql).toContain("grant execute on function public.extract_usage_set_billing_paused");
  });

  it("checks billing pause and both caps BEFORE inserting/upserting any counter rows", () => {
    const reserveStart = migrationSql.indexOf("create function public.extract_usage_reserve");
    const reserveEnd = migrationSql.indexOf("create function public.extract_usage_set_billing_paused");
    const body = migrationSql.slice(reserveStart, reserveEnd);

    const pauseCheckIdx = body.indexOf("from public.extract_billing_pause");
    const globalCapCheckIdx = body.indexOf("if v_global >= p_global_cap");
    const ipCapCheckIdx = body.indexOf("if v_ip >= p_ip_cap");
    const firstGlobalInsertIdx = body.indexOf("insert into public.extract_usage_global");
    const firstIpInsertIdx = body.indexOf("insert into public.extract_usage_ip");

    expect(pauseCheckIdx).toBeGreaterThan(-1);
    expect(globalCapCheckIdx).toBeGreaterThan(pauseCheckIdx);
    expect(ipCapCheckIdx).toBeGreaterThan(globalCapCheckIdx);
    expect(firstGlobalInsertIdx).toBeGreaterThan(ipCapCheckIdx);
    expect(firstIpInsertIdx).toBeGreaterThan(ipCapCheckIdx);
  });
});
