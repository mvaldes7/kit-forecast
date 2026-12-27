import {
  estimatePdfPageCount,
  isPdfMagicBytes,
  MAX_PDF_UPLOAD_BYTES,
  normalizeExtractionPayload,
} from "../../src/study/extraction";
import {
  extractAccessTokenFromRequest,
  normalizeTeamDomain,
  verifyCloudflareAccessJwt,
} from "./cfAccess";
import { callGeminiPdfExtraction, GeminiUpstreamError } from "./gemini";
import { InMemoryRateLimiter } from "./rateLimit";

export interface CloudflareRateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface WorkerEnv {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  ALLOWED_ORIGINS?: string;
  /** Cloudflare Access team domain (e.g. "myteam.cloudflareaccess.com") */
  CF_ACCESS_TEAM_DOMAIN?: string;
  /** Cloudflare Access application Audience (AUD) tag */
  CF_ACCESS_AUD?: string;
  /** Optional shared secret for non-browser API callers (never embed in frontend bundle) */
  EXTRACT_AUTH_TOKEN?: string;
  RATE_LIMITER?: CloudflareRateLimiterBinding;
}

export interface HandlerDeps {
  fetchImpl?: typeof fetch;
  rateLimiter?: InMemoryRateLimiter;
  now?: () => number;
}

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const MAX_MULTIPART_BODY_BYTES = MAX_PDF_UPLOAD_BYTES + 65_536;

const DEFAULT_RATE_LIMITER = new InMemoryRateLimiter({
  maxRequests: 5,
  windowMs: 15 * 60 * 1000,
});

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'",
};

function parseAllowedOrigins(raw?: string): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

function buildCorsHeaders(origin: string | null, allowed: Set<string>): Record<string, string> {
  if (origin && allowed.has(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Extract-Token",
      "Access-Control-Max-Age": "600",
      Vary: "Origin",
    };
  }
  return { Vary: "Origin" };
}

function jsonResponse(
  status: number,
  payload: unknown,
  corsHeaders: Record<string, string>,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...SECURITY_HEADERS,
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}

/**
 * Rely on Cloudflare's CF-Connecting-IP header rather than client-spoofable X-Forwarded-For.
 */
function getClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  return cfIp || "unknown";
}

function timingSafeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

/**
 * Streams request body while counting exact bytes so missing/spoofed Content-Length headers
 * cannot bypass the 4 MB upload limit before multipart parsing.
 */
async function readBodyWithinLimit(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false }> {
  if (!request.body) {
    return { ok: true, bytes: new Uint8Array(0) };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: out };
}

/**
 * Always fail-closed authentication. No bypass flag exists.
 * Supports:
 * 1) Cryptographically verified Cloudflare Access JWT (Cf-Access-Jwt-Assertion header or CF_Authorization cookie)
 *    using CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD.
 * 2) Optional EXTRACT_AUTH_TOKEN shared secret (constant-time match) for non-browser API callers.
 */
async function checkAuth(
  request: Request,
  env: WorkerEnv,
  deps: HandlerDeps
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  const rawDomain = env.CF_ACCESS_TEAM_DOMAIN?.trim() ?? "";
  const rawAud = env.CF_ACCESS_AUD?.trim() ?? "";
  const hasPartialAccessConfig = Boolean(rawDomain) !== Boolean(rawAud);
  if (hasPartialAccessConfig) {
    return {
      ok: false,
      status: 503,
      message: "Cloudflare Access authentication is partially configured.",
    };
  }

  const normalizedDomain = rawDomain ? normalizeTeamDomain(rawDomain) : null;
  if (rawDomain && !normalizedDomain) {
    return {
      ok: false,
      status: 503,
      message: "Cloudflare Access team domain configuration is invalid.",
    };
  }

  const hasAccessConfig = Boolean(normalizedDomain && rawAud);
  const hasTokenConfig = Boolean(env.EXTRACT_AUTH_TOKEN && env.EXTRACT_AUTH_TOKEN.trim().length > 0);

  if (!hasAccessConfig && !hasTokenConfig) {
    return {
      ok: false,
      status: 503,
      message: "Endpoint authentication is not configured.",
    };
  }

  if (hasAccessConfig && normalizedDomain) {
    const jwt = extractAccessTokenFromRequest(request);
    if (jwt) {
      const verified = await verifyCloudflareAccessJwt({
        token: jwt,
        teamDomain: normalizedDomain,
        expectedAud: rawAud,
        fetchImpl: deps.fetchImpl,
        nowMs: deps.now ? deps.now() : Date.now(),
      });
      if (verified.ok) {
        return { ok: true };
      }
    }
  }

  if (hasTokenConfig) {
    const expected = env.EXTRACT_AUTH_TOKEN!.trim();
    const headerToken = request.headers.get("x-extract-token")?.trim();
    const authHeader = request.headers.get("authorization")?.trim();
    const bearer =
      authHeader && authHeader.toLowerCase().startsWith("bearer ")
        ? authHeader.slice(7).trim()
        : "";
    const provided = headerToken || bearer;
    if (provided && timingSafeEqualString(provided, expected)) {
      return { ok: true };
    }
  }

  return {
    ok: false,
    status: 401,
    message: "Authentication required.",
  };
}

/**
 * Pure request handler with injectable deps for deterministic unit testing.
 * Privacy: Kit Forecast never stores or logs uploaded PDF bytes, filenames, or extracted content.
 */
export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  deps: HandlerDeps = {}
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  const corsHeaders = buildCorsHeaders(origin, allowedOrigins);

  if (request.method === "OPTIONS") {
    if (allowedOrigins.size === 0 || !origin || !allowedOrigins.has(origin)) {
      return jsonResponse(403, { error: "Origin not allowed." }, {});
    }
    return new Response(null, {
      status: 204,
      headers: { ...SECURITY_HEADERS, ...corsHeaders },
    });
  }

  if (url.pathname === "/api/health" && request.method === "GET") {
    return jsonResponse(200, { ok: true, service: "kit-forecast-extractor" }, corsHeaders);
  }

  if (url.pathname !== "/api/extract-study") {
    return jsonResponse(404, { error: "Not found." }, corsHeaders);
  }

  if (request.method !== "POST") {
    return jsonResponse(405, { error: "Method not allowed. Use POST." }, corsHeaders);
  }

  // Fail-closed Origin enforcement on POST /api/extract-study
  if (allowedOrigins.size === 0 || !origin || !allowedOrigins.has(origin)) {
    return jsonResponse(403, { error: "Origin not allowed." }, {});
  }

  // Fail-closed cryptographic authentication check
  const auth = await checkAuth(request, env, deps);
  if (!auth.ok) {
    return jsonResponse(auth.status, { error: auth.message }, corsHeaders);
  }

  // Rate limiting (Cloudflare binding when configured; per-isolate fallback otherwise)
  const clientIp = getClientIp(request);
  if (env.RATE_LIMITER) {
    const { success } = await env.RATE_LIMITER.limit({ key: clientIp });
    if (!success) {
      return jsonResponse(
        429,
        { error: "Too many extraction requests. Please wait and try again." },
        corsHeaders,
        { "Retry-After": "60" }
      );
    }
  } else {
    const limiter = deps.rateLimiter ?? DEFAULT_RATE_LIMITER;
    const rate = limiter.check(clientIp, deps.now ? deps.now() : Date.now());
    if (!rate.allowed) {
      return jsonResponse(
        429,
        { error: "Too many extraction requests. Please wait and try again." },
        corsHeaders,
        { "Retry-After": String(rate.retryAfterSeconds) }
      );
    }
  }

  // Early Content-Length check
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_BODY_BYTES) {
      return jsonResponse(
        413,
        { error: "Uploaded file exceeds the 4 MB PDF size limit." },
        corsHeaders
      );
    }
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return jsonResponse(
      415,
      { error: "Request must be multipart/form-data with a PDF file field." },
      corsHeaders
    );
  }

  // Streamed body byte counting (enforces limit even when Content-Length is omitted)
  const bodyResult = await readBodyWithinLimit(request, MAX_MULTIPART_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonResponse(
      413,
      { error: "Uploaded file exceeds the 4 MB PDF size limit." },
      corsHeaders
    );
  }

  let formData: FormData;
  try {
    const boundedRequest = new Request(request.url, {
      method: "POST",
      headers: { "content-type": contentType },
      body: bodyResult.bytes.slice().buffer,
    });
    formData = await boundedRequest.formData();
  } catch {
    return jsonResponse(400, { error: "Malformed multipart form payload." }, corsHeaders);
  }

  const fileEntry = formData.get("file");
  if (!(fileEntry instanceof File)) {
    return jsonResponse(400, { error: 'Missing required "file" upload field.' }, corsHeaders);
  }

  if (fileEntry.size <= 0) {
    return jsonResponse(400, { error: "Uploaded PDF file is empty." }, corsHeaders);
  }

  if (fileEntry.size > MAX_PDF_UPLOAD_BYTES) {
    return jsonResponse(
      413,
      { error: "Uploaded file exceeds the 4 MB PDF size limit." },
      corsHeaders
    );
  }

  const declaredType = (fileEntry.type || "").toLowerCase();
  if (declaredType && declaredType !== "application/pdf" && declaredType !== "application/octet-stream") {
    return jsonResponse(415, { error: "Only PDF lab manuals (application/pdf) are accepted." }, corsHeaders);
  }

  const bytes = new Uint8Array(await fileEntry.arrayBuffer());
  if (bytes.byteLength > MAX_PDF_UPLOAD_BYTES) {
    return jsonResponse(
      413,
      { error: "Uploaded file exceeds the 4 MB PDF size limit." },
      corsHeaders
    );
  }

  if (!isPdfMagicBytes(bytes)) {
    return jsonResponse(
      415,
      { error: "File does not appear to be a valid PDF document (invalid PDF header)." },
      corsHeaders
    );
  }

  if (!env.GEMINI_API_KEY) {
    return jsonResponse(
      503,
      { error: "Extraction service is not configured yet (missing server secret)." },
      corsHeaders
    );
  }

  const sourcePageCount = estimatePdfPageCount(bytes);

  try {
    const rawModelOutput = await callGeminiPdfExtraction({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || DEFAULT_MODEL,
      pdfBytes: bytes,
      fetchImpl: deps.fetchImpl,
    });

    const normalized = normalizeExtractionPayload(
      rawModelOutput,
      "Uploaded lab manual PDF",
      false,
      sourcePageCount
    );
    return jsonResponse(200, normalized, corsHeaders);
  } catch (err) {
    if (err instanceof GeminiUpstreamError && err.status === 429) {
      return jsonResponse(
        429,
        {
          error:
            "Gemini free-tier quota is temporarily exhausted. Wait a minute and try again, or use the fictional demo or JSON upload.",
        },
        corsHeaders,
        { "Retry-After": "60" }
      );
    }
    // Generic error response: never echo document bytes, stack traces, or upstream credentials
    return jsonResponse(
      502,
      { error: "Could not extract a study plan from the PDF. Try again or upload a study JSON file." },
      corsHeaders
    );
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleRequest(request, env);
  },
};
