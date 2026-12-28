import { describe, expect, it } from "vitest";
import {
  GEMINI_API_TERMS_HREF,
  PRIVACY_HEADING,
  PRIVACY_UPLOAD_COPY,
  PRIVACY_USAGE_COPY,
} from "../privacyNotice";

describe("privacy notice copy (M6-13)", () => {
  it("uses sentence-case heading copy", () => {
    expect(PRIVACY_HEADING).toBe("Privacy and data handling");
  });

  it("keeps the Gemini free-tier upload notice", () => {
    expect(PRIVACY_UPLOAD_COPY).toContain("does not store uploaded files");
    expect(PRIVACY_UPLOAD_COPY).toContain("Google Gemini");
    expect(PRIVACY_UPLOAD_COPY).toContain("synthetic or non-confidential");
    expect(GEMINI_API_TERMS_HREF).toBe("https://ai.google.dev/gemini-api/terms");
  });

  it("discloses Neon daily usage counters and hashed IP retention", () => {
    expect(PRIVACY_USAGE_COPY).toContain("daily usage counter");
    expect(PRIVACY_USAGE_COPY).toContain("Neon Postgres");
    expect(PRIVACY_USAGE_COPY).toContain("daily-rotated salted SHA-256");
    expect(PRIVACY_USAGE_COPY).toContain("not the IP itself");
    expect(PRIVACY_USAGE_COPY).toContain("48 hours");
    expect(PRIVACY_USAGE_COPY).toContain("next extraction request");
    expect(PRIVACY_USAGE_COPY).toContain("old rows remain while the app is idle");
  });
});
