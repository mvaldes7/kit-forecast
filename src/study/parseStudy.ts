import {
  DEFAULT_INBOUND_TRANSIT_HOURS,
  DEFAULT_OUTBOUND_TRANSIT_HOURS,
  DEFAULT_PROCESSING_HOURS,
  DEFAULT_SITE_HOLD_HOURS,
  MAX_DWELL_HOURS,
  MAX_STUDY_UPLOAD_BYTES,
  TUBE_LOSS_OVERRIDE_STAGES,
  type AliquotSpec,
  type DestinationSpec,
  type EnrollmentParams,
  type LossAssumptions,
  type ParseStudyResult,
  type StorageCondition,
  type StudyValidationError,
  type TubeLossOverride,
  type TubeRouting,
  type TubeTypeSpec,
  type VisitCollectionSpec,
  type VisitSpec,
} from "./types.js";

const VALID_STORAGE: ReadonlySet<string> = new Set<StorageCondition>([
  "ambient",
  "refrigerated",
  "frozen_20",
  "ultra_low_80",
]);

const RESERVED_ID_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function checkSafeIdentifier(
  value: string,
  path: string,
  errors: StudyValidationError[]
): void {
  if (RESERVED_ID_KEYS.has(value)) {
    errors.push({
      path,
      message: `Identifier "${value}" is reserved and not allowed.`,
    });
  }
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const ROOT_KEYS = new Set([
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

const DEST_KEYS = new Set(["id", "name", "shortName", "role", "location"]);
const TUBE_KEYS = new Set([
  "code",
  "label",
  "volumeMl",
  "matrix",
  "defaultStorage",
  "defaultStabilityHours",
]);
const VISIT_KEYS = new Set(["id", "name", "dayOffset", "isScreening", "collections"]);
const COLLECTION_KEYS = new Set([
  "tubeCode",
  "tubesPerVisit",
  "storageCondition",
  "stabilityHours",
  "routing",
]);
const ALIQUOT_KEYS = new Set([
  "id",
  "label",
  "destinationId",
  "volumeMl",
  "storageOverride",
  "stabilityHoursOverride",
]);
const ENROLLMENT_KEYS = new Set([
  "subjectCount",
  "siteCount",
  "startDate",
  "enrollmentWeeks",
  "screeningFailureRate",
  "dropoutRate",
]);
const ASSUMPTION_KEYS = new Set([
  "seed",
  "iterations",
  "missedCollection",
  "improperStorage",
  "transitLoss",
  "destruction",
  "stabilityExpiry",
  "siteHoldHours",
  "inboundTransitHours",
  "processingHours",
  "outboundTransitHours",
  "tubeLossOverrides",
]);
const TUBE_LOSS_OVERRIDE_KEYS = new Set<string>(TUBE_LOSS_OVERRIDE_STAGES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTubeLossOverrides(
  value: unknown,
  tubeCodes: Set<string>,
  errors: StudyValidationError[]
): Record<string, TubeLossOverride> | undefined {
  const path = "defaultAssumptions.tubeLossOverrides";
  if (!isRecord(value)) {
    errors.push({
      path,
      message: "Must be an object keyed by tube code when provided.",
    });
    return undefined;
  }

  const keys = Object.keys(value);
  if (keys.length > 30) {
    errors.push({
      path,
      message: "At most 30 tube-code override entries are supported.",
    });
  }

  const parsed: Record<string, TubeLossOverride> = {};
  for (const tubeCode of keys) {
    const entryPath = `${path}.${tubeCode}`;
    checkSafeIdentifier(tubeCode, entryPath, errors);
    if (!tubeCodes.has(tubeCode)) {
      errors.push({
        path: entryPath,
        message: `Unknown tubeCode "${tubeCode}" (not defined in tubeTypes).`,
      });
    }
    const entry = value[tubeCode];
    if (!isRecord(entry)) {
      errors.push({
        path: entryPath,
        message: "Tube-code override must be an object.",
      });
      continue;
    }
    checkUnknownKeys(entry, TUBE_LOSS_OVERRIDE_KEYS, entryPath, errors);
    const override: TubeLossOverride = {};
    for (const stage of TUBE_LOSS_OVERRIDE_STAGES) {
      if (!(stage in entry)) continue;
      override[stage] = readProbability(entry, stage, `${entryPath}.${stage}`, errors);
    }
    if (Object.keys(override).length > 0) {
      parsed[tubeCode] = override;
    }
  }

  return Object.keys(parsed).length > 0 ? parsed : undefined;
}

function checkUnknownKeys(
  obj: Record<string, unknown>,
  allowed: Set<string>,
  basePath: string,
  errors: StudyValidationError[]
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      const path = basePath ? `${basePath}.${key}` : key;
      errors.push({ path, message: `Unknown field "${key}" is not allowed.` });
    }
  }
}

function readNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  errors: StudyValidationError[],
  maxLength = 240
): string {
  const val = obj[key];
  if (typeof val !== "string" || val.trim().length === 0) {
    errors.push({ path, message: "Must be a non-empty string." });
    return "";
  }
  if (val.length > maxLength) {
    errors.push({ path, message: `Must be at most ${maxLength} characters.` });
  }
  return val.trim();
}

function readPositiveNumber(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  errors: StudyValidationError[],
  max = 100_000
): number {
  const val = obj[key];
  if (typeof val !== "number" || !Number.isFinite(val) || val <= 0 || val > max) {
    errors.push({ path, message: `Must be a number between 0 and ${max} (exclusive of 0).` });
    return 1;
  }
  return val;
}

function readPositiveInt(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  errors: StudyValidationError[],
  max = 1000
): number {
  const val = obj[key];
  if (typeof val !== "number" || !Number.isInteger(val) || val < 1 || val > max) {
    errors.push({ path, message: `Must be an integer between 1 and ${max}.` });
    return 1;
  }
  return val;
}

function readNonNegativeNumber(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  errors: StudyValidationError[],
  max: number,
  fallback: number
): number {
  if (!(key in obj)) return fallback;
  const val = obj[key];
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > max) {
    errors.push({ path, message: `Must be a number between 0 and ${max}.` });
    return fallback;
  }
  return val;
}

function readOptionalProbability(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  errors: StudyValidationError[],
  fallback = 0
): number {
  if (!(key in obj)) return fallback;
  return readProbability(obj, key, path, errors);
}

function readProbability(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  errors: StudyValidationError[],
  max = 1
): number {
  const val = obj[key];
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > max) {
    errors.push({ path, message: `Must be a probability between 0 and ${max}.` });
    return 0;
  }
  return val;
}

function readStorage(
  val: unknown,
  path: string,
  errors: StudyValidationError[]
): StorageCondition {
  if (typeof val !== "string" || !VALID_STORAGE.has(val)) {
    errors.push({
      path,
      message: 'Must be one of "ambient", "refrigerated", "frozen_20", or "ultra_low_80".',
    });
    return "ambient";
  }
  return val as StorageCondition;
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (y < 1900 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Shared validation boundary for all study plans:
 * bundled fictional study, user JSON uploads, in-app JSON edits,
 * and future AI lab-manual extraction (M6-1 / M6-2).
 */
export function parseStudy(input: unknown): ParseStudyResult {
  const errors: StudyValidationError[] = [];

  if (!isRecord(input)) {
    return {
      ok: false,
      errors: [{ path: "$", message: "Study file must be a JSON object." }],
    };
  }

  checkUnknownKeys(input, ROOT_KEYS, "", errors);

  if (input.schemaVersion !== 1) {
    errors.push({
      path: "schemaVersion",
      message: "Must be 1 (schemaVersion: 1).",
    });
  }

  const studyCode = readNonEmptyString(input, "studyCode", "studyCode", errors, 60);
  const title = readNonEmptyString(input, "title", "title", errors, 160);
  const description = readNonEmptyString(input, "description", "description", errors, 1000);
  const centralLabName = readNonEmptyString(
    input,
    "centralLabName",
    "centralLabName",
    errors,
    120
  );

  if (typeof input.isFictional !== "boolean") {
    errors.push({ path: "isFictional", message: "Must be a boolean." });
  }

  // Destinations
  const destinations: DestinationSpec[] = [];
  const destIds = new Set<string>();
  if (!Array.isArray(input.destinations) || input.destinations.length === 0) {
    errors.push({
      path: "destinations",
      message: "Must be a non-empty array of destinations.",
    });
  } else if (input.destinations.length > 30) {
    errors.push({
      path: "destinations",
      message: "At most 30 destinations are supported.",
    });
  } else {
    input.destinations.forEach((item, idx) => {
      const p = `destinations[${idx}]`;
      if (!isRecord(item)) {
        errors.push({ path: p, message: "Destination must be an object." });
        return;
      }
      checkUnknownKeys(item, DEST_KEYS, p, errors);
      const id = readNonEmptyString(item, "id", `${p}.id`, errors, 60);
      if (id) {
        checkSafeIdentifier(id, `${p}.id`, errors);
        if (destIds.has(id)) {
          errors.push({ path: `${p}.id`, message: `Duplicate destination id "${id}".` });
        }
        destIds.add(id);
      }
      destinations.push({
        id,
        name: readNonEmptyString(item, "name", `${p}.name`, errors, 120),
        shortName: readNonEmptyString(item, "shortName", `${p}.shortName`, errors, 40),
        role: readNonEmptyString(item, "role", `${p}.role`, errors, 120),
        location: readNonEmptyString(item, "location", `${p}.location`, errors, 120),
      });
    });
  }

  // Tube types
  const tubeTypes: TubeTypeSpec[] = [];
  const tubeCodes = new Set<string>();
  if (!Array.isArray(input.tubeTypes) || input.tubeTypes.length === 0) {
    errors.push({
      path: "tubeTypes",
      message: "Must be a non-empty array of tube types.",
    });
  } else if (input.tubeTypes.length > 30) {
    errors.push({
      path: "tubeTypes",
      message: "At most 30 tube types are supported.",
    });
  } else {
    input.tubeTypes.forEach((item, idx) => {
      const p = `tubeTypes[${idx}]`;
      if (!isRecord(item)) {
        errors.push({ path: p, message: "Tube type must be an object." });
        return;
      }
      checkUnknownKeys(item, TUBE_KEYS, p, errors);
      const code = readNonEmptyString(item, "code", `${p}.code`, errors, 40);
      if (code) {
        checkSafeIdentifier(code, `${p}.code`, errors);
        if (tubeCodes.has(code)) {
          errors.push({ path: `${p}.code`, message: `Duplicate tube code "${code}".` });
        }
        tubeCodes.add(code);
      }
      tubeTypes.push({
        code,
        label: readNonEmptyString(item, "label", `${p}.label`, errors, 120),
        volumeMl: readPositiveNumber(item, "volumeMl", `${p}.volumeMl`, errors, 500),
        matrix: readNonEmptyString(item, "matrix", `${p}.matrix`, errors, 80),
        defaultStorage: readStorage(item.defaultStorage, `${p}.defaultStorage`, errors),
        defaultStabilityHours: readPositiveNumber(
          item,
          "defaultStabilityHours",
          `${p}.defaultStabilityHours`,
          errors,
          87_600
        ),
      });
    });
  }

  // Visits
  const visits: VisitSpec[] = [];
  const visitIds = new Set<string>();
  if (!Array.isArray(input.visits) || input.visits.length === 0) {
    errors.push({
      path: "visits",
      message: "Must be a non-empty array of visits.",
    });
  } else if (input.visits.length > 60) {
    errors.push({
      path: "visits",
      message: "At most 60 visits are supported.",
    });
  } else {
    input.visits.forEach((item, vIdx) => {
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
          checkUnknownKeys(col, COLLECTION_KEYS, cp, errors);
          const tubeCode = readNonEmptyString(col, "tubeCode", `${cp}.tubeCode`, errors, 40);
          if (tubeCode && !tubeCodes.has(tubeCode)) {
            errors.push({
              path: `${cp}.tubeCode`,
              message: `Unknown tubeCode "${tubeCode}" (not defined in tubeTypes).`,
            });
          }
          const tubesPerVisit = readPositiveInt(
            col,
            "tubesPerVisit",
            `${cp}.tubesPerVisit`,
            errors,
            20
          );
          const storageCondition = readStorage(
            col.storageCondition,
            `${cp}.storageCondition`,
            errors
          );
          const stabilityHours = readPositiveNumber(
            col,
            "stabilityHours",
            `${cp}.stabilityHours`,
            errors,
            87_600
          );

          let routing: TubeRouting = { mode: "direct", destinationId: "" };
          const rp = `${cp}.routing`;
          if (!isRecord(col.routing)) {
            errors.push({ path: rp, message: "Routing must be an object." });
          } else if (col.routing.mode === "direct") {
            checkUnknownKeys(col.routing, new Set(["mode", "destinationId"]), rp, errors);
            const destinationId = readNonEmptyString(
              col.routing,
              "destinationId",
              `${rp}.destinationId`,
              errors,
              60
            );
            if (destinationId && !destIds.has(destinationId)) {
              errors.push({
                path: `${rp}.destinationId`,
                message: `Unknown destinationId "${destinationId}".`,
              });
            }
            routing = { mode: "direct", destinationId };
          } else if (col.routing.mode === "split") {
            checkUnknownKeys(col.routing, new Set(["mode", "aliquots"]), rp, errors);
            const aliquots: AliquotSpec[] = [];
            const aliquotIds = new Set<string>();
            if (!Array.isArray(col.routing.aliquots) || col.routing.aliquots.length < 2) {
              errors.push({
                path: `${rp}.aliquots`,
                message: "Split routing must define at least 2 aliquots.",
              });
            } else if (col.routing.aliquots.length > 12) {
              errors.push({
                path: `${rp}.aliquots`,
                message: "At most 12 aliquots per primary tube are supported.",
              });
            } else {
              col.routing.aliquots.forEach((aq, aIdx) => {
                const ap = `${rp}.aliquots[${aIdx}]`;
                if (!isRecord(aq)) {
                  errors.push({ path: ap, message: "Aliquot must be an object." });
                  return;
                }
                checkUnknownKeys(aq, ALIQUOT_KEYS, ap, errors);
                const aqId = readNonEmptyString(aq, "id", `${ap}.id`, errors, 40);
                if (aqId) {
                  checkSafeIdentifier(aqId, `${ap}.id`, errors);
                  if (aliquotIds.has(aqId)) {
                    errors.push({
                      path: `${ap}.id`,
                      message: `Duplicate aliquot id "${aqId}" in split routing.`,
                    });
                  }
                  aliquotIds.add(aqId);
                }
                const aqDest = readNonEmptyString(
                  aq,
                  "destinationId",
                  `${ap}.destinationId`,
                  errors,
                  60
                );
                if (aqDest && !destIds.has(aqDest)) {
                  errors.push({
                    path: `${ap}.destinationId`,
                    message: `Unknown destinationId "${aqDest}".`,
                  });
                }
                const spec: AliquotSpec = {
                  id: aqId,
                  label: readNonEmptyString(aq, "label", `${ap}.label`, errors, 80),
                  destinationId: aqDest,
                };
                if (aq.volumeMl !== undefined) {
                  spec.volumeMl = readPositiveNumber(aq, "volumeMl", `${ap}.volumeMl`, errors, 500);
                }
                if (aq.storageOverride !== undefined) {
                  spec.storageOverride = readStorage(
                    aq.storageOverride,
                    `${ap}.storageOverride`,
                    errors
                  );
                }
                if (aq.stabilityHoursOverride !== undefined) {
                  spec.stabilityHoursOverride = readPositiveNumber(
                    aq,
                    "stabilityHoursOverride",
                    `${ap}.stabilityHoursOverride`,
                    errors,
                    87_600
                  );
                }
                aliquots.push(spec);
              });
            }
            routing = { mode: "split", aliquots };
          } else {
            errors.push({
              path: `${rp}.mode`,
              message: 'Routing mode must be "direct" or "split".',
            });
          }

          collections.push({
            tubeCode,
            tubesPerVisit,
            storageCondition,
            stabilityHours,
            routing,
          });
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
  }

  // Default enrollment
  let defaultEnrollment: EnrollmentParams = {
    subjectCount: 60,
    siteCount: 6,
    startDate: "2027-01-04",
    enrollmentWeeks: 16,
    screeningFailureRate: 0.15,
    dropoutRate: 0.12,
  };

  if (!isRecord(input.defaultEnrollment)) {
    errors.push({
      path: "defaultEnrollment",
      message: "Must be an object.",
    });
  } else {
    const e = input.defaultEnrollment;
    checkUnknownKeys(e, ENROLLMENT_KEYS, "defaultEnrollment", errors);
    const startDate = readNonEmptyString(
      e,
      "startDate",
      "defaultEnrollment.startDate",
      errors,
      20
    );
    if (startDate && !isValidIsoDate(startDate)) {
      errors.push({
        path: "defaultEnrollment.startDate",
        message: "Must be a valid YYYY-MM-DD calendar date between 1900 and 2100.",
      });
    }
    defaultEnrollment = {
      subjectCount: readPositiveInt(e, "subjectCount", "defaultEnrollment.subjectCount", errors, 500),
      siteCount: readPositiveInt(e, "siteCount", "defaultEnrollment.siteCount", errors, 50),
      startDate,
      enrollmentWeeks: readPositiveInt(
        e,
        "enrollmentWeeks",
        "defaultEnrollment.enrollmentWeeks",
        errors,
        104
      ),
      screeningFailureRate: readProbability(
        e,
        "screeningFailureRate",
        "defaultEnrollment.screeningFailureRate",
        errors,
        0.9
      ),
      dropoutRate: readProbability(e, "dropoutRate", "defaultEnrollment.dropoutRate", errors, 0.9),
    };
  }

  // Default assumptions
  let defaultAssumptions: LossAssumptions = {
    seed: 20261227,
    iterations: 250,
    missedCollection: 0.02,
    improperStorage: 0.015,
    transitLoss: 0.012,
    destruction: 0.008,
    stabilityExpiry: 0,
    siteHoldHours: DEFAULT_SITE_HOLD_HOURS,
    inboundTransitHours: DEFAULT_INBOUND_TRANSIT_HOURS,
    processingHours: DEFAULT_PROCESSING_HOURS,
    outboundTransitHours: DEFAULT_OUTBOUND_TRANSIT_HOURS,
  };

  if (!isRecord(input.defaultAssumptions)) {
    errors.push({
      path: "defaultAssumptions",
      message: "Must be an object.",
    });
  } else {
    const a = input.defaultAssumptions;
    checkUnknownKeys(a, ASSUMPTION_KEYS, "defaultAssumptions", errors);
    const seed = a.seed;
    if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 2_147_483_647) {
      errors.push({
        path: "defaultAssumptions.seed",
        message: "Must be an integer between 0 and 2147483647.",
      });
    }
    defaultAssumptions = {
      seed: typeof seed === "number" && Number.isInteger(seed) ? seed : 20261227,
      iterations: readPositiveInt(a, "iterations", "defaultAssumptions.iterations", errors, 1000),
      missedCollection: readProbability(
        a,
        "missedCollection",
        "defaultAssumptions.missedCollection",
        errors
      ),
      improperStorage: readProbability(
        a,
        "improperStorage",
        "defaultAssumptions.improperStorage",
        errors
      ),
      transitLoss: readProbability(a, "transitLoss", "defaultAssumptions.transitLoss", errors),
      destruction: readProbability(a, "destruction", "defaultAssumptions.destruction", errors),
      stabilityExpiry: readOptionalProbability(
        a,
        "stabilityExpiry",
        "defaultAssumptions.stabilityExpiry",
        errors
      ),
      siteHoldHours: readNonNegativeNumber(
        a,
        "siteHoldHours",
        "defaultAssumptions.siteHoldHours",
        errors,
        MAX_DWELL_HOURS,
        DEFAULT_SITE_HOLD_HOURS
      ),
      inboundTransitHours: readNonNegativeNumber(
        a,
        "inboundTransitHours",
        "defaultAssumptions.inboundTransitHours",
        errors,
        MAX_DWELL_HOURS,
        DEFAULT_INBOUND_TRANSIT_HOURS
      ),
      processingHours: readNonNegativeNumber(
        a,
        "processingHours",
        "defaultAssumptions.processingHours",
        errors,
        MAX_DWELL_HOURS,
        DEFAULT_PROCESSING_HOURS
      ),
      outboundTransitHours: readNonNegativeNumber(
        a,
        "outboundTransitHours",
        "defaultAssumptions.outboundTransitHours",
        errors,
        MAX_DWELL_HOURS,
        DEFAULT_OUTBOUND_TRANSIT_HOURS
      ),
    };

    if ("tubeLossOverrides" in a) {
      const parsedOverrides = parseTubeLossOverrides(
        a.tubeLossOverrides,
        tubeCodes,
        errors
      );
      if (parsedOverrides) {
        defaultAssumptions.tubeLossOverrides = parsedOverrides;
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    study: {
      schemaVersion: 1,
      studyCode,
      title,
      isFictional: input.isFictional as boolean,
      description,
      centralLabName,
      destinations,
      tubeTypes,
      visits,
      defaultEnrollment,
      defaultAssumptions,
    },
  };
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
