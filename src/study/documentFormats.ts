/** Shared lab-manual upload limits and format detection (no React). */

export const MAX_DOCUMENT_UPLOAD_BYTES = 4 * 1024 * 1024;

export const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export type StudyDocumentKind = "pdf" | "docx" | "txt";

export const STUDY_DOCUMENT_ACCEPT =
  ".pdf,application/pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.txt,text/plain";

export function isPdfMagicBytes(bytes: Uint8Array): boolean {
  // "%PDF-" in ASCII: 0x25 0x50 0x44 0x46 0x2D
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

export function isZipMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

function extensionOf(filename: string): string {
  const trimmed = filename.trim().toLowerCase();
  const dot = trimmed.lastIndexOf(".");
  return dot >= 0 ? trimmed.slice(dot) : "";
}

function trimIncompleteUtf8(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 0) return bytes;
  let index = bytes.length - 1;
  let continuationCount = 0;
  while (index >= 0 && (bytes[index]! & 0xc0) === 0x80) {
    continuationCount += 1;
    index -= 1;
  }
  if (index < 0) return bytes.subarray(0, 0);

  const lead = bytes[index]!;
  let needed = 1;
  if ((lead & 0x80) === 0) needed = 1;
  else if ((lead & 0xe0) === 0xc0) needed = 2;
  else if ((lead & 0xf0) === 0xe0) needed = 3;
  else if ((lead & 0xf8) === 0xf0) needed = 4;
  else return bytes.subarray(0, index);

  if (1 + continuationCount < needed) {
    return bytes.subarray(0, index);
  }
  return bytes;
}

function looksLikeUtf8Text(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  const sample = trimIncompleteUtf8(bytes.subarray(0, Math.min(bytes.length, 4096)));
  if (sample.length === 0) return false;
  for (const value of sample) {
    if (value === 0) return false;
  }
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(sample);
    return decoded.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * Detect a supported lab-manual format from magic bytes, then filename/MIME.
 * ZIP containers are treated as DOCX candidates; the server still requires
 * `word/document.xml` before extraction.
 */
export function detectStudyDocumentKind(
  bytes: Uint8Array,
  filename = "",
  mimeType = ""
): StudyDocumentKind | null {
  if (isPdfMagicBytes(bytes)) return "pdf";
  if (isZipMagicBytes(bytes)) return "docx";

  const ext = extensionOf(filename);
  const mime = mimeType.trim().toLowerCase();
  if ((ext === ".txt" || mime === "text/plain") && looksLikeUtf8Text(bytes)) {
    return "txt";
  }
  return null;
}

export function studyDocumentKindLabel(kind: StudyDocumentKind): string {
  if (kind === "pdf") return "PDF";
  if (kind === "docx") return "Word document";
  return "plain-text document";
}
