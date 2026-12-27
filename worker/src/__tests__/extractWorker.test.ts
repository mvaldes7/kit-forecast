import { describe, expect, it } from "vitest";
import fictionalStudy from "../../../src/study/fictionalStudy.json";
import { buildMockLabManualExtraction } from "../../../src/study/fictionalExtractionDemo";
import { MAX_PDF_UPLOAD_BYTES } from "../../../src/study/extraction";
import { handleRequest, type WorkerEnv } from "../index";
import { InMemoryRateLimiter } from "../rateLimit";

function makePdfRequest(
  bytes: Uint8Array,
  options: {
    filename?: string;
    mimeType?: string;
    origin?: string;
    ip?: string;
    path?: string;
  } = {}
): Request {
  const form = new FormData();
  const blob = new Blob([bytes.slice().buffer], { type: options.mimeType ?? "application/pdf" });
  form.append("file", blob, options.filename ?? "fictional-manual.pdf");

  const headers: Record<string, string> = {};
  if (options.origin) headers["origin"] = options.origin;
  if (options.ip) headers["cf-connecting-ip"] = options.ip;

  return new Request(`https://extractor.example.test${options.path ?? "/api/extract-study"}`, {
    method: "POST",
    headers,
    body: form,
  });
}

const VALID_ENV: WorkerEnv = {
  GEMINI_API_KEY: "test-mock-key-not-a-real-secret",
  GEMINI_MODEL: "gemini-2.5-flash",
  ALLOWED_ORIGINS: "http://localhost:5173",
};

const FICTIONAL_PDF_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% Fictional synthetic lab manual test bytes\n%%EOF"
);

describe("Cloudflare Worker /api/extract-study (mocked Gemini)", () => {
  it("extracts and validates a fictional PDF with citations and uncertain fields", async () => {
    const mockFetch: typeof fetch = async (_input, init) => {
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
      citations: Array<{ page: number }>;
      uncertainFields: Array<{ severity: string }>;
    };
    expect(data.validStudy?.studyCode).toBe("AURORA-301");
    expect(data.validationErrors).toHaveLength(0);
    expect(data.citations[0].page).toBe(3);
    expect(data.uncertainFields[0].severity).toBe("uncertain");
  });

  it("surfaces shared parseStudy validation errors when mocked model output has invalid references", async () => {
    const brokenStudy = structuredClone(fictionalStudy);
    brokenStudy.visits[0].collections[0].tubeCode = "UNKNOWN-TUBE";

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ study: brokenStudy, citations: [], uncertainFields: [] }) }],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const req = makePdfRequest(FICTIONAL_PDF_BYTES, { origin: "http://localhost:5173" });
    const res = await handleRequest(req, VALID_ENV, {
      fetchImpl: mockFetch,
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      validStudy: unknown;
      validationErrors: Array<{ path: string }>;
    };
    expect(data.validStudy).toBeNull();
    expect(data.validationErrors.some((e) => e.path === "visits[0].collections[0].tubeCode")).toBe(true);
  });

  it("rejects non-PDF files even when renamed to .pdf (magic bytes check)", async () => {
    const fakePdf = new TextEncoder().encode("Not a real PDF file, just plain text");
    const req = makePdfRequest(fakePdf, {
      filename: "spoofed.pdf",
      mimeType: "application/pdf",
      origin: "http://localhost:5173",
    });

    const res = await handleRequest(req, VALID_ENV, {
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
    });
    expect(res.status).toBe(415);
  });

  it("rejects oversized uploads over the 10 MB cap with 413", async () => {
    const req = new Request("https://extractor.example.test/api/extract-study", {
      method: "POST",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "multipart/form-data; boundary=---test",
        "content-length": String(MAX_PDF_UPLOAD_BYTES + 100_000),
      },
      body: "stub",
    });

    const res = await handleRequest(req, VALID_ENV, {
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
    });
    expect(res.status).toBe(413);
  });

  it("rejects disallowed CORS origins with 403", async () => {
    const req = makePdfRequest(FICTIONAL_PDF_BYTES, { origin: "https://evil.example" });
    const res = await handleRequest(req, VALID_ENV, {
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
    });
    expect(res.status).toBe(403);
  });

  it("enforces per-IP rate limiting with 429 and Retry-After", async () => {
    const limiter = new InMemoryRateLimiter({ maxRequests: 2, windowMs: 60_000 });
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: JSON.stringify({ study: fictionalStudy, citations: [], uncertainFields: [] }) }] } },
          ],
        }),
        { status: 200 }
      );

    for (let i = 0; i < 2; i++) {
      const okRes = await handleRequest(
        makePdfRequest(FICTIONAL_PDF_BYTES, { origin: "http://localhost:5173", ip: "198.51.100.5" }),
        VALID_ENV,
        { fetchImpl: mockFetch, rateLimiter: limiter, now: () => 1_000_000 }
      );
      expect(okRes.status).toBe(200);
    }

    const blocked = await handleRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { origin: "http://localhost:5173", ip: "198.51.100.5" }),
      VALID_ENV,
      { fetchImpl: mockFetch, rateLimiter: limiter, now: () => 1_001_000 }
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("returns generic 502 error without leaking upstream secrets or document content on upstream failure", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response("Internal upstream error with sensitive trace", { status: 500 });

    const req = makePdfRequest(FICTIONAL_PDF_BYTES, { origin: "http://localhost:5173" });
    const res = await handleRequest(req, VALID_ENV, {
      fetchImpl: mockFetch,
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
    });
    expect(res.status).toBe(502);
    const bodyText = await res.text();
    expect(bodyText).not.toContain("test-mock-key");
    expect(bodyText).not.toContain("sensitive trace");
  });

  it("validates the bundled fictional HELIOS-204 demo extraction fixture", () => {
    const demo = buildMockLabManualExtraction(fictionalStudy.defaultEnrollment);
    expect(demo.validStudy?.studyCode).toBe("HELIOS-204");
    expect(demo.validationErrors).toHaveLength(0);
    expect(demo.citations.length).toBeGreaterThanOrEqual(3);
    expect(demo.uncertainFields.length).toBeGreaterThanOrEqual(2);
  });
});
