import { describe, expect, it } from "vitest";
import fictionalStudy from "../../../src/study/fictionalStudy.json";
import { buildMockLabManualExtraction } from "../../../src/study/fictionalExtractionDemo";
import { MAX_PDF_UPLOAD_BYTES, normalizeExtractionPayload } from "../../../src/study/extraction";
import { EXTRACTION_SYSTEM_PROMPT } from "../gemini";
import { handleRequest, type WorkerEnv } from "../index";
import { InMemoryRateLimiter } from "../rateLimit";

const TEST_TOKEN = "test-extract-token-12345";

function makePdfRequest(
  bytes: Uint8Array,
  options: {
    filename?: string;
    mimeType?: string;
    origin?: string | null;
    ip?: string;
    path?: string;
    token?: string | null;
    cfAccessJwt?: string;
    xff?: string;
  } = {}
): Request {
  const form = new FormData();
  const blob = new Blob([bytes.slice().buffer], { type: options.mimeType ?? "application/pdf" });
  form.append("file", blob, options.filename ?? "fictional-manual.pdf");

  const headers: Record<string, string> = {};
  if (options.origin !== null) {
    headers["origin"] = options.origin ?? "http://localhost:5173";
  }
  if (options.ip) headers["cf-connecting-ip"] = options.ip;
  if (options.xff) headers["x-forwarded-for"] = options.xff;
  if (options.token !== null) {
    headers["x-extract-token"] = options.token ?? TEST_TOKEN;
  }
  if (options.cfAccessJwt) {
    headers["cf-access-jwt-assertion"] = options.cfAccessJwt;
  }

  return new Request(`https://extractor.example.test${options.path ?? "/api/extract-study"}`, {
    method: "POST",
    headers,
    body: form,
  });
}

const VALID_ENV: WorkerEnv = {
  GEMINI_API_KEY: "test-mock-key-not-a-real-secret",
  GEMINI_MODEL: "gemini-3.5-flash-lite",
  ALLOWED_ORIGINS: "http://localhost:5173",
  AUTH_MODE: "access_or_token",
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

describe("Cloudflare Worker /api/extract-study (mocked Gemini)", () => {
  it("extracts and validates a fictional PDF with citations and uncertain fields", async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      expect(String(input)).toContain("gemini-3.5-flash-lite");
      const headers = init?.headers as Record<string, string>;
      expect(headers["x-goog-api-key"]).toBe("test-mock-key-not-a-real-secret");
      const reqBody = JSON.parse(String(init?.body));
      expect(reqBody.systemInstruction.parts[0].text).toContain("UNTRUSTED USER DATA");

      const modelJson = {
        study: fictionalStudy,
        citations: [
          { path: "visits[0]", page: 3, excerpt: "Screening occurs on Day -14." },
        ],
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

    const req = makePdfRequest(FICTIONAL_PDF_BYTES, {
      origin: "http://localhost:5173",
      ip: "203.0.113.10",
    });
    const res = await handleRequest(req, VALID_ENV, {
      fetchImpl: mockFetch,
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:5173");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const data = (await res.json()) as {
      validStudy: { studyCode: string } | null;
      validationErrors: unknown[];
      sourcePageCount: number | null;
      citations: Array<{ page: number | null; pageStatus: string }>;
      uncertainFields: Array<{ severity: string }>;
    };
    expect(data.validStudy?.studyCode).toBe("AURORA-301");
    expect(data.validationErrors).toHaveLength(0);
    expect(data.sourcePageCount).toBe(3);
    expect(data.citations[0].page).toBe(3);
    expect(data.citations[0].pageStatus).toBe("valid");
    expect(data.uncertainFields[0].severity).toBe("uncertain");
  });

  it("rejects missing Origin or empty ALLOWED_ORIGINS fail-closed with 403", async () => {
    const reqNoOrigin = makePdfRequest(FICTIONAL_PDF_BYTES, { origin: null });
    const res1 = await handleRequest(reqNoOrigin, VALID_ENV);
    expect(res1.status).toBe(403);

    const reqValidOrigin = makePdfRequest(FICTIONAL_PDF_BYTES, { origin: "http://localhost:5173" });
    const res2 = await handleRequest(reqValidOrigin, { ...VALID_ENV, ALLOWED_ORIGINS: "" });
    expect(res2.status).toBe(403);
  });

  it("enforces fail-closed auth (401 on missing/wrong token, 200 on CF Access JWT)", async () => {
    const reqNoToken = makePdfRequest(FICTIONAL_PDF_BYTES, { token: null });
    const res401 = await handleRequest(reqNoToken, VALID_ENV);
    expect(res401.status).toBe(401);

    const reqBadToken = makePdfRequest(FICTIONAL_PDF_BYTES, { token: "wrong-token" });
    const resBad = await handleRequest(reqBadToken, VALID_ENV);
    expect(resBad.status).toBe(401);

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

    const reqAccess = makePdfRequest(FICTIONAL_PDF_BYTES, {
      token: null,
      cfAccessJwt: "eyJhbGciOiJSUzI1NiJ9.mock.sig",
    });
    const resAccess = await handleRequest(
      reqAccess,
      { ...VALID_ENV, REQUIRE_CF_ACCESS: "true" },
      {
        fetchImpl: mockFetch,
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
      }
    );
    expect(resAccess.status).toBe(200);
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

    const req = new Request("https://extractor.example.test/api/extract-study", {
      method: "POST",
      headers: {
        origin: "http://localhost:5173",
        "x-extract-token": TEST_TOKEN,
        "content-type": "multipart/form-data; boundary=----kitforecast",
      },
      body: stream,
      // @ts-expect-error Node/undici requires duplex for ReadableStream bodies
      duplex: "half",
    });

    const res = await handleRequest(req, VALID_ENV, {
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
    });
    expect(res.status).toBe(413);
  });

  it("returns distinct 429 when upstream Gemini quota is exhausted", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { code: 429, message: "RESOURCE_EXHAUSTED" } }), {
        status: 429,
      });

    const req = makePdfRequest(FICTIONAL_PDF_BYTES, { ip: "203.0.113.55" });
    const res = await handleRequest(req, VALID_ENV, {
      fetchImpl: mockFetch,
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
    });
    expect(res.status).toBe(429);
    const data = (await res.json()) as { error: string };
    expect(data.error.toLowerCase()).toContain("quota");
  });

  it("flags missing citations, invalid citation pages (null/0/'2'), and out-of-range page numbers", async () => {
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

    const req = makePdfRequest(TWO_PAGE_PDF_BYTES, { ip: "203.0.113.77" });
    const res = await handleRequest(req, VALID_ENV, {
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
    expect(data.citations[0].page).toBeNull();
    expect(data.citations[0].pageStatus).toBe("missing_or_invalid");
    expect(data.citations[1].page).toBeNull();
    expect(data.citations[1].pageStatus).toBe("missing_or_invalid");
    expect(data.citations[2].page).toBeNull();
    expect(data.citations[2].pageStatus).toBe("missing_or_invalid");
    expect(data.citations[3].page).toBe(99);
    expect(data.citations[3].pageStatus).toBe("out_of_range");
    expect(data.warnings.length).toBeGreaterThanOrEqual(2);
    expect(data.uncertainFields.some((f) => f.path === "citations.page")).toBe(true);

    // Also verify empty citations[] is flagged
    const emptyNorm = normalizeExtractionPayload(
      { study: fictionalStudy, citations: [], uncertainFields: [], warnings: [] },
      "empty.pdf",
      false,
      2
    );
    expect(emptyNorm.citations).toHaveLength(0);
    expect(emptyNorm.uncertainFields.some((f) => f.path === "citations")).toBe(true);
  });

  it("ignores spoofed X-Forwarded-For and respects Cloudflare RATE_LIMITER binding", async () => {
    const limiter = new InMemoryRateLimiter({ maxRequests: 1, windowMs: 60_000 });
    const req1 = makePdfRequest(FICTIONAL_PDF_BYTES, {
      ip: "203.0.113.88",
      xff: "198.51.100.1",
    });
    const req2 = makePdfRequest(FICTIONAL_PDF_BYTES, {
      ip: "203.0.113.88",
      xff: "198.51.100.2",
    });
    const r1 = await handleRequest(req1, { ...VALID_ENV, GEMINI_API_KEY: "" }, { rateLimiter: limiter });
    expect(r1.status).toBe(503);
    const r2 = await handleRequest(req2, { ...VALID_ENV, GEMINI_API_KEY: "" }, { rateLimiter: limiter });
    expect(r2.status).toBe(429);

    // Cloudflare Rate Limiting binding denies request cleanly
    const r3 = await handleRequest(req1, {
      ...VALID_ENV,
      RATE_LIMITER: { limit: async () => ({ success: false }) },
    });
    expect(r3.status).toBe(429);
  });

  it("rejects non-PDF files, oversized PDFs (>4 MB), and unknown routes", async () => {
    const fakePdf = new TextEncoder().encode("<html>not a pdf</html>");
    const r415 = await handleRequest(makePdfRequest(fakePdf), VALID_ENV, {
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
    });
    expect(r415.status).toBe(415);

    const tooBig = new Uint8Array(MAX_PDF_UPLOAD_BYTES + 10);
    tooBig.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const r413 = await handleRequest(makePdfRequest(tooBig), VALID_ENV, {
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
    });
    expect(r413.status).toBe(413);

    const r404 = await handleRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { path: "/api/other" }),
      VALID_ENV
    );
    expect(r404.status).toBe(404);
  });

  it("builds a valid fictional mocked extraction demo", () => {
    const demo = buildMockLabManualExtraction(fictionalStudy.defaultEnrollment);
    expect(demo.isMockedDemo).toBe(true);
    expect(demo.validStudy).not.toBeNull();
    expect(demo.citations.length).toBeGreaterThan(0);
    expect(demo.uncertainFields.length).toBeGreaterThan(0);
  });
});
