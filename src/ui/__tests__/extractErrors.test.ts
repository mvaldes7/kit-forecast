import { describe, expect, it } from "vitest";
import { formatExtractionHttpError } from "../extractErrors";

describe("formatExtractionHttpError", () => {
  it("shows the Vercel Authentication reload message for 401 responses", () => {
    const msg = formatExtractionHttpError(401, "Authentication required.");
    expect(msg).toContain("Vercel Authentication");
    expect(msg).toContain("reload");
    expect(msg).toContain("fictional demo");
  });

  it("shows the endpoint's specific 403 reason for disabled previews and disallowed origins", () => {
    expect(formatExtractionHttpError(403, "Extraction is disabled on preview deployments.")).toBe(
      "Extraction is disabled on preview deployments."
    );
    expect(formatExtractionHttpError(403, "Origin not allowed.")).toBe("Origin not allowed.");
  });

  it("falls back to the sign-in message for 403 when no server error text is provided", () => {
    const msg = formatExtractionHttpError(403, "");
    expect(msg).toContain("Vercel Authentication");
  });

  it("preserves server 422 truncation, 429 limit, and 503 pause/unavailable messages", () => {
    expect(
      formatExtractionHttpError(
        422,
        "The extracted study plan was truncated because it exceeded the output token limit."
      )
    ).toContain("truncated");
    expect(formatExtractionHttpError(429, "Daily PDF extraction limit reached.")).toBe(
      "Daily PDF extraction limit reached."
    );
    expect(formatExtractionHttpError(503, "PDF extraction is paused.")).toBe(
      "PDF extraction is paused."
    );
  });

  it("points users to the fictional demo or JSON upload on empty 422/429/503/502 fallbacks", () => {
    for (const status of [422, 429, 503, 502]) {
      const msg = formatExtractionHttpError(status, "");
      expect(msg).toContain("fictional demo");
      expect(msg).toContain("JSON");
    }
  });
});
