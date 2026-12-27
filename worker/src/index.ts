import {
  isPdfMagicBytes,
  MAX_PDF_UPLOAD_BYTES,
  normalizeExtractionPayload,
} from "../../src/study/extraction";
import { callGeminiPdfExtraction } from "./gemini";
import { InMemoryRateLimiter } from "./rateLimit";

export interface WorkerEnv {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  ALLOWED_ORIGINS?: string;
}

export interface HandlerDeps {
  fetchImpl?: typeof fetch;
  rateLimiter?: InMemoryRateLimiter;
  now?: () => number;
}

const DEFAULT_RATE_LIMITER = new InMemoryRateLimiter({
  maxRequests: 5,
  windowMs: 15 * 60 * 1000, // 5 requests per 15 minutes per IP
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
      "Access-Control-Allow-Headers": "Content-Type",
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

function getClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const xff = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return xff || "unknown";
}

/**
 * Pure request handler with injectable deps for deterministic unit testing.
 * Privacy guarantee: never stores or logs uploaded PDF bytes, filenames, or extracted study content.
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
    if (origin && !allowedOrigins.has(origin)) {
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

  if (origin && !allowedOrigins.has(origin)) {
    return jsonResponse(403, { error: "Origin not allowed." }, {});
  }

  // Rate limiting
  const limiter = deps.rateLimiter ?? DEFAULT_RATE_LIMITER;
  const rate = limiter.check(getClientIp(request), deps.now ? deps.now() : Date.now());
  if (!rate.allowed) {
    return jsonResponse(
      429,
      { error: "Too many extraction requests. Please wait and try again." },
      corsHeaders,
      { "Retry-After": String(rate.retryAfterSeconds) }
    );
  }

  // Early Content-Length check before buffering body
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_PDF_UPLOAD_BYTES + 65_536) {
      return jsonResponse(
        413,
        { error: "Uploaded file exceeds the 10 MB PDF size limit." },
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

  let formData: FormData;
  try {
    formData = await request.formData();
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
      { error: "Uploaded file exceeds the 10 MB PDF size limit." },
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
      { error: "Uploaded file exceeds the 10 MB PDF size limit." },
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

  try {
    const rawModelOutput = await callGeminiPdfExtraction({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || "gemini-2.5-flash",
      pdfBytes: bytes,
      fetchImpl: deps.fetchImpl,
    });

    const normalized = normalizeExtractionPayload(rawModelOutput, "Uploaded lab manual PDF", false);
    return jsonResponse(200, normalized, corsHeaders);
  } catch {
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
