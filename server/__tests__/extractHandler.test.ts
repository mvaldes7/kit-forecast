import { describe, expect, it } from "vitest";
import extractStudyFunction from "../../api/extract-study";
import { DOCX_MIME } from "../../src/study/documentFormats";
import { MAX_PDF_UPLOAD_BYTES, normalizeExtractionPayload } from "../../src/study/extraction";
import { FICTIONAL_DOCX_BYTES } from "./docxFixture";
import { buildMockLabManualExtraction } from "../../src/study/fictionalExtractionDemo";
import fictionalStudy from "../../src/study/fictionalStudy.json";
import { getTrustedClientIp, handleExtractRequest, MAX_REQUEST_BUDGET_MS, type ServerEnv } from "../extractHandler";
import { DEFAULT_MAX_OUTPUT_TOKENS, EXTRACTION_SYSTEM_PROMPT } from "../gemini";
import { InMemoryRateLimiter } from "../rateLimit";
import { GLOBAL_DAILY_GEMINI_CAP, InMemoryUsageStore, PER_IP_DAILY_GEMINI_CAP, type UsageStore } from "../usageStore";

const TEST_TOKEN = "test-extract-token-12345";

function makePdfRequest(
  bytes: Uint8Array,
  options: {
    filename?: string;
    mimeType?: string;
    origin?: string | null;
    vercelIp?: string;
    realIp?: string;
    xff?: string;
    token?: string | null;
    method?: string;
  } = {}
): Request {
  const form = new FormData();
  const blob = new Blob([bytes.slice().buffer], { type: options.mimeType ?? "application/pdf" });
  form.append("file", blob, options.filename ?? "fictional-manual.pdf");

  const headers: Record<string, string> = {};
  if (options.origin !== null) {
    headers["origin"] = options.origin ?? "https://kit-forecast.vercel.app";
  }
  if (options.vercelIp) headers["x-vercel-forwarded-for"] = options.vercelIp;
  if (options.realIp) headers["x-real-ip"] = options.realIp;
  if (options.xff) headers["x-forwarded-for"] = options.xff;
  if (options.token !== null && options.token !== undefined) {
    headers["x-extract-token"] = options.token;
  }

  return new Request("https://kit-forecast.vercel.app/api/extract-study", {
    method: options.method ?? "POST",
    headers,
    body: options.method && options.method !== "POST" ? undefined : form,
  });
}

const VERCEL_PROTECTED_ENV: ServerEnv = {
  GEMINI_API_KEY: "test-mock-key-not-a-real-secret",
  GEMINI_MODEL: "gemini-3.5-flash-lite",
  ALLOWED_ORIGINS: "https://kit-forecast.vercel.app",
  VERCEL_AUTH_PROTECTION_ENABLED: "true",
  VERCEL_ENV: "production",
};

const TOKEN_ENV: ServerEnv = {
  GEMINI_API_KEY: "test-mock-key-not-a-real-secret",
  GEMINI_MODEL: "gemini-3.5-flash-lite",
  ALLOWED_ORIGINS: "http://localhost:5173",
  EXTRACT_AUTH_TOKEN: TEST_TOKEN,
};

const FICTIONAL_PDF_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >> endobj\n3 0 obj << /Type /Page >> endobj\n4 0 obj << /Type /Page >> endobj\n5 0 obj << /Type /Page >> endobj\n%%EOF"
);

const TWO_PAGE_PDF_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Type /Page >> endobj\n%%EOF"
);

describe("Gemini extraction prompt schema completeness", () => {
  it("documents every required StudyPlan root and nested field and includes an example", () => {
    const requiredTokens = [
      "schemaVersion",
      "studyCode",
      "title",
      "isFictional",
      "description",
      "centralLabName",
      "destinations",
      "tubeTypes",
      "visits",
      "scheduleRules",
      "populations",
      "arms",
      "cohorts",
      "allocations",
      "applicability",
      "includeArmIds",
      "unresolvedRules",
      "missing_allocation",
      "empty_include",
      "crossover_or_adaptive",
      "defaultEnrollment",
      "defaultAssumptions",
      "dayOffset",
      "isScreening",
      "tubesPerVisit",
      "storageCondition",
      "stabilityHours",
      "routing",
      "aliquots",
      "screeningFailureRate",
      "dropoutRate",
      "missedCollection",
      "improperStorage",
      "transitLoss",
      "destruction",
      "stabilityExpiry",
      "siteHoldHours",
      "inboundTransitHours",
      "processingHours",
      "outboundTransitHours",
      "UNTRUSTED USER DATA",
    ];
    for (const token of requiredTokens) {
      expect(EXTRACTION_SYSTEM_PROMPT).toContain(token);
    }
  });
});

describe("Vercel Node.js Function /api/extract-study (fail-closed protection & origins)", () => {
  it("fails closed with 503 when neither VERCEL_AUTH_PROTECTION_ENABLED nor EXTRACT_AUTH_TOKEN is configured", async () => {
    const req = makePdfRequest(FICTIONAL_PDF_BYTES);
    const res = await handleExtractRequest(req, {
      GEMINI_API_KEY: "test-key",
      ALLOWED_ORIGINS: "https://kit-forecast.vercel.app",
    });
    expect(res.status).toBe(503);
  });

  it("rejects preview deployments by default (403) unless ALLOW_PREVIEW_EXTRACT=true and exact origin allowed", async () => {
    const previewOrigin = "https://kit-forecast-git-branch-team.vercel.app";
    const req = makePdfRequest(FICTIONAL_PDF_BYTES, { origin: previewOrigin });

    const rBlocked = await handleExtractRequest(req, {
      ...VERCEL_PROTECTED_ENV,
      ALLOWED_ORIGINS: previewOrigin,
      VERCEL_ENV: "preview",
    });
    expect(rBlocked.status).toBe(403);

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      study: fictionalStudy,
                      citations: [{ path: "visits[0]", page: 1, excerpt: "Screening." }],
                      uncertainFields: [],
                      warnings: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const rAllowed = await handleExtractRequest(req, {
      ...VERCEL_PROTECTED_ENV,
      ALLOWED_ORIGINS: previewOrigin,
      VERCEL_ENV: "preview",
      ALLOW_PREVIEW_EXTRACT: "true",
    }, {
      fetchImpl: mockFetch,
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
      usageStore: new InMemoryUsageStore(),
      billingState: { pendingPauseReason: null },
    });
    expect(rAllowed.status).toBe(200);
  });

  it("rejects missing Origin, empty ALLOWED_ORIGINS, and wildcard ALLOWED_ORIGINS fail-closed with 403", async () => {
    expect(
      (await handleExtractRequest(makePdfRequest(FICTIONAL_PDF_BYTES, { origin: null }), VERCEL_PROTECTED_ENV)).status
    ).toBe(403);
    expect(
      (await handleExtractRequest(makePdfRequest(FICTIONAL_PDF_BYTES), { ...VERCEL_PROTECTED_ENV, ALLOWED_ORIGINS: "" }))
        .status
    ).toBe(403);
    expect(
      (
        await handleExtractRequest(makePdfRequest(FICTIONAL_PDF_BYTES), {
          ...VERCEL_PROTECTED_ENV,
          ALLOWED_ORIGINS: "*,https://*.vercel.app",
        })
      ).status
    ).toBe(403);
  });

  it("enforces EXTRACT_AUTH_TOKEN when running in token-only mode (401 on missing/wrong token)", async () => {
    const reqNoToken = makePdfRequest(FICTIONAL_PDF_BYTES, { origin: "http://localhost:5173", token: null });
    expect((await handleExtractRequest(reqNoToken, TOKEN_ENV)).status).toBe(401);

    const reqBadToken = makePdfRequest(FICTIONAL_PDF_BYTES, { origin: "http://localhost:5173", token: "wrong" });
    expect((await handleExtractRequest(reqBadToken, TOKEN_ENV)).status).toBe(401);
  });

  it("uses Vercel trusted IP headers (x-vercel-forwarded-for, x-real-ip) and ignores spoofed x-forwarded-for", async () => {
    const req1 = makePdfRequest(FICTIONAL_PDF_BYTES, {
      vercelIp: "198.51.100.42, 10.0.0.1",
      xff: "203.0.113.1",
    });
    expect(getTrustedClientIp(req1)).toBe("198.51.100.42");

    const req2 = makePdfRequest(FICTIONAL_PDF_BYTES, {
      realIp: "198.51.100.99",
      xff: "203.0.113.2",
    });
    expect(getTrustedClientIp(req2)).toBe("198.51.100.99");

    const reqOnlyXff = makePdfRequest(FICTIONAL_PDF_BYTES, { xff: "203.0.113.3" });
    expect(getTrustedClientIp(reqOnlyXff)).toBe("unknown");

    const limiter = new InMemoryRateLimiter({ maxRequests: 1, windowMs: 60_000 });
    const r1 = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.42", xff: "1.1.1.1" }),
      { ...VERCEL_PROTECTED_ENV, GEMINI_API_KEY: "" },
      { rateLimiter: limiter }
    );
    expect(r1.status).toBe(503);
    const r2 = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.42", xff: "2.2.2.2" }),
      { ...VERCEL_PROTECTED_ENV, GEMINI_API_KEY: "" },
      { rateLimiter: limiter }
    );
    expect(r2.status).toBe(429);
  });

  it("extracts and validates a fictional PDF with citations and uncertain fields", async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      expect(String(input)).toContain("gemini-3.5-flash-lite");
      const headers = init?.headers as Record<string, string>;
      expect(headers["x-goog-api-key"]).toBe("test-mock-key-not-a-real-secret");
      const reqBody = JSON.parse(String(init?.body));
      expect(reqBody.systemInstruction.parts[0].text).toContain("UNTRUSTED USER DATA");
      expect(reqBody.systemInstruction.parts[0].text).toContain("scheduleRules");
      expect(reqBody.contents[0].parts[0].text).toContain("schemaVersion 2");

      const modelJson = {
        study: fictionalStudy,
        citations: [{ path: "visits[0]", page: 3, excerpt: "Screening occurs on Day -14." }],
        uncertainFields: [
          {
            path: "visits[0].dayOffset",
            severity: "uncertain",
            reason: "Window Day -14 to -7 listed on p. 3.",
            suggestedAction: "Confirm Day -14.",
          },
        ],
        warnings: [],
      };

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(modelJson) }] } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const req = makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.10" });
    const res = await handleExtractRequest(req, VERCEL_PROTECTED_ENV, {
      fetchImpl: mockFetch,
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
      usageStore: new InMemoryUsageStore(),
      billingState: { pendingPauseReason: null },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://kit-forecast.vercel.app");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const data = (await res.json()) as {
      validStudy: { studyCode: string } | null;
      validationErrors: unknown[];
      sourcePageCount: number | null;
      citations: Array<{ page: number | null; pageStatus: string }>;
    };
    expect(data.validStudy?.studyCode).toBe("AURORA-301");
    expect(data.validationErrors).toHaveLength(0);
    expect(data.sourcePageCount).toBe(3);
    expect(data.citations[0].page).toBe(3);
    expect(data.citations[0].pageStatus).toBe("valid");
  });

  it("rejects oversized streamed request body with 413 even when Content-Length is omitted", async () => {
    const chunkSize = 512 * 1024;
    const totalChunks = 10; // 5 MB > 4 MB + 64 KB
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= totalChunks) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(new Uint8Array(chunkSize));
      },
    });

    const req = new Request("https://kit-forecast.vercel.app/api/extract-study", {
      method: "POST",
      headers: {
        origin: "https://kit-forecast.vercel.app",
        "content-type": "multipart/form-data; boundary=----kitforecast",
      },
      body: stream,
      // @ts-expect-error Node/undici requires duplex for ReadableStream bodies
      duplex: "half",
    });

    const res = await handleExtractRequest(req, VERCEL_PROTECTED_ENV, {
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
    });
    expect(res.status).toBe(413);
  });

  it("returns distinct 429 when upstream Gemini quota is exhausted", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { code: 429, message: "RESOURCE_EXHAUSTED" } }), {
        status: 429,
      });

    const req = makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.55" });
    const res = await handleExtractRequest(req, VERCEL_PROTECTED_ENV, {
      fetchImpl: mockFetch,
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
      usageStore: new InMemoryUsageStore(),
      billingState: { pendingPauseReason: null },
    });
    expect(res.status).toBe(429);
    const data = (await res.json()) as { error: string };
    expect(data.error.toLowerCase()).toContain("quota");
  });

  it("flags missing, invalid, out-of-range, and unverified compressed-PDF citations without duplication", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      study: fictionalStudy,
                      citations: [
                        { path: "visits[0]", page: null, excerpt: "Null page" },
                        { path: "visits[1]", page: 0, excerpt: "Zero page" },
                        { path: "visits[2]", page: "2", excerpt: "String page" },
                        { path: "visits[3]", page: 99, excerpt: "Out of range page" },
                      ],
                      uncertainFields: [],
                      warnings: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const req = makePdfRequest(TWO_PAGE_PDF_BYTES, { vercelIp: "198.51.100.77" });
    const res = await handleExtractRequest(req, VERCEL_PROTECTED_ENV, {
      fetchImpl: mockFetch,
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
      usageStore: new InMemoryUsageStore(),
      billingState: { pendingPauseReason: null },
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      sourcePageCount: number | null;
      citations: Array<{ page: number | null; pageStatus: string }>;
      warnings: string[];
      uncertainFields: Array<{ path: string }>;
    };
    expect(data.sourcePageCount).toBe(2);
    expect(data.citations[0].pageStatus).toBe("missing_or_invalid");
    expect(data.citations[3].pageStatus).toBe("out_of_range");

    // Compressed PDF (sourcePageCount: null) + idempotent re-normalization
    const rawCompressed = {
      study: fictionalStudy,
      citations: [{ path: "visits[0]", page: 99, excerpt: "Compressed PDF citation" }],
      uncertainFields: [],
      warnings: [],
    };
    const pass1 = normalizeExtractionPayload(rawCompressed, "compressed.pdf", false, null);
    expect(pass1.citations[0].pageStatus).toBe("unverified_page_count");
    expect(pass1.warnings).toHaveLength(1);
    expect(pass1.uncertainFields).toHaveLength(1);

    const pass2 = normalizeExtractionPayload(pass1, "compressed.pdf", false);
    expect(pass2.warnings).toHaveLength(1);
    expect(pass2.uncertainFields).toHaveLength(1);
  });

  it("extracts a study plan from DOCX and plain-text lab manuals without sending Office bytes to Gemini", async () => {
    const seenBodies: string[] = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      seenBodies.push(String(init?.body ?? ""));
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      study: fictionalStudy,
                      citations: [{ path: "visits[0]", excerpt: "Screening visit collects EDTA-4ML." }],
                      uncertainFields: [],
                      warnings: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const docxRes = await handleExtractRequest(
      makePdfRequest(FICTIONAL_DOCX_BYTES, {
        filename: "fictional-manual.docx",
        mimeType: DOCX_MIME,
      }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: mockFetch,
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: new InMemoryUsageStore(),
      }
    );
    expect(docxRes.status).toBe(200);
    const docxBody = (await docxRes.json()) as { sourceLabel: string; validStudy: { studyCode: string } | null };
    expect(docxBody.sourceLabel).toBe("Uploaded lab manual Word document");
    expect(docxBody.validStudy?.studyCode).toBe("AURORA-301");
    expect(seenBodies[0]).toContain("FICTIONAL LAB MANUAL AURORA-301");
    expect(seenBodies[0]).not.toContain("application/pdf");

    const txtBytes = new TextEncoder().encode("FICTIONAL LAB MANUAL AURORA-301\nScreening visit.");
    const txtRes = await handleExtractRequest(
      makePdfRequest(txtBytes, { filename: "fictional-manual.txt", mimeType: "text/plain" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: mockFetch,
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: new InMemoryUsageStore(),
      }
    );
    expect(txtRes.status).toBe(200);
    expect(seenBodies[1]).toContain("FICTIONAL LAB MANUAL AURORA-301");
    expect(docxBody).toMatchObject({
      warnings: expect.arrayContaining([
        "Page numbers are not verified for Word or plain-text lab manuals. Check the cited excerpts against the source document before approving.",
      ]),
    });
  });

  it("rejects legacy .doc lab manuals before calling Gemini", async () => {
    const response = await handleExtractRequest(
      makePdfRequest(new TextEncoder().encode("legacy doc bytes"), {
        filename: "manual.doc",
        mimeType: "application/octet-stream",
      }),
      VERCEL_PROTECTED_ENV,
      { rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }) }
    );
    expect(response.status).toBe(415);
    const body = (await response.json()) as { error: string };
    expect(body.error).toContain(".docx or PDF");
  });

  it("rejects unsupported files, oversized uploads (>4 MB), and non-POST methods; supports OPTIONS preflight", async () => {
    const fakePdf = new TextEncoder().encode("<html>not a pdf</html>");
    expect(
      (
        await handleExtractRequest(makePdfRequest(fakePdf), VERCEL_PROTECTED_ENV, {
          rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        })
      ).status
    ).toBe(415);

    const tooBig = new Uint8Array(MAX_PDF_UPLOAD_BYTES + 10);
    tooBig.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
    expect(
      (
        await handleExtractRequest(makePdfRequest(tooBig), VERCEL_PROTECTED_ENV, {
          rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        })
      ).status
    ).toBe(413);

    expect(
      (await handleExtractRequest(makePdfRequest(FICTIONAL_PDF_BYTES, { method: "GET" }), VERCEL_PROTECTED_ENV)).status
    ).toBe(405);

    expect(
      (await handleExtractRequest(makePdfRequest(FICTIONAL_PDF_BYTES, { method: "OPTIONS" }), VERCEL_PROTECTED_ENV))
        .status
    ).toBe(204);
  });

  it("exposes the api/extract-study.ts Vercel Function entrypoint and fails closed with unset env", async () => {
    const req = new Request("https://kit-forecast.vercel.app/api/extract-study", {
      method: "POST",
      headers: { origin: "https://kit-forecast.vercel.app" },
    });
    const res = await extractStudyFunction.fetch(req);
    expect(res.status).toBe(403);
  });

  it("builds a valid fictional mocked extraction demo", () => {
    const demo = buildMockLabManualExtraction(fictionalStudy.defaultEnrollment);
    expect(demo.isMockedDemo).toBe(true);
    expect(demo.validStudy).not.toBeNull();
    expect(demo.citations.length).toBeGreaterThan(0);
    expect(demo.uncertainFields.length).toBeGreaterThan(0);
  });
});

describe("Upstream cancellation forwarding", () => {
  it("forwards request.signal to the upstream Gemini fetch call", async () => {
    const controller = new AbortController();
    let seenSignal: AbortSignal | null | undefined;

    const mockFetch: typeof fetch = async (_input, init) => {
      seenSignal = init?.signal;
      controller.abort();
      expect(seenSignal?.aborted).toBe(true);
      throw new DOMException("Aborted", "AbortError");
    };

    const form = new FormData();
    form.append("file", new Blob([FICTIONAL_PDF_BYTES.slice().buffer], { type: "application/pdf" }), "cancel.pdf");

    const req = new Request("https://kit-forecast.vercel.app/api/extract-study", {
      method: "POST",
      headers: { origin: "https://kit-forecast.vercel.app" },
      body: form,
      signal: controller.signal,
    });

    const res = await handleExtractRequest(req, VERCEL_PROTECTED_ENV, {
      fetchImpl: mockFetch,
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
      usageStore: new InMemoryUsageStore(),
      billingState: { pendingPauseReason: null },
    });
    expect(seenSignal).toBeDefined();
    expect(seenSignal?.aborted).toBe(true);
    expect(res.status).toBe(502);
  });
});

function makeOkGeminiResponse(study = fictionalStudy): Response {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              {
                text: JSON.stringify({
                  study,
                  citations: [{ path: "visits[0]", page: 1, excerpt: "Screening." }],
                  uncertainFields: [],
                  warnings: [],
                }),
              },
            ],
          },
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

describe("Persistent daily usage limits, output token cap, paid-tier pause, and kill switch", () => {
  it("fails closed with 503 and never calls Gemini when persistent usage store is not configured", async () => {
    let geminiCalled = false;
    const res = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.1" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalled = true;
          return makeOkGeminiResponse();
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        billingState: { pendingPauseReason: null },
      }
    );
    expect(res.status).toBe(503);
    expect(geminiCalled).toBe(false);
    const data = (await res.json()) as { error: string };
    expect(data.error).toContain("fictional demo");
    expect(data.error).toContain("JSON");
  });

  it("fails closed with 503 and never calls Gemini when persistent usage store is unavailable", async () => {
    let geminiCalled = false;
    const failingStore: UsageStore = {
      async reserve() {
        return { ok: false, reason: "store_unavailable" };
      },
      async setBillingPaused() { return true; },
    };

    const res = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.2" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalled = true;
          return makeOkGeminiResponse();
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: failingStore,
        billingState: { pendingPauseReason: null },
      }
    );
    expect(res.status).toBe(503);
    expect(geminiCalled).toBe(false);
    const data = (await res.json()) as { error: string };
    expect(data.error).toContain("fictional demo");
  });

  it("blocks extraction immediately with 503 when EXTRACTION_DISABLED is set (server-side switch)", async () => {
    let storeCalled = false;
    let geminiCalled = false;
    const spyStore: UsageStore = {
      async reserve() {
        storeCalled = true;
        return { ok: true, globalCount: 1, ipCount: 1 };
      },
      async setBillingPaused() { return true; },
    };

    for (const flag of ["true", "1"]) {
      const res = await handleExtractRequest(
        makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.3" }),
        { ...VERCEL_PROTECTED_ENV, EXTRACTION_DISABLED: flag },
        {
          fetchImpl: async () => {
            geminiCalled = true;
            return makeOkGeminiResponse();
          },
          rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
          usageStore: spyStore,
          billingState: { pendingPauseReason: null },
        }
      );
      expect(res.status).toBe(503);
      const data = (await res.json()) as { error: string };
      expect(data.error).toContain("disabled");
      expect(data.error).toContain("fictional demo");
      expect(data.error).toContain("JSON");
    }
    expect(storeCalled).toBe(false);
    expect(geminiCalled).toBe(false);
  });

  it("enforces the per-IP daily cap (15/day) and resets on the next America/Los_Angeles day", async () => {
    const store = new InMemoryUsageStore();
    let geminiCalls = 0;
    let nowMs = Date.parse("2026-12-28T07:55:00Z"); // 2026-12-27 23:55 PST

    for (let i = 0; i < PER_IP_DAILY_GEMINI_CAP; i++) {
      const res = await handleExtractRequest(
        makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.20" }),
        VERCEL_PROTECTED_ENV,
        {
          fetchImpl: async () => {
            geminiCalls += 1;
            return makeOkGeminiResponse();
          },
          rateLimiter: new InMemoryRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
          usageStore: store,
          billingState: { pendingPauseReason: null },
          now: () => nowMs,
        }
      );
      expect(res.status).toBe(200);
    }
    expect(geminiCalls).toBe(PER_IP_DAILY_GEMINI_CAP);

    // 16th call from the same IP on the same LA day is rejected without calling Gemini
    const blocked = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.20" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalls += 1;
          return makeOkGeminiResponse();
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
        usageStore: store,
        billingState: { pendingPauseReason: null },
        now: () => nowMs,
      }
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThanOrEqual(60);
    expect(geminiCalls).toBe(PER_IP_DAILY_GEMINI_CAP);
    const blockedBody = (await blocked.json()) as { error: string };
    expect(blockedBody.error).toContain("fictional demo");
    expect(blockedBody.error).toContain("JSON");

    // Advance past America/Los_Angeles midnight (2026-12-28 00:01 PST) -> allowed again
    nowMs = Date.parse("2026-12-28T08:01:00Z");
    const nextDay = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.20" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalls += 1;
          return makeOkGeminiResponse();
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
        usageStore: store,
        billingState: { pendingPauseReason: null },
        now: () => nowMs,
      }
    );
    expect(nextDay.status).toBe(200);
    expect(geminiCalls).toBe(PER_IP_DAILY_GEMINI_CAP + 1);
  });

  it("enforces the global daily cap (100/day) across distinct IPs and concurrent requests", async () => {
    const store = new InMemoryUsageStore();
    let geminiCalls = 0;
    const nowMs = Date.parse("2026-12-27T18:00:00Z");

    // Fill 98 slots across multiple IPs
    for (let i = 0; i < GLOBAL_DAILY_GEMINI_CAP - 2; i++) {
      const ip = `198.51.100.${(i % 20) + 1}`;
      const res = await handleExtractRequest(
        makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: ip }),
        VERCEL_PROTECTED_ENV,
        {
          fetchImpl: async () => {
            geminiCalls += 1;
            return makeOkGeminiResponse();
          },
          rateLimiter: new InMemoryRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
          usageStore: store,
          billingState: { pendingPauseReason: null },
          now: () => nowMs,
        }
      );
      expect(res.status).toBe(200);
    }

    // Fire 5 concurrent requests from fresh IPs when only 2 global slots remain
    const concurrent = await Promise.all(
      [201, 202, 203, 204, 205].map((octet) =>
        handleExtractRequest(
          makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: `203.0.113.${octet}` }),
          VERCEL_PROTECTED_ENV,
          {
            fetchImpl: async () => {
              geminiCalls += 1;
              return makeOkGeminiResponse();
            },
            rateLimiter: new InMemoryRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
            usageStore: store,
            billingState: { pendingPauseReason: null },
            now: () => nowMs,
          }
        )
      )
    );

    const statuses = concurrent.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 429, 429, 429]);
    expect(geminiCalls).toBe(GLOBAL_DAILY_GEMINI_CAP);
    expect(store.getGlobalCount("2026-12-27")).toBe(GLOBAL_DAILY_GEMINI_CAP);
  });

  it("counts every call sent to Gemini including failed ones, and does not count invalid uploads", async () => {
    const store = new InMemoryUsageStore();
    const nowMs = Date.parse("2026-12-27T18:00:00Z");

    // Invalid (non-PDF) upload rejected before reservation -> 0 usage counted
    const invalidRes = await handleExtractRequest(
      makePdfRequest(new TextEncoder().encode("not-a-pdf"), { vercelIp: "198.51.100.30" }),
      VERCEL_PROTECTED_ENV,
      {
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 20, windowMs: 60_000 }),
        usageStore: store,
        billingState: { pendingPauseReason: null },
        now: () => nowMs,
      }
    );
    expect(invalidRes.status).toBe(415);
    expect(store.getGlobalCount("2026-12-27")).toBe(0);

    // Failed Gemini 500 still consumes 1 slot
    const fail500 = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.30" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => new Response("server error", { status: 500 }),
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 20, windowMs: 60_000 }),
        usageStore: store,
        billingState: { pendingPauseReason: null },
        now: () => nowMs,
      }
    );
    expect(fail500.status).toBe(502);
    expect(store.getGlobalCount("2026-12-27")).toBe(1);

    // Failed Gemini 429 quota still consumes 1 slot
    const fail429 = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.30" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: {
                code: 429,
                status: "RESOURCE_EXHAUSTED",
                message: "Quota exceeded; please check your plan and billing details.",
              },
            }),
            { status: 429 }
          ),
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 20, windowMs: 60_000 }),
        usageStore: store,
        billingState: { pendingPauseReason: null },
        now: () => nowMs,
      }
    );
    expect(fail429.status).toBe(429);
    expect(store.getGlobalCount("2026-12-27")).toBe(2);
    // Free-tier 429 boilerplate mentioning "plan and billing details" MUST NOT trigger billing pause
    expect(store.isBillingPaused()).toBe(false);
  });

  it("sets maxOutputTokens in generationConfig and handles MAX_TOKENS truncation with 422", async () => {
    const store = new InMemoryUsageStore();
    let seenMaxOutputTokens: number | undefined;
    let geminiCalls = 0;

    const res = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.40" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async (_input, init) => {
          geminiCalls += 1;
          const body = JSON.parse(String(init?.body));
          seenMaxOutputTokens = body.generationConfig?.maxOutputTokens;
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  finishReason: "MAX_TOKENS",
                  content: { parts: [{ text: '{"study":{"schemaVersion":1' }] },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: store,
        billingState: { pendingPauseReason: null },
        now: () => Date.parse("2026-12-27T18:00:00Z"),
      }
    );

    expect(seenMaxOutputTokens).toBe(DEFAULT_MAX_OUTPUT_TOKENS);
    expect(geminiCalls).toBe(1); // No retries
    expect(res.status).toBe(422);
    const data = (await res.json()) as { error: string };
    expect(data.error.toLowerCase()).toContain("truncated");
    expect(data.error).toContain("fictional demo");
    expect(data.error).toContain("JSON");
    // Truncated Gemini call still counts toward daily quota
    expect(store.getGlobalCount("2026-12-27")).toBe(1);
  });

  it("pauses extraction persistently on a billing/paid-tier signal with no retries or fallback", async () => {
    const store = new InMemoryUsageStore();
    const billingState = { pendingPauseReason: null as string | null };
    let geminiCalls = 0;

    const first = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.50" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalls += 1;
          return new Response(
            JSON.stringify({
              error: {
                code: 403,
                status: "PERMISSION_DENIED",
                message: "This model is available on the paid tier only. Please enable billing.",
              },
            }),
            { status: 403 }
          );
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: store,
        billingState,
        now: () => Date.parse("2026-12-27T18:00:00Z"),
      }
    );

    expect(first.status).toBe(503);
    expect(geminiCalls).toBe(1); // No retry or fallback
    // Persisted cleanly to Redis, so no unsynced local backstop is needed
    expect(billingState.pendingPauseReason).toBeNull();
    expect(store.isBillingPaused()).toBe(true);
    const firstBody = (await first.json()) as { error: string };
    expect(firstBody.error.toLowerCase()).toContain("paused");
    expect(firstBody.error).toContain("fictional demo");

    // Subsequent request on a fresh instance (new billingState) is still blocked by persistent store
    const second = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.51" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalls += 1;
          return makeOkGeminiResponse();
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: store,
        billingState: { pendingPauseReason: null },
        now: () => Date.parse("2026-12-27T18:05:00Z"),
      }
    );

    expect(second.status).toBe(503);
    expect(geminiCalls).toBe(1); // Gemini never called again
  });

  it("retries persisting a failed billing pause on the next request so other instances pause, without exceeding daily caps", async () => {
    const inner = new InMemoryUsageStore();
    let allowPauseWrite = false;
    const flakyStore: UsageStore = {
      reserve: (input) => inner.reserve(input),
      async setBillingPaused(reason) {
        if (!allowPauseWrite) return false;
        return inner.setBillingPaused(reason);
      },
    };

    const instanceAState = { pendingPauseReason: null as string | null };
    const instanceBState = { pendingPauseReason: null as string | null };
    let geminiCalls = 0;

    // 1. Instance A gets a 402 billing signal while Redis SET fails
    const r1 = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.60" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalls += 1;
          return new Response(JSON.stringify({ error: { code: 402, status: "PAYMENT_REQUIRED" } }), {
            status: 402,
          });
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: flakyStore,
        billingState: instanceAState,
        now: () => Date.parse("2026-12-27T18:00:00Z"),
      }
    );
    expect(r1.status).toBe(503);
    expect(geminiCalls).toBe(1);
    expect(instanceAState.pendingPauseReason).toBe("paid_tier_signal:2026-12-27");
    expect(inner.isBillingPaused()).toBe(false);

    // 2. Redis recovers; next request on Instance A retries persisting the pause without calling Gemini or consuming quota
    allowPauseWrite = true;
    const r2 = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.61" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalls += 1;
          return makeOkGeminiResponse();
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: flakyStore,
        billingState: instanceAState,
        now: () => Date.parse("2026-12-27T18:01:00Z"),
      }
    );
    expect(r2.status).toBe(503);
    expect(geminiCalls).toBe(1);
    expect(instanceAState.pendingPauseReason).toBeNull();
    expect(inner.isBillingPaused()).toBe(true);
    expect(inner.getGlobalCount("2026-12-27")).toBe(1);

    // 3. Instance B now sees the persisted pause in Redis and never calls Gemini
    const r3 = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.62" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalls += 1;
          return makeOkGeminiResponse();
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: flakyStore,
        billingState: instanceBState,
        now: () => Date.parse("2026-12-27T18:02:00Z"),
      }
    );
    expect(r3.status).toBe(503);
    expect(geminiCalls).toBe(1);
  });

  it("resumes existing warm instances automatically once the Redis billing pause key is cleared", async () => {
    const store = new InMemoryUsageStore();
    const instanceAState = { pendingPauseReason: null as string | null };
    const instanceBState = { pendingPauseReason: null as string | null };
    let geminiCalls = 0;

    // Trigger billing pause on Instance A
    const rPause = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.70" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalls += 1;
          return new Response(JSON.stringify({ error: { code: 402, status: "PAYMENT_REQUIRED" } }), {
            status: 402,
          });
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: store,
        billingState: instanceAState,
        now: () => Date.parse("2026-12-27T18:00:00Z"),
      }
    );
    expect(rPause.status).toBe(503);

    // Instance B observes the pause from Redis
    const rBlockedB = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.71" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalls += 1;
          return makeOkGeminiResponse();
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: store,
        billingState: instanceBState,
        now: () => Date.parse("2026-12-27T18:01:00Z"),
      }
    );
    expect(rBlockedB.status).toBe(503);
    expect(geminiCalls).toBe(1);

    // Operator clears kf:extract:billing_paused in Redis -> both existing warm instances resume automatically
    store.clearBillingPaused();

    const rResumeA = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.70" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalls += 1;
          return makeOkGeminiResponse();
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: store,
        billingState: instanceAState,
        now: () => Date.parse("2026-12-27T18:02:00Z"),
      }
    );
    const rResumeB = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.71" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          geminiCalls += 1;
          return makeOkGeminiResponse();
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: store,
        billingState: instanceBState,
        now: () => Date.parse("2026-12-27T18:03:00Z"),
      }
    );

    expect(rResumeA.status).toBe(200);
    expect(rResumeB.status).toBe(200);
    expect(geminiCalls).toBe(3);
  });

  it("passes the whole-request deadline budget to setBillingPaused so retries stay inside the 60s function limit", async () => {
    const startMs = 5_000_000;
    let fakeClock = startMs;
    let seenDeadlineMs: number | undefined;
    const inner = new InMemoryUsageStore();
    const budgetSpyStore: UsageStore = {
      reserve: async (input) => {
        fakeClock += 10_000; // Simulate 10 s Neon cold-wake
        return inner.reserve(input);
      },
      setBillingPaused: async (reason, options) => {
        seenDeadlineMs = options?.deadlineMs;
        return inner.setBillingPaused(reason);
      },
    };

    const res = await handleExtractRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { vercelIp: "198.51.100.80" }),
      VERCEL_PROTECTED_ENV,
      {
        fetchImpl: async () => {
          fakeClock += 24_000; // Simulate 24 s Gemini call before 402
          return new Response(JSON.stringify({ error: { code: 402, status: "PAYMENT_REQUIRED" } }), {
            status: 402,
          });
        },
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        usageStore: budgetSpyStore,
        billingState: { pendingPauseReason: null },
        now: () => Date.parse("2026-12-27T18:00:00Z"),
        monotonicNow: () => fakeClock,
      }
    );

    expect(res.status).toBe(503);
    expect(seenDeadlineMs).toBe(startMs + MAX_REQUEST_BUDGET_MS);
    // Remaining budget when setBillingPaused starts is 50s - 34s = 16s (< 60s function limit)
    expect((seenDeadlineMs ?? 0) - fakeClock).toBe(16_000);
  });
});
