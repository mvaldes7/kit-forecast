const MAX_ZIP_ENTRIES = 200;
const MAX_DOCUMENT_XML_BYTES = 2_000_000;
const MAX_EXTRACTED_TEXT_CHARS = 1_500_000;

export type DocxTextResult =
  | { ok: true; text: string }
  | { ok: false; reason: string };

function readU16(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

function findEocdOffset(bytes: Uint8Array): number {
  const min = Math.max(0, bytes.length - 65_557);
  for (let i = bytes.length - 22; i >= min; i -= 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

function decodeZipName(bytes: Uint8Array, utf8: boolean): string {
  return new TextDecoder(utf8 ? "utf-8" : "latin1").decode(bytes);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => {
      const n = Number(code);
      return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const n = Number.parseInt(hex, 16);
      return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    });
}

export function docxXmlToPlainText(xml: string): string {
  const withBreaks = xml
    .replace(/<w:tab\b[^/]*\/>/g, "\t")
    .replace(/<w:br\b[^/]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/w:tr>/g, "\n");
  const stripped = withBreaks.replace(/<[^>]+>/g, "");
  return decodeXmlEntities(stripped)
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function inflateRawCapped(compressed: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const stream = new Blob([compressed.slice()]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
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
        throw new Error("too_large");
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
  return out;
}

async function inflateEntry(
  method: number,
  compressed: Uint8Array,
  uncompressedSize: number
): Promise<Uint8Array> {
  if (method === 0) {
    return compressed;
  }
  if (method !== 8) {
    throw new Error("unsupported_compression");
  }
  const inflated = await inflateRawCapped(compressed, MAX_DOCUMENT_XML_BYTES);
  if (uncompressedSize > 0 && inflated.byteLength !== uncompressedSize) {
    throw new Error("size_mismatch");
  }
  return inflated;
}

/**
 * Extract plain text from a DOCX (Office Open XML) buffer.
 * Reads only `word/document.xml`, never writes files, and rejects oversized
 * or encrypted archives.
 */
export async function extractDocxPlainText(bytes: Uint8Array): Promise<DocxTextResult> {
  if (bytes.byteLength < 22) {
    return { ok: false, reason: "File is not a valid Word .docx document." };
  }

  const eocd = findEocdOffset(bytes);
  if (eocd < 0) {
    return { ok: false, reason: "File is not a valid Word .docx document." };
  }

  const entryCount = readU16(bytes, eocd + 10);
  const centralSize = readU32(bytes, eocd + 12);
  const centralOffset = readU32(bytes, eocd + 16);
  if (entryCount === 0 || entryCount > MAX_ZIP_ENTRIES) {
    return { ok: false, reason: "Word document has an unsupported archive structure." };
  }
  if (centralOffset + centralSize > bytes.byteLength) {
    return { ok: false, reason: "File is not a valid Word .docx document." };
  }

  let cursor = centralOffset;
  let documentXml: Uint8Array | null = null;

  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > bytes.byteLength) {
      return { ok: false, reason: "File is not a valid Word .docx document." };
    }
    if (
      bytes[cursor] !== 0x50 ||
      bytes[cursor + 1] !== 0x4b ||
      bytes[cursor + 2] !== 0x01 ||
      bytes[cursor + 3] !== 0x02
    ) {
      return { ok: false, reason: "File is not a valid Word .docx document." };
    }

    const flags = readU16(bytes, cursor + 8);
    const method = readU16(bytes, cursor + 10);
    const compressedSize = readU32(bytes, cursor + 20);
    const uncompressedSize = readU32(bytes, cursor + 24);
    const nameLen = readU16(bytes, cursor + 28);
    const extraLen = readU16(bytes, cursor + 30);
    const commentLen = readU16(bytes, cursor + 32);
    const localOffset = readU32(bytes, cursor + 42);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > bytes.byteLength) {
      return { ok: false, reason: "File is not a valid Word .docx document." };
    }

    const name = decodeZipName(bytes.subarray(nameStart, nameEnd), (flags & 0x800) !== 0).replace(
      /\\/g,
      "/"
    );
    cursor = nameEnd + extraLen + commentLen;

    if (name.includes("..") || name.startsWith("/")) {
      return { ok: false, reason: "Word document contains an unsafe archive path." };
    }
    if ((flags & 0x1) !== 0) {
      return { ok: false, reason: "Encrypted Word documents are not supported." };
    }
    if (name !== "word/document.xml") {
      continue;
    }
    if (uncompressedSize > MAX_DOCUMENT_XML_BYTES || compressedSize > bytes.byteLength) {
      return { ok: false, reason: "Word document text is too large to extract safely." };
    }
    if (localOffset + 30 > bytes.byteLength) {
      return { ok: false, reason: "File is not a valid Word .docx document." };
    }
    if (
      bytes[localOffset] !== 0x50 ||
      bytes[localOffset + 1] !== 0x4b ||
      bytes[localOffset + 2] !== 0x03 ||
      bytes[localOffset + 3] !== 0x04
    ) {
      return { ok: false, reason: "File is not a valid Word .docx document." };
    }

    const localNameLen = readU16(bytes, localOffset + 26);
    const localExtraLen = readU16(bytes, localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) {
      return { ok: false, reason: "File is not a valid Word .docx document." };
    }

    try {
      documentXml = await inflateEntry(method, bytes.subarray(dataStart, dataEnd), uncompressedSize);
    } catch {
      return { ok: false, reason: "Word document text could not be decompressed." };
    }
  }

  if (!documentXml) {
    return { ok: false, reason: "File is not a valid Word .docx document (missing document.xml)." };
  }
  if (documentXml.byteLength > MAX_DOCUMENT_XML_BYTES) {
    return { ok: false, reason: "Word document text is too large to extract safely." };
  }

  const xml = new TextDecoder("utf-8", { fatal: false }).decode(documentXml);
  const text = docxXmlToPlainText(xml);
  if (!text) {
    return { ok: false, reason: "Word document did not contain extractable text." };
  }
  if (text.length > MAX_EXTRACTED_TEXT_CHARS) {
    return { ok: false, reason: "Word document text is too large to extract safely." };
  }
  return { ok: true, text };
}

export function decodePlainTextDocument(bytes: Uint8Array): DocxTextResult {
  if (bytes.byteLength === 0) {
    return { ok: false, reason: "Uploaded text document is empty." };
  }
  for (const value of bytes.subarray(0, Math.min(bytes.byteLength, 4096))) {
    if (value === 0) {
      return { ok: false, reason: "Plain-text lab manuals must be UTF-8 text, not binary data." };
    }
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  } catch {
    return { ok: false, reason: "Plain-text lab manuals must be valid UTF-8." };
  }
  if (!text) {
    return { ok: false, reason: "Uploaded text document is empty." };
  }
  if (text.length > MAX_EXTRACTED_TEXT_CHARS) {
    return { ok: false, reason: "Text document is too large to extract safely." };
  }
  return { ok: true, text };
}
