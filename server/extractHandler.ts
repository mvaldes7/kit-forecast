import {
  detectStudyDocumentKind,
  DOCX_MIME,
  MAX_DOCUMENT_UPLOAD_BYTES,
} from "../src/study/documentFormats.js";
import {
  estimatePdfPageCount,
  MAX_PDF_UPLOAD_BYTES,
  normalizeExtractionPayload,
} from "../src/study/extraction.js";
import { decodePlainTextDocument, extractDocxPlainText } from "./docxText.js";
import {
  callGeminiPdfExtraction,
  GeminiBillingError,
  GeminiQuotaError,
  GeminiTruncatedError,
  resolveMaxOutputTokens,
} from "./gemini.js";
import { InMemoryRateLimiter } from "./rateLimit.js";
import {
  createUsageStoreFromEnv,
  getLosAngelesDay,
  GLOBAL_DAILY_GEMINI_CAP,
  hashClientIpForDay,
  PER_IP_DAILY_GEMINI_CAP,
  secondsUntilNextLosAngelesDay,
  type UsageStore,
} from "./usageStore.js";

export interface ServerEnv {
  /** Server-side only Gemini API key (NEVER expose with a VITE_ prefix) */
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  /** Optional output token limit override (clamped to 1024..16384; default 8192) */
  GEMINI_MAX_OUTPUT_TOKENS?: string;
  /** Server-side kill switch: set to "true" or "1" to disable Document extraction (on Vercel, changing env vars requires a redeploy) */
  EXTRACTION_DISABLED?: string;
  /** Comma-separated exact allowed browser origins (no wildcards) */
  ALLOWED_ORIGINS?: string;
  /**
   * Explicit fail-closed opt-in confirming that Vercel Authentication is set to
   * "All Deployments" in Vercel Project Settings before deployment.
   * Note: a Vercel Function cannot programmatically inspect Dashboard protection settings,
   * so this flag prevents accidental unconfigured exposure.
   */
  VERCEL_AUTH_PROTECTION_ENABLED?: string;
  /** Vercel system env var: "production" | "preview" | "development" */
  VERCEL_ENV?: string;
  /** Preview deployments are rejected by default unless explicitly set to "true" */
  ALLOW_PREVIEW_EXTRACT?: string;
  /** Optional shared secret for non-browser CLI/API callers (never embed in frontend bundle) */
  EXTRACT_AUTH_TOKEN?: string;
  /** Neon Postgres connection string for Kit Forecast's separate Neon Free project (least-privilege kit_forecast_extract role) */
  KIT_FORECAST_DB_URL?: string;
  /** Recommended random secret salt mixed into daily SHA-256 IP hashes so IPv4 addresses cannot be recovered from hashes */
  USAGE_IP_HASH_SALT?: string;
}

export interface BillingPauseState {
  /**
   * Non-null ONLY when this instance observed a billing/paid-tier signal and could not
   * yet persist the pause to Neon Postgres. While set, this instance stays paused and retries
   * persisting the pause on subsequent requests until Neon Postgres confirms it.
   * Once Neon Postgres holds the pause key, Neon Postgres is the source of truth so deleting the key
   * resumes existing warm instances automatically.
   */
  pendingPauseReason: string | null;
}

export interface HandlerDeps {
  fetchImpl?: typeof fetch;
  rateLimiter?: InMemoryRateLimiter;
  usageStore?: UsageStore;
  billingState?: BillingPauseState;
  now?: () => number;
  /** Optional clock (epoch ms) for whole-request deadline accounting in tests. */
  monotonicNow?: () => number;
}

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
/** Whole-request time budget (50 s) leaving a 10 s safety margin inside Vercel's 60 s function limit. */
export const MAX_REQUEST_BUDGET_MS = 50_000;
// 4 MB document cap + 64 KB multipart overhead fits safely inside Vercel's 4.5 MB request body limit
const MAX_MULTIPART_BODY_BYTES = MAX_DOCUMENT_UPLOAD_BYTES + 65_536;
const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  "application/pdf",
  "application/octet-stream",
  DOCX_MIME,
  "text/plain",
]);

const DEFAULT_RATE_LIMITER = new InMemoryRateLimiter({
  maxRequests: 5,
  windowMs: 15 * 60 * 1000,
});

// Process-local backstop only when persisting a billing pause to Neon Postgres failed
const DEFAULT_BILLING_STATE: BillingPauseState = { pendingPauseReason: null };

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'",
};

export function isExtractionDisabled(env: ServerEnv): boolean {
  const flag = env.EXTRACTION_DISABLED?.trim().toLowerCase();
  return flag === "true" || flag === "1";
}

function parseAllowedOrigins(raw?: string): Set<string> {
  if (!raw) return new Set();
  const out = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim().replace(/\/+$/, "");
    if (!trimmed || trimmed === "*" || trimmed.includes("*")) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        out.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return out;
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
 * Extracts Vercel's trusted client IP header (x-vercel-forwarded-for, then x-real-ip).
 * Never falls back to raw client-spoofable x-forwarded-for.
 */
export function getTrustedClientIp(request: Request): string {
  const vercelForwarded = request.headers.get("x-vercel-forwarded-for")?.trim();
  if (vercelForwarded) {
    const first = vercelForwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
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
 * Fail-closed protection gate for private Vercel Hobby hosting.
 * - Rejects preview deployments by default (unless ALLOW_PREVIEW_EXTRACT="true").
 * - Requires either VERCEL_AUTH_PROTECTION_ENABLED="true" (confirming Vercel Authentication
 *   is enabled for All Deployments at the edge) or a valid EXTRACT_AUTH_TOKEN header.
 * - Fails closed (503) when neither protection mode is explicitly configured.
 */
function checkProtection(
  request: Request,
  env: ServerEnv
): { ok: true } | { ok: false; status: number; message: string } {
  if (env.VERCEL_ENV === "preview" && env.ALLOW_PREVIEW_EXTRACT !== "true") {
    return {
      ok: false,
      status: 403,
      message: "Extraction is disabled on preview deployments.",
    };
  }

  const vercelProtectionConfigured = env.VERCEL_AUTH_PROTECTION_ENABLED === "true";
  const hasTokenConfig = Boolean(env.EXTRACT_AUTH_TOKEN && env.EXTRACT_AUTH_TOKEN.trim().length > 0);

  if (!vercelProtectionConfigured && !hasTokenConfig) {
    return {
      ok: false,
      status: 503,
      message: "Endpoint protection is not configured.",
    };
  }

  if (vercelProtectionConfigured) {
    return { ok: true };
  }

  // Token-only mode (for local testing or non-browser CLI callers)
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

  return {
    ok: false,
    status: 401,
    message: "Authentication required.",
  };
}

/**
 * Pure request handler for POST /api/extract-study with injectable deps for deterministic tests.
 * Privacy: Kit Forecast never stores or logs uploaded lab manual bytes, filenames, raw IPs, or extracted content.
 */
export async function handleExtractRequest(
  request: Request,
  env: ServerEnv,
  deps: HandlerDeps = {}
): Promise<Response> {
  const clock = deps.monotonicNow ?? (() => Date.now());
  const requestDeadlineMs = clock() + MAX_REQUEST_BUDGET_MS;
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

  if (request.method !== "POST") {
    return jsonResponse(405, { error: "Method not allowed. Use POST." }, corsHeaders);
  }

  // Fail-closed exact Origin enforcement (no wildcard *)
  if (allowedOrigins.size === 0 || !origin || !allowedOrigins.has(origin)) {
    return jsonResponse(403, { error: "Origin not allowed." }, {});
  }

  // Server-side kill switch (on Vercel, changing env vars requires a redeploy)
  if (isExtractionDisabled(env)) {
    return jsonResponse(
      503,
      {
        error:
          "Document extraction is currently disabled. Use the fictional demo or upload a study JSON file instead.",
      },
      corsHeaders
    );
  }

  // Fail-closed deployment protection & preview check
  const protection = checkProtection(request, env);
  if (protection.ok === false) {
    return jsonResponse(protection.status, { error: protection.message }, corsHeaders);
  }

  // Existing per-instance 5-per-15-minutes burst rate limit keyed by Vercel's trusted client IP
  const nowMs = deps.now ? deps.now() : Date.now();
  const clientIp = getTrustedClientIp(request);
  const limiter = deps.rateLimiter ?? DEFAULT_RATE_LIMITER;
  const rate = limiter.check(clientIp, nowMs);
  if (!rate.allowed) {
    return jsonResponse(
      429,
      {
        error:
          "Too many extraction requests. Please wait a few minutes and try again, or use the fictional demo or upload a study JSON file.",
      },
      corsHeaders,
      { "Retry-After": String(rate.retryAfterSeconds) }
    );
  }

  // Early Content-Length check
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_BODY_BYTES) {
      return jsonResponse(
        413,
        {
          error:
            "Uploaded file exceeds the 4 MB document size limit. Try a smaller PDF, Word, or text file, or use the fictional demo or upload a study JSON file.",
        },
        corsHeaders
      );
    }
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return jsonResponse(
      415,
      { error: "Request must be multipart/form-data with a lab manual file field." },
      corsHeaders
    );
  }

  // Streamed body byte counting (enforces limit even when Content-Length is omitted)
  const bodyResult = await readBodyWithinLimit(request, MAX_MULTIPART_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonResponse(
      413,
      {
        error:
          "Uploaded file exceeds the 4 MB document size limit. Try a smaller PDF, Word, or text file, or use the fictional demo or upload a study JSON file.",
      },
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
    return jsonResponse(400, { error: "Uploaded lab manual file is empty." }, corsHeaders);
  }

  if (fileEntry.size > MAX_PDF_UPLOAD_BYTES) {
    return jsonResponse(
      413,
      {
        error:
          "Uploaded file exceeds the 4 MB document size limit. Try a smaller PDF, Word, or text file, or use the fictional demo or upload a study JSON file.",
      },
      corsHeaders
    );
  }

  const declaredType = (fileEntry.type || "").toLowerCase();
  if (declaredType && !ALLOWED_UPLOAD_MIME_TYPES.has(declaredType)) {
    return jsonResponse(
      415,
      { error: "Only PDF, Word .docx, and plain-text lab manuals are accepted." },
      corsHeaders
    );
  }

  const bytes = new Uint8Array(await fileEntry.arrayBuffer());
  if (bytes.byteLength > MAX_PDF_UPLOAD_BYTES) {
    return jsonResponse(
      413,
      {
        error:
          "Uploaded file exceeds the 4 MB document size limit. Try a smaller PDF, Word, or text file, or use the fictional demo or upload a study JSON file.",
      },
      corsHeaders
    );
  }

  const filename = typeof fileEntry.name === "string" ? fileEntry.name : "";
  if (filename.toLowerCase().endsWith(".doc")) {
    return jsonResponse(
      415,
      { error: "Legacy .doc files are not supported. Save the lab manual as .docx or PDF and try again." },
      corsHeaders
    );
  }

  const documentKind = detectStudyDocumentKind(bytes, filename, declaredType);
  if (!documentKind) {
    return jsonResponse(
      415,
      { error: "File is not a supported lab manual. Upload a PDF, Word .docx, or plain-text document." },
      corsHeaders
    );
  }

  let documentText: string | undefined;
  if (documentKind === "docx") {
    const extracted = await extractDocxPlainText(bytes);
    if (!extracted.ok) {
      return jsonResponse(415, { error: extracted.reason }, corsHeaders);
    }
    documentText = extracted.text;
  } else if (documentKind === "txt") {
    const extracted = decodePlainTextDocument(bytes);
    if (!extracted.ok) {
      return jsonResponse(415, { error: extracted.reason }, corsHeaders);
    }
    documentText = extracted.text;
  }

  if (!env.GEMINI_API_KEY) {
    return jsonResponse(
      503,
      {
        error:
          "Extraction service is not configured yet (missing server secret). Use the fictional demo or upload a study JSON file.",
      },
      corsHeaders
    );
  }

  // Fail closed if persistent counter store is not configured
  const usageStore = deps.usageStore ?? createUsageStoreFromEnv(env);
  if (!usageStore) {
    return jsonResponse(
      503,
      {
        error:
          "Document extraction is temporarily unavailable because usage limits are not configured. Use the fictional demo or upload a study JSON file.",
      },
      corsHeaders
    );
  }

  // If this instance previously failed to persist a billing pause to Neon Postgres, keep it paused
  // and retry persisting the pause so all other instances learn about it as soon as Neon Postgres recovers.
  const billingState = deps.billingState ?? DEFAULT_BILLING_STATE;
  if (billingState.pendingPauseReason !== null) {
    try {
      const persisted = await usageStore.setBillingPaused(billingState.pendingPauseReason, {
        deadlineMs: requestDeadlineMs,
      });
      if (persisted) {
        billingState.pendingPauseReason = null;
      }
    } catch {
      // Keep pendingPauseReason set so the next request retries again.
    }
    return jsonResponse(
      503,
      {
        error:
          "Document extraction is paused to avoid paid-tier usage. Use the fictional demo or upload a study JSON file instead.",
      },
      corsHeaders
    );
  }

  // Atomically reserve 1 Gemini call BEFORE calling Gemini so concurrent requests
  // and multiple instances cannot exceed the global or per-IP daily caps.
  // Reservations are never refunded, so failed Gemini calls stay counted.
  const day = getLosAngelesDay(nowMs);
  const ipHash = await hashClientIpForDay(clientIp, day, env.USAGE_IP_HASH_SALT ?? "");
  let reservation;
  try {
    reservation = await usageStore.reserve({
      day,
      ipHash,
      globalDailyCap: GLOBAL_DAILY_GEMINI_CAP,
      ipDailyCap: PER_IP_DAILY_GEMINI_CAP,
    });
  } catch {
    reservation = { ok: false as const, reason: "store_unavailable" as const };
  }

  if (!reservation.ok) {
    if (reservation.reason === "billing_paused") {
      return jsonResponse(
        503,
        {
          error:
            "Document extraction is paused to avoid paid-tier usage. Use the fictional demo or upload a study JSON file instead.",
        },
        corsHeaders
      );
    }
    if (reservation.reason === "global_daily_cap") {
      return jsonResponse(
        429,
        {
          error:
            "Daily document extraction limit reached for today (America/Los_Angeles). Try again tomorrow, or use the fictional demo or upload a study JSON file.",
        },
        corsHeaders,
        { "Retry-After": String(secondsUntilNextLosAngelesDay(nowMs)) }
      );
    }
    if (reservation.reason === "ip_daily_cap") {
      return jsonResponse(
        429,
        {
          error:
            "Your daily document extraction limit has been reached for today (America/Los_Angeles). Try again tomorrow, or use the fictional demo or upload a study JSON file.",
        },
        corsHeaders,
        { "Retry-After": String(secondsUntilNextLosAngelesDay(nowMs)) }
      );
    }
    return jsonResponse(
      503,
      {
        error:
          "Document extraction is temporarily unavailable because usage limits could not be verified. Try again later, or use the fictional demo or upload a study JSON file.",
      },
      corsHeaders
    );
  }

  const sourcePageCount = documentKind === "pdf" ? estimatePdfPageCount(bytes) : null;
  const maxOutputTokens = resolveMaxOutputTokens(env.GEMINI_MAX_OUTPUT_TOKENS);
  const sourceLabel =
    documentKind === "pdf"
      ? "Uploaded lab manual PDF"
      : documentKind === "docx"
        ? "Uploaded lab manual Word document"
        : "Uploaded lab manual text document";

  try {
    const rawModelOutput = await callGeminiPdfExtraction({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || DEFAULT_MODEL,
      pdfBytes: documentKind === "pdf" ? bytes : undefined,
      documentText,
      documentLabel:
        documentKind === "pdf"
          ? "lab manual PDF"
          : documentKind === "docx"
            ? "lab manual Word document"
            : "lab manual text document",
      maxOutputTokens,
      fetchImpl: deps.fetchImpl,
      signal: request.signal,
    });

    const normalized = normalizeExtractionPayload(
      rawModelOutput,
      sourceLabel,
      false,
      sourcePageCount,
      documentKind
    );
    return jsonResponse(200, normalized, corsHeaders);
  } catch (err) {
    if (err instanceof GeminiBillingError) {
      const pauseReason = `paid_tier_signal:${day}`;
      let persisted = false;
      try {
        persisted = await usageStore.setBillingPaused(pauseReason, {
          deadlineMs: requestDeadlineMs,
        });
      } catch {
        persisted = false;
      }
      // Only keep a local unsynced backstop if Neon Postgres did not confirm the pause write.
      billingState.pendingPauseReason = persisted ? null : pauseReason;
      return jsonResponse(
        503,
        {
          error:
            "Document extraction is paused to avoid paid-tier usage. Use the fictional demo or upload a study JSON file instead.",
        },
        corsHeaders
      );
    }
    if (err instanceof GeminiTruncatedError) {
      return jsonResponse(
        422,
        {
          error:
            "The extracted study plan was truncated because it exceeded the output token limit. Try a shorter PDF excerpt, or use the fictional demo or upload a study JSON file.",
        },
        corsHeaders
      );
    }
    if (err instanceof GeminiQuotaError) {
      return jsonResponse(
        429,
        {
          error:
            "Gemini free-tier quota is temporarily exhausted. Wait a minute and try again, or use the fictional demo or upload a study JSON file.",
        },
        corsHeaders,
        { "Retry-After": "60" }
      );
    }
    // Generic error response: never echo document bytes, stack traces, or upstream credentials
    return jsonResponse(
      502,
      {
        error:
          "Could not extract a study plan from the lab manual. Try again, or use the fictional demo or upload a study JSON file.",
      },
      corsHeaders
    );
  }
}
