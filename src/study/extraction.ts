import { parseStudy } from "./parseStudy";
import type { StudyPlan, StudyValidationError } from "./types";

// 4 MB cap verified at ~4 ms base64 CPU in workerd (well under Workers Free 10 ms CPU & 128 MB RAM limits)
export const MAX_PDF_UPLOAD_BYTES = 4 * 1024 * 1024;

export type CitationPageStatus = "valid" | "missing_or_invalid" | "out_of_range";

export interface ExtractionCitation {
  path: string;
  page: number | null;
  pageStatus: CitationPageStatus;
  rawPage?: string;
  excerpt: string;
}

export interface UncertainField {
  path: string;
  severity: "missing" | "uncertain";
  reason: string;
  suggestedAction: string;
}

export interface StudyExtractionResult {
  studyDraft: unknown;
  validStudy: StudyPlan | null;
  validationErrors: StudyValidationError[];
  citations: ExtractionCitation[];
  uncertainFields: UncertainField[];
  warnings: string[];
  sourceLabel: string;
  sourcePageCount: number | null;
  isMockedDemo?: boolean;
}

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

/**
 * Lightweight best-effort page counter for uncompressed/standard PDF page dictionaries.
 * Matches "/Type /Page" (excluding "/Type /Pages"). Returns null if no page markers are visible.
 */
export function estimatePdfPageCount(bytes: Uint8Array): number | null {
  try {
    const text = new TextDecoder("latin1").decode(bytes);
    const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
    if (matches && matches.length > 0) {
      return matches.length;
    }
  } catch {
    // ignore decode issues
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeCitations(
  raw: unknown,
  sourcePageCount: number | null
): { citations: ExtractionCitation[]; invalidCount: number; outOfRangeCount: number } {
  if (!Array.isArray(raw)) {
    return { citations: [], invalidCount: 0, outOfRangeCount: 0 };
  }
  const out: ExtractionCitation[] = [];
  let invalidCount = 0;
  let outOfRangeCount = 0;

  for (const item of raw.slice(0, 100)) {
    if (!isRecord(item)) continue;
    const path = typeof item.path === "string" ? item.path.trim().slice(0, 160) : "";
    const excerpt = typeof item.excerpt === "string" ? item.excerpt.trim().slice(0, 300) : "";
    if (!path || !excerpt) continue;

    const rawPageVal = item.page;
    let page: number | null = null;
    let pageStatus: CitationPageStatus = "valid";
    let rawPage: string | undefined;

    if (
      typeof rawPageVal === "number" &&
      Number.isInteger(rawPageVal) &&
      rawPageVal >= 1
    ) {
      page = rawPageVal;
      if (sourcePageCount !== null && page > sourcePageCount) {
        pageStatus = "out_of_range";
        outOfRangeCount++;
      }
    } else {
      page = null;
      pageStatus = "missing_or_invalid";
      rawPage = rawPageVal === undefined ? "missing" : String(rawPageVal);
      invalidCount++;
    }

    out.push({ path, page, pageStatus, rawPage, excerpt });
  }

  return { citations: out, invalidCount, outOfRangeCount };
}

function sanitizeUncertainFields(raw: unknown): UncertainField[] {
  if (!Array.isArray(raw)) return [];
  const out: UncertainField[] = [];
  for (const item of raw.slice(0, 100)) {
    if (!isRecord(item)) continue;
    const path = typeof item.path === "string" ? item.path.trim().slice(0, 160) : "";
    const severity = item.severity === "missing" ? "missing" : "uncertain";
    const reason = typeof item.reason === "string" ? item.reason.trim().slice(0, 300) : "";
    const suggestedAction =
      typeof item.suggestedAction === "string"
        ? item.suggestedAction.trim().slice(0, 240)
        : "Review against the lab manual before running the simulation.";
    if (path && reason) {
      out.push({ path, severity, reason, suggestedAction });
    }
  }
  return out;
}

/**
 * Validates raw model or worker JSON output through the shared parseStudy() boundary.
 * Flags missing citations, invalid citation page values, and out-of-range page numbers.
 */
export function normalizeExtractionPayload(
  rawPayload: unknown,
  sourceLabel: string,
  isMockedDemo = false,
  explicitPageCount: number | null = null
): StudyExtractionResult {
  if (!isRecord(rawPayload)) {
    return {
      studyDraft: {},
      validStudy: null,
      validationErrors: [{ path: "$", message: "Extraction response was not a JSON object." }],
      citations: [],
      uncertainFields: [],
      warnings: ["The extraction response could not be parsed into a study plan."],
      sourceLabel,
      sourcePageCount: explicitPageCount,
      isMockedDemo,
    };
  }

  const sourcePageCount =
    explicitPageCount ??
    (typeof rawPayload.sourcePageCount === "number" &&
    Number.isInteger(rawPayload.sourcePageCount) &&
    rawPayload.sourcePageCount >= 1
      ? rawPayload.sourcePageCount
      : null);

  const studyDraft = "study" in rawPayload ? rawPayload.study : rawPayload.studyDraft ?? {};
  const parsed = parseStudy(studyDraft);
  const warnings = Array.isArray(rawPayload.warnings)
    ? rawPayload.warnings
        .filter((w): w is string => typeof w === "string" && w.trim().length > 0)
        .slice(0, 20)
    : [];

  const { citations, invalidCount, outOfRangeCount } = sanitizeCitations(
    rawPayload.citations,
    sourcePageCount
  );
  const uncertainFields = sanitizeUncertainFields(rawPayload.uncertainFields);

  if (citations.length === 0) {
    warnings.push(
      "No source page citations were provided with this extraction. Verify extracted values against the original PDF before approving."
    );
    uncertainFields.push({
      path: "citations",
      severity: "missing",
      reason: "The extraction did not include any source page citations.",
      suggestedAction: "Manually verify visits, tube codes, and routing against the source lab manual.",
    });
  }

  if (invalidCount > 0) {
    warnings.push(
      `${invalidCount} citation${invalidCount === 1 ? "" : "s"} had a missing or invalid page number and could not be verified.`
    );
    uncertainFields.push({
      path: "citations.page",
      severity: "uncertain",
      reason: `${invalidCount} citation${invalidCount === 1 ? "" : "s"} returned a non-integer or invalid page number.`,
      suggestedAction: "Verify the cited excerpts directly in the PDF before approving.",
    });
  }

  if (outOfRangeCount > 0 && sourcePageCount !== null) {
    warnings.push(
      `${outOfRangeCount} citation${outOfRangeCount === 1 ? "" : "s"} referenced a page beyond the detected ${sourcePageCount}-page PDF.`
    );
    uncertainFields.push({
      path: "citations.page",
      severity: "uncertain",
      reason: `${outOfRangeCount} citation${outOfRangeCount === 1 ? "" : "s"} exceeded the detected PDF page count (${sourcePageCount}).`,
      suggestedAction: "Check the actual page numbers in the PDF and confirm extracted values.",
    });
  }

  return {
    studyDraft,
    validStudy: parsed.ok ? parsed.study : null,
    validationErrors: parsed.ok ? [] : parsed.errors,
    citations,
    uncertainFields,
    warnings,
    sourceLabel,
    sourcePageCount,
    isMockedDemo,
  };
}
