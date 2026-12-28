import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodePlainTextDocument, docxXmlToPlainText, extractDocxPlainText } from "../docxText";
import { buildStoredZip, FICTIONAL_DOCX_BYTES } from "./docxFixture";

function buildDeflatedDocx(documentXml: string): Uint8Array {
  const name = "word/document.xml";
  const encoder = new TextEncoder();
  const nameBytes = encoder.encode(name);
  const uncompressed = encoder.encode(documentXml);
  const compressed = deflateRawSync(uncompressed);
  const local = new Uint8Array(30 + nameBytes.byteLength + compressed.byteLength);
  local.set([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 8, 0], 0);
  local[18] = compressed.byteLength & 0xff;
  local[19] = (compressed.byteLength >> 8) & 0xff;
  local[20] = (compressed.byteLength >> 16) & 0xff;
  local[21] = (compressed.byteLength >> 24) & 0xff;
  local[22] = uncompressed.byteLength & 0xff;
  local[23] = (uncompressed.byteLength >> 8) & 0xff;
  local[24] = (uncompressed.byteLength >> 16) & 0xff;
  local[25] = (uncompressed.byteLength >> 24) & 0xff;
  local[26] = nameBytes.byteLength;
  local.set(nameBytes, 30);
  local.set(compressed, 30 + nameBytes.byteLength);

  const central = new Uint8Array(46 + nameBytes.byteLength);
  central.set([0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 0, 8, 0], 0);
  central[20] = compressed.byteLength & 0xff;
  central[21] = (compressed.byteLength >> 8) & 0xff;
  central[22] = (compressed.byteLength >> 16) & 0xff;
  central[23] = (compressed.byteLength >> 24) & 0xff;
  central[24] = uncompressed.byteLength & 0xff;
  central[25] = (uncompressed.byteLength >> 8) & 0xff;
  central[26] = (uncompressed.byteLength >> 16) & 0xff;
  central[27] = (uncompressed.byteLength >> 24) & 0xff;
  central[28] = nameBytes.byteLength;
  central.set(nameBytes, 46);

  const eocd = new Uint8Array(22);
  eocd.set([0x50, 0x4b, 0x05, 0x06], 0);
  eocd[8] = 1;
  eocd[10] = 1;
  eocd[12] = central.byteLength & 0xff;
  eocd[13] = (central.byteLength >> 8) & 0xff;
  eocd[16] = local.byteLength & 0xff;
  eocd[17] = (local.byteLength >> 8) & 0xff;

  const out = new Uint8Array(local.byteLength + central.byteLength + eocd.byteLength);
  out.set(local, 0);
  out.set(central, local.byteLength);
  out.set(eocd, local.byteLength + central.byteLength);
  return out;
}

describe("DOCX and plain-text lab manual parsing", () => {
  it("extracts paragraph text from a stored DOCX archive", async () => {
    const result = await extractDocxPlainText(FICTIONAL_DOCX_BYTES);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toContain("FICTIONAL LAB MANUAL AURORA-301");
      expect(result.text).toContain("Screening visit collects EDTA-4ML.");
    }
  });

  it("extracts paragraph text from a deflated DOCX archive", async () => {
    const bytes = buildDeflatedDocx(
      '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>FICTIONAL LAB MANUAL AURORA-301</w:t></w:r></w:p></w:body></w:document>'
    );
    const result = await extractDocxPlainText(bytes);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toContain("FICTIONAL LAB MANUAL AURORA-301");
    }
  });

  it("rejects ZIP files that are not Word documents", async () => {
    const zip = buildStoredZip({ "readme.txt": "not a lab manual" });
    const result = await extractDocxPlainText(zip);
    expect(result.ok).toBe(false);
  });

  it("converts WordprocessingML breaks into plain text", () => {
    expect(docxXmlToPlainText("<w:p><w:r><w:t>A</w:t></w:r><w:tab/><w:r><w:t>B</w:t></w:r></w:p>")).toBe(
      "A\tB"
    );
  });

  it("accepts UTF-8 plain text and rejects binary payloads", () => {
    const ok = decodePlainTextDocument(new TextEncoder().encode("Fictional protocol text"));
    expect(ok.ok).toBe(true);
    const bad = decodePlainTextDocument(Uint8Array.of(0x00, 0x01, 0x02));
    expect(bad.ok).toBe(false);
  });
});
