import { describe, expect, it } from "vitest";
import { formatExtractionHttpError } from "../extractErrors";

describe("formatExtractionHttpError", () => {
  it("shows the Vercel Authentication reload message for 401 responses", () => {
    const msg = formatExtractionHttpError(401, "Authentication required.");
    expect(msg).toContain("Vercel Authentication");
    expect(msg).toContain("reload");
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

  it("preserves server 429 quota/rate-limit messages", () => {
    expect(formatExtractionHttpError(429, "Gemini quota exhausted.")).toBe("Gemini quota exhausted.");
  });
});
