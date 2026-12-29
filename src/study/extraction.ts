import {
  MAX_DOCUMENT_UPLOAD_BYTES,
  isPdfMagicBytes,
  type StudyDocumentKind,
} from "./documentFormats.js";
import {
  applyPopulationExtractionNormalization,
  CITATION_EXCERPT_MAX,
  FLAG_ACTION_MAX,
  FLAG_REASON_MAX,
  mergeCitationInputs,
  pushUniqueFlag,
  pushUniqueWarning,
  unresolvedCitationsFromDraft,
} from "./extractionPopulations.js";
import { parseStudy } from "./parseStudy.js";
import type { StudyPlan, StudyValidationError } from "./types.js";

// 4 MB cap verified at ~4 ms base64 CPU in workerd (well under Workers Free 10 ms CPU & 128 MB RAM limits)
export const MAX_PDF_UPLOAD_BYTES = MAX_DOCUMENT_UPLOAD_BYTES;
export { isPdfMagicBytes, MAX_DOCUMENT_UPLOAD_BYTES };
export type { StudyDocumentKind };

export type CitationPageStatus =
  | "valid"
  | "missing_or_invalid"
  | "out_of_range"
  | "unverified_page_count";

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

/**
 * Best-effort page counter for PDF page dictionaries.
 * Checks uncompressed "/Type /Page" dictionaries first, then "/Type /Pages ... /Count N".
 * Returns null if page structure is inside compressed object streams and cannot be verified.
 */
export function estimatePdfPageCount(bytes: Uint8Array): number | null {
  try {
    const text = new TextDecoder("latin1").decode(bytes);
    const pageMatches = text.match(/\/Type\s*\/Page\b(?!s)/g);
    if (pageMatches && pageMatches.length > 0) {
      return pageMatches.length;
    }
    const pagesDictMatches = text.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,200}?\/Count\s+(\d+)/g);
    let maxCount = 0;
    for (const m of pagesDictMatches) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > maxCount) {
        maxCount = n;
      }
    }
    if (maxCount > 0) {
      return maxCount;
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
  sourcePageCount: number | null,
  sourceKind: StudyDocumentKind = "pdf"
): {
  citations: ExtractionCitation[];
  invalidCount: number;
  outOfRangeCount: number;
  unverifiedPageCount: number;
} {
  if (!Array.isArray(raw)) {
    return { citations: [], invalidCount: 0, outOfRangeCount: 0, unverifiedPageCount: 0 };
  }
  const out: ExtractionCitation[] = [];
  let invalidCount = 0;
  let outOfRangeCount = 0;
  let unverifiedPageCount = 0;

  for (const item of raw.slice(0, 100)) {
    if (!isRecord(item)) continue;
    const path = typeof item.path === "string" ? item.path.trim().slice(0, 160) : "";
    const excerpt =
      typeof item.excerpt === "string" ? item.excerpt.trim().slice(0, CITATION_EXCERPT_MAX) : "";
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
      if (sourceKind !== "pdf" || sourcePageCount === null) {
        pageStatus = "unverified_page_count";
        unverifiedPageCount++;
      } else if (page > sourcePageCount) {
        pageStatus = "out_of_range";
        outOfRangeCount++;
      }
    } else if (sourceKind !== "pdf") {
      page = null;
      pageStatus = "valid";
    } else {
      page = null;
      pageStatus = "missing_or_invalid";
      rawPage =
        typeof item.rawPage === "string"
          ? item.rawPage
          : rawPageVal === undefined
            ? "missing"
            : String(rawPageVal);
      invalidCount++;
    }

    out.push({ path, page, pageStatus, rawPage, excerpt });
  }

  return { citations: out, invalidCount, outOfRangeCount, unverifiedPageCount };
}

function sanitizeUncertainFields(raw: unknown): UncertainField[] {
  if (!Array.isArray(raw)) return [];
  const out: UncertainField[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, 100)) {
    if (!isRecord(item)) continue;
    const path = typeof item.path === "string" ? item.path.trim().slice(0, 160) : "";
    const severity = item.severity === "missing" ? "missing" : "uncertain";
    const reason =
      typeof item.reason === "string" ? item.reason.trim().slice(0, FLAG_REASON_MAX) : "";
    const suggestedAction =
      typeof item.suggestedAction === "string"
        ? item.suggestedAction.trim().slice(0, FLAG_ACTION_MAX)
        : "Review against the lab manual before running the simulation.";
    if (path && reason) {
      const key = `${path}::${severity}::${reason}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ path, severity, reason, suggestedAction });
      }
    }
  }
  return out;
}

/**
 * Validates raw model or worker JSON output through the shared parseStudy() boundary.
 * Idempotent: deduplicates warnings and uncertain flags when run on both Worker and frontend.
 * Flags missing citations, invalid citation page values, out-of-range page numbers,
 * unverified page counts (e.g. compressed PDF object streams), and schemaVersion 2
 * population/applicability issues (never rewritten as shared).
 */
export function normalizeExtractionPayload(
  rawPayload: unknown,
  sourceLabel: string,
  isMockedDemo = false,
  explicitPageCount: number | null = null,
  sourceKind: StudyDocumentKind = "pdf"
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
  const warnings: string[] = [];
  if (Array.isArray(rawPayload.warnings)) {
    for (const w of rawPayload.warnings) {
      if (typeof w === "string" && w.trim().length > 0 && warnings.length < 20) {
        pushUniqueWarning(warnings, w.trim());
      }
    }
  }

  const { citations, invalidCount, outOfRangeCount, unverifiedPageCount } = sanitizeCitations(
    mergeCitationInputs(rawPayload.citations, unresolvedCitationsFromDraft(studyDraft)),
    sourcePageCount,
    sourceKind
  );
  const uncertainFields = sanitizeUncertainFields(rawPayload.uncertainFields);

  const sourceNoun = sourceKind === "pdf" ? "PDF" : "source document";

  if (citations.length === 0) {
    pushUniqueWarning(
      warnings,
      `No source citations were provided with this extraction. Verify extracted values against the original ${sourceNoun} before approving.`
    );
    pushUniqueFlag(uncertainFields, {
      path: "citations",
      severity: "missing",
      reason: "The extraction did not include any source citations.",
      suggestedAction: "Manually verify visits, tube codes, and routing against the source lab manual.",
    });
  }

  if (sourceKind === "pdf" && invalidCount > 0) {
    pushUniqueWarning(
      warnings,
      `${invalidCount} citation${invalidCount === 1 ? "" : "s"} had a missing or invalid page number and could not be verified.`
    );
    pushUniqueFlag(uncertainFields, {
      path: "citations.page",
      severity: "uncertain",
      reason: `${invalidCount} citation${invalidCount === 1 ? "" : "s"} returned a non-integer or invalid page number.`,
      suggestedAction: "Verify the cited excerpts directly in the PDF before approving.",
    });
  }

  if (sourceKind === "pdf" && outOfRangeCount > 0 && sourcePageCount !== null) {
    pushUniqueWarning(
      warnings,
      `${outOfRangeCount} citation${outOfRangeCount === 1 ? "" : "s"} referenced a page beyond the detected ${sourcePageCount}-page PDF.`
    );
    pushUniqueFlag(uncertainFields, {
      path: "citations.page",
      severity: "uncertain",
      reason: `${outOfRangeCount} citation${outOfRangeCount === 1 ? "" : "s"} exceeded the detected PDF page count (${sourcePageCount}).`,
      suggestedAction: "Check the actual page numbers in the PDF and confirm extracted values.",
    });
  }

  if (sourceKind === "pdf" && unverifiedPageCount > 0 && sourcePageCount === null) {
    pushUniqueWarning(
      warnings,
      "PDF page count could not be determined (for example, compressed object streams). Cited page numbers were not checked against the PDF length."
    );
    pushUniqueFlag(uncertainFields, {
      path: "citations.page",
      severity: "uncertain",
      reason:
        "PDF page count could not be verified, so cited page numbers could not be checked for out-of-range pages.",
      suggestedAction: "Confirm the cited page numbers exist in your source PDF before approving.",
    });
  }

  if (sourceKind !== "pdf") {
    pushUniqueWarning(
      warnings,
      "Page numbers are not verified for Word or plain-text lab manuals. Check the cited excerpts against the source document before approving."
    );
  }

  const { validStudy, validationErrors } = applyPopulationExtractionNormalization(
    studyDraft,
    parsed,
    citations,
    uncertainFields,
    warnings
  );

  return {
    studyDraft,
    validStudy,
    validationErrors,
    citations,
    uncertainFields,
    warnings,
    sourceLabel,
    sourcePageCount,
    isMockedDemo,
  };
}
