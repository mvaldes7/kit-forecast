import { handleExtractRequest, type ServerEnv } from "../server/extractHandler.js";

type GlobalWithProcess = typeof globalThis & {
  process?: { env?: Record<string, string | undefined> };
};

function readServerEnv(): ServerEnv {
  const env = (globalThis as GlobalWithProcess).process?.env ?? {};
  return {
    GEMINI_API_KEY: env.GEMINI_API_KEY,
    GEMINI_MODEL: env.GEMINI_MODEL,
    GEMINI_MAX_OUTPUT_TOKENS: env.GEMINI_MAX_OUTPUT_TOKENS,
    EXTRACTION_DISABLED: env.EXTRACTION_DISABLED,
    ALLOWED_ORIGINS: env.ALLOWED_ORIGINS,
    VERCEL_AUTH_PROTECTION_ENABLED: env.VERCEL_AUTH_PROTECTION_ENABLED,
    VERCEL_ENV: env.VERCEL_ENV,
    ALLOW_PREVIEW_EXTRACT: env.ALLOW_PREVIEW_EXTRACT,
    EXTRACT_AUTH_TOKEN: env.EXTRACT_AUTH_TOKEN,
    UPSTASH_REDIS_REST_URL: env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: env.UPSTASH_REDIS_REST_TOKEN,
    USAGE_IP_HASH_SALT: env.USAGE_IP_HASH_SALT,
  };
}

export default {
  async fetch(request: Request): Promise<Response> {
    return handleExtractRequest(request, readServerEnv());
  },
};
