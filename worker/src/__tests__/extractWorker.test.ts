import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import fictionalStudy from "../../../src/study/fictionalStudy.json";
import { buildMockLabManualExtraction } from "../../../src/study/fictionalExtractionDemo";
import { MAX_PDF_UPLOAD_BYTES, normalizeExtractionPayload } from "../../../src/study/extraction";
import { clearJwksCacheForTests, normalizeTeamDomain } from "../cfAccess";
import { EXTRACTION_SYSTEM_PROMPT } from "../gemini";
import { handleRequest, type WorkerEnv } from "../index";
import { InMemoryRateLimiter } from "../rateLimit";

const TEST_TOKEN = "test-extract-token-12345";
const TEAM_DOMAIN = "kitforecast-test.cloudflareaccess.com";
const TEST_AUD = "a1b2c3d4e5f6-test-aud-tag";
const TEST_KID = "test-key-1";

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function encodeJsonBase64Url(obj: unknown): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

let validKeyPair: CryptoKeyPair;
let attackerKeyPair: CryptoKeyPair;
let validPublicJwk: JsonWebKey;

beforeAll(async () => {
  validKeyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"]
  );
  attackerKeyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"]
  );
  validPublicJwk = await crypto.subtle.exportKey("jwk", validKeyPair.publicKey);
});

beforeEach(() => {
  clearJwksCacheForTests();
});

async function signJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKey: CryptoKey
): Promise<string> {
  const headerB64 = encodeJsonBase64Url(header);
  const payloadB64 = encodeJsonBase64Url(payload);
  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sigBuf = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, signingInput);
  return `${headerB64}.${payloadB64}.${toBase64Url(new Uint8Array(sigBuf))}`;
}

function makeJwksAndGeminiFetch(geminiResponder?: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    if (url === `https://${TEAM_DOMAIN}/cdn-cgi/access/certs`) {
      return new Response(
        JSON.stringify({
          keys: [{ ...validPublicJwk, kid: TEST_KID, alg: "RS256", use: "sig" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (geminiResponder) {
      return geminiResponder(input, init);
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    study: fictionalStudy,
                    citations: [{ path: "visits[0]", page: 1, excerpt: "Screening on Day -14." }],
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
}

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
    cfAuthCookie?: string;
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
  if (options.token !== null && options.token !== undefined) {
    headers["x-extract-token"] = options.token;
  }
  if (options.cfAccessJwt) {
    headers["cf-access-jwt-assertion"] = options.cfAccessJwt;
  }
  if (options.cfAuthCookie) {
    headers["cookie"] = `CF_Authorization=${options.cfAuthCookie}`;
  }

  return new Request(`https://extractor.example.test${options.path ?? "/api/extract-study"}`, {
    method: "POST",
    headers,
    body: form,
  });
}

const TOKEN_ENV: WorkerEnv = {
  GEMINI_API_KEY: "test-mock-key-not-a-real-secret",
  GEMINI_MODEL: "gemini-3.5-flash-lite",
  ALLOWED_ORIGINS: "http://localhost:5173",
  EXTRACT_AUTH_TOKEN: TEST_TOKEN,
};

const ACCESS_ENV: WorkerEnv = {
  GEMINI_API_KEY: "test-mock-key-not-a-real-secret",
  GEMINI_MODEL: "gemini-3.5-flash-lite",
  ALLOWED_ORIGINS: "http://localhost:5173",
  CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
  CF_ACCESS_AUD: TEST_AUD,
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

describe("Cloudflare Access JWT cryptographic verification", () => {
  const fixedNowMs = 1_800_000_000_000;
  const fixedNowSec = Math.floor(fixedNowMs / 1000);

  it("accepts a cryptographically valid RS256 Cloudflare Access JWT (header and cookie)", async () => {
    const validJwt = await signJwt(
      { alg: "RS256", kid: TEST_KID, typ: "JWT" },
      {
        iss: `https://${TEAM_DOMAIN}`,
        aud: [TEST_AUD],
        sub: "user-123",
        iat: fixedNowSec - 60,
        nbf: fixedNowSec - 60,
        exp: fixedNowSec + 600,
      },
      validKeyPair.privateKey
    );

    const resHeader = await handleRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { cfAccessJwt: validJwt }),
      ACCESS_ENV,
      {
        fetchImpl: makeJwksAndGeminiFetch(),
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        now: () => fixedNowMs,
      }
    );
    expect(resHeader.status).toBe(200);

    const resCookie = await handleRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { cfAuthCookie: validJwt }),
      ACCESS_ENV,
      {
        fetchImpl: makeJwksAndGeminiFetch(),
        rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        now: () => fixedNowMs,
      }
    );
    expect(resCookie.status).toBe(200);
  });

  it("rejects forged, tampered, and disallowed-algorithm Access JWTs with 401", async () => {
    const forgedJwt = await signJwt(
      { alg: "RS256", kid: TEST_KID, typ: "JWT" },
      {
        iss: `https://${TEAM_DOMAIN}`,
        aud: [TEST_AUD],
        exp: fixedNowSec + 600,
      },
      attackerKeyPair.privateKey
    );

    const rForged = await handleRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { cfAccessJwt: forgedJwt }),
      ACCESS_ENV,
      { fetchImpl: makeJwksAndGeminiFetch(), now: () => fixedNowMs }
    );
    expect(rForged.status).toBe(401);

    // Non-empty bogus string (previously accepted before cryptographic check)
    const rBogus = await handleRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { cfAccessJwt: "eyJhbGciOiJSUzI1NiJ9.mock.sig" }),
      ACCESS_ENV,
      { fetchImpl: makeJwksAndGeminiFetch(), now: () => fixedNowMs }
    );
    expect(rBogus.status).toBe(401);

    // alg: none attack
    const algNone = `${encodeJsonBase64Url({ alg: "none", kid: TEST_KID })}.${encodeJsonBase64Url({
      iss: `https://${TEAM_DOMAIN}`,
      aud: [TEST_AUD],
      exp: fixedNowSec + 600,
    })}.sig`;
    const rNone = await handleRequest(
      makePdfRequest(FICTIONAL_PDF_BYTES, { cfAccessJwt: algNone }),
      ACCESS_ENV,
      { fetchImpl: makeJwksAndGeminiFetch(), now: () => fixedNowMs }
    );
    expect(rNone.status).toBe(401);
  });

  it("rejects expired, not-yet-valid (nbf), wrong-issuer, and wrong-audience JWTs with 401", async () => {
    const expiredJwt = await signJwt(
      { alg: "RS256", kid: TEST_KID },
      {
        iss: `https://${TEAM_DOMAIN}`,
        aud: [TEST_AUD],
        exp: fixedNowSec - 10,
      },
      validKeyPair.privateKey
    );
    expect(
      (
        await handleRequest(makePdfRequest(FICTIONAL_PDF_BYTES, { cfAccessJwt: expiredJwt }), ACCESS_ENV, {
          fetchImpl: makeJwksAndGeminiFetch(),
          now: () => fixedNowMs,
        })
      ).status
    ).toBe(401);

    const futureNbfJwt = await signJwt(
      { alg: "RS256", kid: TEST_KID },
      {
        iss: `https://${TEAM_DOMAIN}`,
        aud: [TEST_AUD],
        nbf: fixedNowSec + 120,
        exp: fixedNowSec + 600,
      },
      validKeyPair.privateKey
    );
    expect(
      (
        await handleRequest(makePdfRequest(FICTIONAL_PDF_BYTES, { cfAccessJwt: futureNbfJwt }), ACCESS_ENV, {
          fetchImpl: makeJwksAndGeminiFetch(),
          now: () => fixedNowMs,
        })
      ).status
    ).toBe(401);

    const wrongIssJwt = await signJwt(
      { alg: "RS256", kid: TEST_KID },
      {
        iss: "https://otherteam.cloudflareaccess.com",
        aud: [TEST_AUD],
        exp: fixedNowSec + 600,
      },
      validKeyPair.privateKey
    );
    expect(
      (
        await handleRequest(makePdfRequest(FICTIONAL_PDF_BYTES, { cfAccessJwt: wrongIssJwt }), ACCESS_ENV, {
          fetchImpl: makeJwksAndGeminiFetch(),
          now: () => fixedNowMs,
        })
      ).status
    ).toBe(401);

    const wrongAudJwt = await signJwt(
      { alg: "RS256", kid: TEST_KID },
      {
        iss: `https://${TEAM_DOMAIN}`,
        aud: ["different-app-aud"],
        exp: fixedNowSec + 600,
      },
      validKeyPair.privateKey
    );
    expect(
      (
        await handleRequest(makePdfRequest(FICTIONAL_PDF_BYTES, { cfAccessJwt: wrongAudJwt }), ACCESS_ENV, {
          fetchImpl: makeJwksAndGeminiFetch(),
          now: () => fixedNowMs,
        })
      ).status
    ).toBe(401);
  });

  it("fails closed with 503 when auth config is missing, partial, or invalid (no AUTH_MODE=none bypass)", async () => {
    const req = makePdfRequest(FICTIONAL_PDF_BYTES);

    // No Access config and no token -> 503
    const rEmpty = await handleRequest(req, {
      GEMINI_API_KEY: "test",
      ALLOWED_ORIGINS: "http://localhost:5173",
      // Even if someone passes an unknown AUTH_MODE: "none", it cannot disable auth
      ...({ AUTH_MODE: "none" } as Record<string, string>),
    });
    expect(rEmpty.status).toBe(503);

    // Partial Access config (missing AUD) -> 503
    const rPartial = await handleRequest(req, {
      GEMINI_API_KEY: "test",
      ALLOWED_ORIGINS: "http://localhost:5173",
      CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
    });
    expect(rPartial.status).toBe(503);

    // Invalid team domain -> 503
    const rBadDomain = await handleRequest(req, {
      GEMINI_API_KEY: "test",
      ALLOWED_ORIGINS: "http://localhost:5173",
      CF_ACCESS_TEAM_DOMAIN: "http://evil.local/path",
      CF_ACCESS_AUD: TEST_AUD,
    });
    expect(rBadDomain.status).toBe(503);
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

    const req = makePdfRequest(FICTIONAL_PDF_BYTES, {
      origin: "http://localhost:5173",
      ip: "203.0.113.10",
      token: TEST_TOKEN,
    });
    const res = await handleRequest(req, TOKEN_ENV, {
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
    const reqNoOrigin = makePdfRequest(FICTIONAL_PDF_BYTES, { origin: null, token: TEST_TOKEN });
    expect((await handleRequest(reqNoOrigin, TOKEN_ENV)).status).toBe(403);

    const reqValidOrigin = makePdfRequest(FICTIONAL_PDF_BYTES, {
      origin: "http://localhost:5173",
      token: TEST_TOKEN,
    });
    expect((await handleRequest(reqValidOrigin, { ...TOKEN_ENV, ALLOWED_ORIGINS: "" })).status).toBe(403);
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

    const res = await handleRequest(req, TOKEN_ENV, {
      rateLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 60_000 }),
    });
    expect(res.status).toBe(413);
  });

  it("returns distinct 429 when upstream Gemini quota is exhausted", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { code: 429, message: "RESOURCE_EXHAUSTED" } }), {
        status: 429,
      });

    const req = makePdfRequest(FICTIONAL_PDF_BYTES, { ip: "203.0.113.55", token: TEST_TOKEN });
    const res = await handleRequest(req, TOKEN_ENV, {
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

    const req = makePdfRequest(TWO_PAGE_PDF_BYTES, { ip: "203.0.113.77", token: TEST_TOKEN });
    const res = await handleRequest(req, TOKEN_ENV, {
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
      token: TEST_TOKEN,
    });
    const req2 = makePdfRequest(FICTIONAL_PDF_BYTES, {
      ip: "203.0.113.88",
      xff: "198.51.100.2",
      token: TEST_TOKEN,
    });
    expect((await handleRequest(req1, { ...TOKEN_ENV, GEMINI_API_KEY: "" }, { rateLimiter: limiter })).status).toBe(503);
    expect((await handleRequest(req2, { ...TOKEN_ENV, GEMINI_API_KEY: "" }, { rateLimiter: limiter })).status).toBe(429);

    const r3 = await handleRequest(req1, {
      ...TOKEN_ENV,
      RATE_LIMITER: { limit: async () => ({ success: false }) },
    });
    expect(r3.status).toBe(429);
  });

  it("rejects non-PDF files, oversized PDFs (>4 MB), and unknown routes", async () => {
    const fakePdf = new TextEncoder().encode("<html>not a pdf</html>");
    expect(
      (
        await handleRequest(makePdfRequest(fakePdf, { token: TEST_TOKEN }), TOKEN_ENV, {
          rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        })
      ).status
    ).toBe(415);

    const tooBig = new Uint8Array(MAX_PDF_UPLOAD_BYTES + 10);
    tooBig.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
    expect(
      (
        await handleRequest(makePdfRequest(tooBig, { token: TEST_TOKEN }), TOKEN_ENV, {
          rateLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        })
      ).status
    ).toBe(413);

    expect(
      (await handleRequest(makePdfRequest(FICTIONAL_PDF_BYTES, { path: "/api/other", token: TEST_TOKEN }), TOKEN_ENV))
        .status
    ).toBe(404);
  });

  it("builds a valid fictional mocked extraction demo", () => {
    const demo = buildMockLabManualExtraction(fictionalStudy.defaultEnrollment);
    expect(demo.isMockedDemo).toBe(true);
    expect(demo.validStudy).not.toBeNull();
    expect(demo.citations.length).toBeGreaterThan(0);
    expect(demo.uncertainFields.length).toBeGreaterThan(0);
  });
});

describe("Recheck hardening: hostname regex, JWKS refresh throttling, compressed PDFs, and flag deduplication", () => {
  it("requires literal dots in CF_ACCESS_TEAM_DOMAIN (rejects unescaped dot bypass)", () => {
    expect(normalizeTeamDomain("myteam.cloudflareaccess.com")).toBe("myteam.cloudflareaccess.com");
    expect(normalizeTeamDomain("myteamXcloudflareaccessXcom")).toBeNull();
  });

  it("throttles forced JWKS refreshes when receiving repeated unknown kid tokens", async () => {
    clearJwksCacheForTests();
    let jwksFetches = 0;
    const countingFetch: typeof fetch = async (input) => {
      if (String(input).includes("/cdn-cgi/access/certs")) {
        jwksFetches += 1;
        return new Response(
          JSON.stringify({ keys: [{ ...validPublicJwk, kid: TEST_KID, alg: "RS256", use: "sig" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 200 });
    };

    const fixedNowMs = 1_800_000_000_000;
    const fixedNowSec = Math.floor(fixedNowMs / 1000);
    for (let i = 0; i < 3; i++) {
      const unknownKidJwt = await signJwt(
        { alg: "RS256", kid: `unknown-kid-${i}` },
        { iss: `https://${TEAM_DOMAIN}`, aud: [TEST_AUD], exp: fixedNowSec + 600 },
        validKeyPair.privateKey
      );
      const r = await handleRequest(
        makePdfRequest(FICTIONAL_PDF_BYTES, { cfAccessJwt: unknownKidJwt }),
        ACCESS_ENV,
        { fetchImpl: countingFetch, now: () => fixedNowMs + i * 1000 }
      );
      expect(r.status).toBe(401);
    }
    // 1 initial cache population + at most 1 throttled force-refresh within 30 s (total <= 2)
    expect(jwksFetches).toBeLessThanOrEqual(2);
  });

  it("flags citations as unverified_page_count when PDF page count cannot be determined and deduplicates warnings/flags", () => {
    const raw = {
      study: fictionalStudy,
      citations: [{ path: "visits[0]", page: 99, excerpt: "Compressed PDF citation" }],
      uncertainFields: [],
      warnings: [],
    };
    const workerPass = normalizeExtractionPayload(raw, "compressed.pdf", false, null);
    expect(workerPass.citations[0].pageStatus).toBe("unverified_page_count");
    expect(workerPass.warnings).toHaveLength(1);
    expect(workerPass.uncertainFields).toHaveLength(1);

    // Simulating frontend re-normalization of the Worker response must NOT duplicate warnings or flags
    const frontendPass = normalizeExtractionPayload(workerPass, "compressed.pdf", false);
    expect(frontendPass.warnings).toHaveLength(1);
    expect(frontendPass.uncertainFields).toHaveLength(1);
  });
});
