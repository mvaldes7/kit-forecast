import { describe, expect, it } from "vitest";
import extractStudyFunction from "../../api/extract-study";
import { MAX_PDF_UPLOAD_BYTES, normalizeExtractionPayload } from "../../src/study/extraction";
import { buildMockLabManualExtraction } from "../../src/study/fictionalExtractionDemo";
import fictionalStudy from "../../src/study/fictionalStudy.json";
import { getTrustedClientIp, handleExtractRequest, type ServerEnv } from "../extractHandler";
import { EXTRACTION_SYSTEM_PROMPT } from "../gemini";
import { InMemoryRateLimiter } from "../rateLimit";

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

  it("rejects non-PDF files, oversized PDFs (>4 MB), and non-POST methods; supports OPTIONS preflight", async () => {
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
    });
    expect(seenSignal).toBeDefined();
    expect(seenSignal?.aborted).toBe(true);
    expect(res.status).toBe(502);
  });
});
