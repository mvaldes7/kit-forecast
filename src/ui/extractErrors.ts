/**
 * Formats non-OK JSON error responses from POST /api/extract-study.
 * Keeps the Vercel Authentication sign-in prompt for actual 401 auth failures,
 * while surfacing specific 403/422/429/503 server error reasons directly and
 * always pointing users toward the fictional demo or JSON upload as a fallback.
 */
export function formatExtractionHttpError(status: number, serverError?: string): string {
  const trimmed = typeof serverError === "string" ? serverError.trim() : "";

  if (status === 401) {
    return "Authentication required. If this site is protected by Vercel Authentication, reload the page to sign in, or use the fictional demo or upload a study JSON file.";
  }

  if (status === 403) {
    if (trimmed) {
      return trimmed;
    }
    return "Authentication required. If this site is protected by Vercel Authentication, reload the page to sign in, or use the fictional demo or upload a study JSON file.";
  }

  if (status === 422) {
    return (
      trimmed ||
      "The extracted study plan was truncated because it exceeded the output size limit. Try a shorter lab manual excerpt, or use the fictional demo or upload a study JSON file."
    );
  }

  if (status === 429) {
    return (
      trimmed ||
      "Extraction limit or AI quota reached. Try again later, or use the fictional demo or upload a study JSON file."
    );
  }

  if (status === 503) {
    return (
      trimmed ||
      "Document extraction is temporarily unavailable. Try again later, or use the fictional demo or upload a study JSON file."
    );
  }

  return (
    trimmed ||
    `Extraction failed (HTTP ${status}). Try again, or use the fictional demo or upload a study JSON file.`
  );
}
