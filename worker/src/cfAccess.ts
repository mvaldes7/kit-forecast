export interface AccessVerifyOptions {
  token: string;
  teamDomain: string;
  expectedAud: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}

export interface AccessVerifyResult {
  ok: true;
  subject?: string;
}

export interface AccessVerifyFailure {
  ok: false;
  reason: string;
}

interface JwkKey {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

interface JwksCacheEntry {
  keys: JwkKey[];
  expiresAtMs: number;
}

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const JWKS_FORCE_REFRESH_COOLDOWN_MS = 30 * 1000;
const jwksCache = new Map<string, JwksCacheEntry>();
const lastForceRefreshByDomain = new Map<string, number>();

export function clearJwksCacheForTests(): void {
  jwksCache.clear();
  lastForceRefreshByDomain.clear();
}

const SAFE_HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

/**
 * Normalizes and strictly validates a Cloudflare Access team domain (e.g. "myteam.cloudflareaccess.com"
 * or "https://myteam.cloudflareaccess.com"). Returns null if invalid or unsafe.
 */
export function normalizeTeamDomain(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  let host = trimmed;
  if (trimmed.startsWith("https://")) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" || parsed.pathname !== "/" || parsed.search || parsed.hash) {
        return null;
      }
      host = parsed.hostname;
    } catch {
      return null;
    }
  } else if (trimmed.includes("://") || trimmed.includes("/") || trimmed.includes("?") || trimmed.includes("#")) {
    return null;
  }
  const lower = host.toLowerCase();
  if (!SAFE_HOSTNAME_RE.test(lower)) return null;
  return lower;
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  try {
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  const bytes = base64UrlToBytes(segment);
  if (!bytes) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function fetchTeamJwks(
  teamDomain: string,
  fetchImpl: typeof fetch,
  nowMs: number,
  forceRefresh = false
): Promise<JwkKey[] | null> {
  const cached = jwksCache.get(teamDomain);
  if (!forceRefresh && cached && cached.expiresAtMs > nowMs) {
    return cached.keys;
  }

  const certsUrl = `https://${teamDomain}/cdn-cgi/access/certs`;
  try {
    const res = await fetchImpl(certsUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { keys?: unknown };
    if (!Array.isArray(data.keys)) return null;
    const keys = data.keys.filter(
      (k): k is JwkKey => typeof k === "object" && k !== null && !Array.isArray(k)
    );
    jwksCache.set(teamDomain, { keys, expiresAtMs: nowMs + JWKS_CACHE_TTL_MS });
    return keys;
  } catch {
    return null;
  }
}

export function extractAccessTokenFromRequest(request: Request): string | null {
  const headerToken = request.headers.get("cf-access-jwt-assertion")?.trim();
  if (headerToken) return headerToken;

  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    if (name === "CF_Authorization") {
      const value = part.slice(eq + 1).trim();
      return value || null;
    }
  }
  return null;
}

/**
 * Cryptographically verifies a Cloudflare Access JWT using the team's published JWKS.
 * Checks algorithm (RS256 only), RSA signature, issuer, audience, expiry (exp), and not-before (nbf).
 * Always fails closed on missing/invalid config, JWKS fetch errors, or claim mismatches.
 */
export async function verifyCloudflareAccessJwt(
  options: AccessVerifyOptions
): Promise<AccessVerifyResult | AccessVerifyFailure> {
  const teamDomain = normalizeTeamDomain(options.teamDomain);
  const expectedAud = options.expectedAud.trim();
  if (!teamDomain || !expectedAud) {
    return { ok: false, reason: "Invalid Cloudflare Access verifier configuration." };
  }

  const parts = options.token.trim().split(".");
  if (parts.length !== 3) {
    return { ok: false, reason: "Malformed JWT structure." };
  }
  const [headerB64, payloadB64, sigB64] = parts;

  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  const sigBytes = base64UrlToBytes(sigB64);
  if (!header || !payload || !sigBytes) {
    return { ok: false, reason: "Malformed JWT encoding." };
  }

  // Strictly allow RS256 only (reject alg:none, HS256, or unknown algorithms)
  if (header.alg !== "RS256") {
    return { ok: false, reason: "Unsupported JWT algorithm." };
  }
  const kid = typeof header.kid === "string" && header.kid.trim().length > 0 ? header.kid.trim() : null;
  if (!kid) {
    return { ok: false, reason: "Missing JWT key id (kid)." };
  }

  const nowMs = options.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  // Validate issuer
  const expectedIss = `https://${teamDomain}`;
  const iss = typeof payload.iss === "string" ? payload.iss.trim().replace(/\/+$/, "") : "";
  if (iss !== expectedIss) {
    return { ok: false, reason: "JWT issuer mismatch." };
  }

  // Validate audience (Cloudflare Access sets aud as string[] or string)
  const audClaim = payload.aud;
  const audMatch =
    (typeof audClaim === "string" && audClaim === expectedAud) ||
    (Array.isArray(audClaim) && audClaim.some((a) => typeof a === "string" && a === expectedAud));
  if (!audMatch) {
    return { ok: false, reason: "JWT audience mismatch." };
  }

  // Validate expiry (required) and not-before (if present)
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
    return { ok: false, reason: "Missing or invalid exp claim." };
  }
  if (nowSec >= payload.exp) {
    return { ok: false, reason: "JWT has expired." };
  }

  if ("nbf" in payload && payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf)) {
      return { ok: false, reason: "Invalid nbf claim." };
    }
    if (nowSec < payload.nbf) {
      return { ok: false, reason: "JWT is not valid yet (nbf)." };
    }
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let keys = await fetchTeamJwks(teamDomain, fetchImpl, nowMs, false);
  let matchingJwk = keys?.find((k) => k.kid === kid && k.kty === "RSA");

  // Throttled refresh retry on cache miss to handle Cloudflare key rotation without DoS amplification
  if (!matchingJwk) {
    const lastRefresh = lastForceRefreshByDomain.get(teamDomain) ?? -Infinity;
    if (nowMs - lastRefresh >= JWKS_FORCE_REFRESH_COOLDOWN_MS) {
      lastForceRefreshByDomain.set(teamDomain, nowMs);
      keys = await fetchTeamJwks(teamDomain, fetchImpl, nowMs, true);
      matchingJwk = keys?.find((k) => k.kid === kid && k.kty === "RSA");
    }
  }

  if (!matchingJwk || !matchingJwk.n || !matchingJwk.e) {
    return { ok: false, reason: "No matching signing key found in Cloudflare Access JWKS." };
  }

  try {
    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: matchingJwk.n, e: matchingJwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      sigBytes.slice().buffer,
      signingInput
    );
    if (!valid) {
      return { ok: false, reason: "JWT cryptographic signature verification failed." };
    }
  } catch {
    return { ok: false, reason: "JWT signature verification error." };
  }

  return {
    ok: true,
    subject: typeof payload.sub === "string" ? payload.sub : undefined,
  };
}
