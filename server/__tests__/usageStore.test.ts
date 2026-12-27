import { describe, expect, it } from "vitest";
import {
  createUsageStoreFromEnv,
  getLosAngelesDay,
  GLOBAL_DAILY_GEMINI_CAP,
  hashClientIpForDay,
  PER_IP_DAILY_GEMINI_CAP,
  RESERVE_USAGE_LUA,
  secondsUntilNextLosAngelesDay,
  UpstashRedisUsageStore,
  USAGE_KEY_TTL_SECONDS,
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

describe("UpstashRedisUsageStore", () => {
  it("sends an atomic EVAL Lua command with expected keys, caps, and TTL", async () => {
    let seenUrl = "";
    let seenAuth = "";
    let seenCommand: unknown = null;

    const mockFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenAuth = (init?.headers as Record<string, string>)["Authorization"];
      seenCommand = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ result: ["ok", 1, 1] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const store = new UpstashRedisUsageStore({
      restUrl: "https://example-redis.upstash.io/",
      restToken: "mock-upstash-token",
      fetchImpl: mockFetch,
    });

    const res = await store.reserve({
      day: "2026-12-27",
      ipHash: "abcd1234",
      globalDailyCap: GLOBAL_DAILY_GEMINI_CAP,
      ipDailyCap: PER_IP_DAILY_GEMINI_CAP,
    });

    expect(res).toEqual({ ok: true, globalCount: 1, ipCount: 1 });
    expect(seenUrl).toBe("https://example-redis.upstash.io");
    expect(seenAuth).toBe("Bearer mock-upstash-token");
    expect(seenCommand).toEqual([
      "EVAL",
      RESERVE_USAGE_LUA,
      "3",
      "kf:extract:billing_paused",
      "kf:extract:day:2026-12-27:global",
      "kf:extract:day:2026-12-27:ip:abcd1234",
      String(GLOBAL_DAILY_GEMINI_CAP),
      String(PER_IP_DAILY_GEMINI_CAP),
      String(USAGE_KEY_TTL_SECONDS),
    ]);
  });

  it("maps Lua rejection reasons (billing_paused, global_daily_cap, ip_daily_cap)", async () => {
    for (const reason of ["billing_paused", "global_daily_cap", "ip_daily_cap"] as const) {
      const store = new UpstashRedisUsageStore({
        restUrl: "https://example-redis.upstash.io",
        restToken: "mock-token",
        fetchImpl: async () =>
          new Response(JSON.stringify({ result: [reason, 100, 15] }), { status: 200 }),
      });

      const res = await store.reserve({
        day: "2026-12-27",
        ipHash: "abcd",
        globalDailyCap: 100,
        ipDailyCap: 15,
      });
      expect(res).toEqual({ ok: false, reason });
    }
  });

  it("fails closed (store_unavailable) on network errors, HTTP errors, Redis errors, or bad payloads", async () => {
    const cases: Array<typeof fetch> = [
      async () => {
        throw new Error("network down");
      },
      async () => new Response("Internal error", { status: 500 }),
      async () => new Response(JSON.stringify({ error: "WRONGTYPE" }), { status: 200 }),
      async () => new Response(JSON.stringify({ result: ["unexpected_code"] }), { status: 200 }),
    ];

    for (const fetchImpl of cases) {
      const store = new UpstashRedisUsageStore({
        restUrl: "https://example-redis.upstash.io",
        restToken: "mock-token",
        fetchImpl,
      });
      const res = await store.reserve({
        day: "2026-12-27",
        ipHash: "abcd",
        globalDailyCap: 100,
        ipDailyCap: 15,
      });
      expect(res).toEqual({ ok: false, reason: "store_unavailable" });
    }
  });

  it("persists billing pause with SET command, retries transient failures, and logs if all attempts fail", async () => {
    let attempts = 0;
    let seenCommand: unknown = null;
    const storeRetryOk = new UpstashRedisUsageStore({
      restUrl: "https://example-redis.upstash.io",
      restToken: "mock-token",
      pauseRetryDelaysMs: [0, 0],
      fetchImpl: async (_input, init) => {
        attempts += 1;
        seenCommand = JSON.parse(String(init?.body));
        if (attempts < 2) {
          return new Response("temporary outage", { status: 503 });
        }
        return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
      },
    });

    expect(await storeRetryOk.setBillingPaused("paid_tier_signal:2026-12-27")).toBe(true);
    expect(attempts).toBe(2);
    expect(seenCommand).toEqual(["SET", "kf:extract:billing_paused", "paid_tier_signal:2026-12-27"]);

    const logged: string[] = [];
    let failAttempts = 0;
    const storeAllFail = new UpstashRedisUsageStore({
      restUrl: "https://example-redis.upstash.io",
      restToken: "mock-token",
      pauseRetryDelaysMs: [0, 0],
      logError: (msg) => logged.push(msg),
      fetchImpl: async () => {
        failAttempts += 1;
        return new Response("down", { status: 500 });
      },
    });

    expect(await storeAllFail.setBillingPaused("paid_tier_signal:2026-12-27")).toBe(false);
    expect(failAttempts).toBe(3);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("failed to persist Gemini billing pause");
  });

  it("createUsageStoreFromEnv returns null when missing or invalid", () => {
    expect(createUsageStoreFromEnv({})).toBeNull();
    expect(createUsageStoreFromEnv({ UPSTASH_REDIS_REST_URL: "https://example.upstash.io" })).toBeNull();
    expect(
      createUsageStoreFromEnv({
        UPSTASH_REDIS_REST_URL: "http://insecure.example.com",
        UPSTASH_REDIS_REST_TOKEN: "tok",
      })
    ).toBeNull();
    expect(
      createUsageStoreFromEnv({
        UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
        UPSTASH_REDIS_REST_TOKEN: "tok",
      })
    ).toBeInstanceOf(UpstashRedisUsageStore);
  });
});
