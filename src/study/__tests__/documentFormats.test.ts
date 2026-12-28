import { describe, expect, it } from "vitest";
import {
  detectStudyDocumentKind,
  isPdfMagicBytes,
  isZipMagicBytes,
} from "../documentFormats";

describe("study document format detection", () => {
  it("detects PDF magic bytes", () => {
    const bytes = new TextEncoder().encode("%PDF-1.4 fictional");
    expect(isPdfMagicBytes(bytes)).toBe(true);
    expect(detectStudyDocumentKind(bytes, "manual.pdf", "application/pdf")).toBe("pdf");
  });

  it("detects DOCX ZIP containers", () => {
    const bytes = Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00);
    expect(isZipMagicBytes(bytes)).toBe(true);
    expect(
      detectStudyDocumentKind(
        bytes,
        "manual.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      )
    ).toBe("docx");
  });

  it("detects plain-text lab manuals by extension or MIME type", () => {
    const bytes = new TextEncoder().encode("Fictional lab manual text");
    expect(detectStudyDocumentKind(bytes, "manual.txt", "")).toBe("txt");
    expect(detectStudyDocumentKind(bytes, "manual", "text/plain")).toBe("txt");
  });

  it("rejects unsupported binary files", () => {
    const bytes = new TextEncoder().encode("<html>not a lab manual</html>");
    expect(detectStudyDocumentKind(bytes, "manual.html", "text/html")).toBeNull();
  });

  it("still detects plain text when a sample ends mid-character", () => {
    const full = new TextEncoder().encode("Manual —");
    const truncated = full.subarray(0, full.byteLength - 1);
    expect(detectStudyDocumentKind(truncated, "manual.txt", "text/plain")).toBe("txt");
  });
});
