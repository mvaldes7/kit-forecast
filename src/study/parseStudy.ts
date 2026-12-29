import { mapStudyPlanV1ToV2, type StudyPlanV2 } from "./schemaV2.js";
import {
  checkSafeIdentifier,
  checkUnknownKeys,
  isRecord,
  parseCommonStudyIdentity,
  parseDefaultAssumptions,
  parseDefaultEnrollment,
  parseDestinations,
  parseTubeTypes,
  parseVisitCollectionSpec,
  readNonEmptyString,
} from "./parseHelpers.js";
import { parseStudyV2, RUNTIME_V1_ONLY_MESSAGE } from "./parseStudyV2.js";
import {
  MAX_STUDY_UPLOAD_BYTES,
  type ParseStudyResult,
  type StudyPlan,
  type StudyValidationError,
  type VisitCollectionSpec,
  type VisitSpec,
} from "./types.js";

export { isValidIsoDate } from "./parseHelpers.js";
export { RUNTIME_V1_ONLY_MESSAGE } from "./parseStudyV2.js";

const ROOT_KEYS_V1 = new Set([
  "schemaVersion",
  "studyCode",
  "title",
  "isFictional",
  "description",
  "centralLabName",
  "destinations",
  "tubeTypes",
  "visits",
  "defaultEnrollment",
  "defaultAssumptions",
]);

const VISIT_KEYS = new Set(["id", "name", "dayOffset", "isScreening", "collections"]);

/**
 * Shared validation boundary for all study plans:
 * bundled fictional study, user JSON uploads, in-app JSON edits,
 * and AI lab-manual extraction.
 *
 * schemaVersion 1 returns StudyPlan. schemaVersion 2 returns StudyPlanV2.
 * Runtime forecast and Review still require v1 via asStudyPlanV1().
 * Extraction (M8-3) accepts v2 drafts and keeps them in studyDraft.
 */
export function parseStudy(input: unknown): ParseStudyResult {
  if (!isRecord(input)) {
    return {
      ok: false,
      errors: [{ path: "$", message: "Study file must be a JSON object." }],
    };
  }

  if (input.schemaVersion === 2) {
    return parseStudyV2(input);
  }

  return parseStudyV1(input);
}

function parseStudyV1(input: Record<string, unknown>): ParseStudyResult {
  const errors: StudyValidationError[] = [];

  checkUnknownKeys(input, ROOT_KEYS_V1, "", errors);

  if (input.schemaVersion !== 1) {
    errors.push({
      path: "schemaVersion",
      message: "Must be 1 or 2.",
    });
  }

  const identity = parseCommonStudyIdentity(input, errors);
  const { destinations, destIds } = parseDestinations(input.destinations, errors);
  const { tubeTypes, tubeCodes } = parseTubeTypes(input.tubeTypes, errors);
  const visits = parseVisits(input.visits, tubeCodes, destIds, errors);
  const defaultEnrollment = parseDefaultEnrollment(input.defaultEnrollment, errors);
  const defaultAssumptions = parseDefaultAssumptions(
    input.defaultAssumptions,
    tubeCodes,
    errors
  );

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    schemaVersion: 1,
    study: {
      schemaVersion: 1,
      studyCode: identity.studyCode,
      title: identity.title,
      isFictional: input.isFictional as boolean,
      description: identity.description,
      centralLabName: identity.centralLabName,
      destinations,
      tubeTypes,
      visits,
      defaultEnrollment,
      defaultAssumptions,
    },
  };
}

function parseVisits(
  value: unknown,
  tubeCodes: Set<string>,
  destIds: Set<string>,
  errors: StudyValidationError[]
): VisitSpec[] {
  const visits: VisitSpec[] = [];
  const visitIds = new Set<string>();
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({
      path: "visits",
      message: "Must be a non-empty array of visits.",
    });
    return visits;
  }
  if (value.length > 60) {
    errors.push({
      path: "visits",
      message: "At most 60 visits are supported.",
    });
    return visits;
  }

  value.forEach((item, vIdx) => {
    const vp = `visits[${vIdx}]`;
    if (!isRecord(item)) {
      errors.push({ path: vp, message: "Visit must be an object." });
      return;
    }
    checkUnknownKeys(item, VISIT_KEYS, vp, errors);
    const id = readNonEmptyString(item, "id", `${vp}.id`, errors, 40);
    if (id) {
      checkSafeIdentifier(id, `${vp}.id`, errors);
      if (visitIds.has(id)) {
        errors.push({ path: `${vp}.id`, message: `Duplicate visit id "${id}".` });
      }
      visitIds.add(id);
    }
    const name = readNonEmptyString(item, "name", `${vp}.name`, errors, 100);
    const dayOffset = item.dayOffset;
    if (
      typeof dayOffset !== "number" ||
      !Number.isInteger(dayOffset) ||
      dayOffset < -180 ||
      dayOffset > 1825
    ) {
      errors.push({
        path: `${vp}.dayOffset`,
        message: "Must be an integer day offset between -180 and 1825.",
      });
    }
    if (item.isScreening !== undefined && typeof item.isScreening !== "boolean") {
      errors.push({
        path: `${vp}.isScreening`,
        message: "Must be a boolean when provided.",
      });
    }

    const collections: VisitCollectionSpec[] = [];
    if (!Array.isArray(item.collections) || item.collections.length === 0) {
      errors.push({
        path: `${vp}.collections`,
        message: "Each visit must have at least one sample collection.",
      });
    } else if (item.collections.length > 30) {
      errors.push({
        path: `${vp}.collections`,
        message: "At most 30 collection entries per visit are supported.",
      });
    } else {
      item.collections.forEach((col, cIdx) => {
        const cp = `${vp}.collections[${cIdx}]`;
        if (!isRecord(col)) {
          errors.push({ path: cp, message: "Collection entry must be an object." });
          return;
        }
        collections.push(parseVisitCollectionSpec(col, cp, tubeCodes, destIds, errors));
      });
    }

    visits.push({
      id,
      name,
      dayOffset: typeof dayOffset === "number" ? dayOffset : 0,
      isScreening:
        typeof item.isScreening === "boolean"
          ? item.isScreening
          : typeof dayOffset === "number" && dayOffset < 0,
      collections,
    });
  });

  return visits;
}

export function parseStudyJsonText(rawText: string): ParseStudyResult {
  const bytes = new TextEncoder().encode(rawText).byteLength;
  if (bytes > MAX_STUDY_UPLOAD_BYTES) {
    return {
      ok: false,
      errors: [
        {
          path: "$",
          message: `Study JSON exceeds the ${Math.round(MAX_STUDY_UPLOAD_BYTES / 1024)} KB size limit.`,
        },
      ],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      errors: [
        {
          path: "$",
          message:
            "The JSON could not be parsed. Check for missing commas, quotes, or closing brackets.",
        },
      ],
    };
  }

  return parseStudy(parsed);
}

/**
 * Runtime consumers (forecast, Review gate, JSON upload into the simulator)
 * still require schemaVersion 1. Valid v2 JSON is reported as a field-path
 * error instead of being loaded into the v1 engine. Extraction may return a
 * v2 studyDraft; validStudy stays null until the population-aware engine.
 */
export function asStudyPlanV1(
  result: ParseStudyResult
): { ok: true; study: StudyPlan } | { ok: false; errors: StudyValidationError[] } {
  if (!result.ok) return result;
  if (result.schemaVersion === 1) {
    return { ok: true, study: result.study };
  }
  return {
    ok: false,
    errors: [{ path: "schemaVersion", message: RUNTIME_V1_ONLY_MESSAGE }],
  };
}

/** Deterministic in-memory v2 view of a parsed v1 or authored v2 study. */
export function normalizeParsedStudyToV2(
  result: ParseStudyResult
): { ok: true; study: StudyPlanV2 } | { ok: false; errors: StudyValidationError[] } {
  if (!result.ok) return result;
  if (result.schemaVersion === 2) {
    return { ok: true, study: result.study };
  }
  return { ok: true, study: mapStudyPlanV1ToV2(result.study) };
}

/**
 * Extension point for future AI lab-manual / protocol extraction (ROADMAP M6-1 / M6-2).
 * Extracted drafts will still pass through parseStudy() and require user review before running.
 */
export interface StudyImportAdapter {
  id: string;
  label: string;
  extractDraft(sourceText: string): Promise<{
    draft: unknown;
    citations: Array<{ path: string; page: number; excerpt: string }>;
  }>;
}
