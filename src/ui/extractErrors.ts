/**
 * Formats non-OK JSON error responses from POST /api/extract-study.
 * Keeps the Vercel Authentication sign-in prompt for actual 401 auth failures,
 * while surfacing specific 403 reasons (e.g. disabled preview deployment or disallowed origin)
 * directly instead of telling the user to reload to sign in.
 */
export function formatExtractionHttpError(status: number, serverError?: string): string {
  const trimmed = typeof serverError === "string" ? serverError.trim() : "";

  if (status === 401) {
    return "Authentication required. If this site is protected by Vercel Authentication, reload the page to sign in, or use the fictional demo / JSON upload.";
  }

  if (status === 403) {
    if (trimmed) {
      return trimmed;
    }
    return "Authentication required. If this site is protected by Vercel Authentication, reload the page to sign in, or use the fictional demo / JSON upload.";
  }

  if (status === 429) {
    return (
      trimmed ||
      "Too many extraction requests or AI quota reached. Wait a minute and try again."
    );
  }

  return trimmed || `Extraction failed (HTTP ${status}). Please try again.`;
}
