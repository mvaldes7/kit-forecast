import { parseStudy } from "./parseStudy";
import type { StudyPlan, StudyValidationError } from "./types";

export const MAX_PDF_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export interface ExtractionCitation {
  path: string;
  page: number;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeCitations(raw: unknown): ExtractionCitation[] {
  if (!Array.isArray(raw)) return [];
  const out: ExtractionCitation[] = [];
  for (const item of raw.slice(0, 100)) {
    if (!isRecord(item)) continue;
    const path = typeof item.path === "string" ? item.path.trim().slice(0, 160) : "";
    const page =
      typeof item.page === "number" && Number.isInteger(item.page) && item.page >= 1
        ? item.page
        : 1;
    const excerpt = typeof item.excerpt === "string" ? item.excerpt.trim().slice(0, 300) : "";
    if (path && excerpt) {
      out.push({ path, page, excerpt });
    }
  }
  return out;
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
 */
export function normalizeExtractionPayload(
  rawPayload: unknown,
  sourceLabel: string,
  isMockedDemo = false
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
      isMockedDemo,
    };
  }

  const studyDraft = "study" in rawPayload ? rawPayload.study : rawPayload.studyDraft ?? {};
  const parsed = parseStudy(studyDraft);
  const warnings = Array.isArray(rawPayload.warnings)
    ? rawPayload.warnings
        .filter((w): w is string => typeof w === "string" && w.trim().length > 0)
        .slice(0, 20)
    : [];

  return {
    studyDraft,
    validStudy: parsed.ok ? parsed.study : null,
    validationErrors: parsed.ok ? [] : parsed.errors,
    citations: sanitizeCitations(rawPayload.citations),
    uncertainFields: sanitizeUncertainFields(rawPayload.uncertainFields),
    warnings,
    sourceLabel,
    isMockedDemo,
  };
}
