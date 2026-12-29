import {
  DEFAULT_INBOUND_TRANSIT_HOURS,
  DEFAULT_OUTBOUND_TRANSIT_HOURS,
  DEFAULT_PROCESSING_HOURS,
  DEFAULT_SITE_HOLD_HOURS,
  MAX_DWELL_HOURS,
  TUBE_LOSS_OVERRIDE_STAGES,
  type AliquotSpec,
  type DestinationSpec,
  type EnrollmentParams,
  type LossAssumptions,
  type StorageCondition,
  type StudyValidationError,
  type TubeLossOverride,
  type TubeRouting,
  type TubeTypeSpec,
  type VisitCollectionSpec,
} from "./types.js";

export const VALID_STORAGE: ReadonlySet<string> = new Set<StorageCondition>([
  "ambient",
  "refrigerated",
  "frozen_20",
  "ultra_low_80",
]);

export const RESERVED_ID_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const DEST_KEYS = new Set(["id", "name", "shortName", "role", "location"]);
export const TUBE_KEYS = new Set([
  "code",
  "label",
  "volumeMl",
  "matrix",
  "defaultStorage",
  "defaultStabilityHours",
]);
export const COLLECTION_KEYS = new Set([
  "tubeCode",
  "tubesPerVisit",
  "storageCondition",
  "stabilityHours",
  "routing",
]);
export const ALIQUOT_KEYS = new Set([
  "id",
  "label",
  "destinationId",
  "volumeMl",
  "storageOverride",
  "stabilityHoursOverride",
]);
export const ENROLLMENT_KEYS = new Set([
  "subjectCount",
  "siteCount",
  "startDate",
  "enrollmentWeeks",
  "screeningFailureRate",
  "dropoutRate",
]);
export const ASSUMPTION_KEYS = new Set([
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

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function checkSafeIdentifier(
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

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseTubeLossOverrides(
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

export function checkUnknownKeys(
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

export function readNonEmptyString(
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

export function readPositiveNumber(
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

export function readPositiveInt(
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

export function readNonNegativeNumber(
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

export function readOptionalProbability(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  errors: StudyValidationError[],
  fallback = 0
): number {
  if (!(key in obj)) return fallback;
  return readProbability(obj, key, path, errors);
}

export function readProbability(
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

export function readStorage(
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

export function parseDestinations(
  value: unknown,
  errors: StudyValidationError[]
): { destinations: DestinationSpec[]; destIds: Set<string> } {
  const destinations: DestinationSpec[] = [];
  const destIds = new Set<string>();
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({
      path: "destinations",
      message: "Must be a non-empty array of destinations.",
    });
    return { destinations, destIds };
  }
  if (value.length > 30) {
    errors.push({
      path: "destinations",
      message: "At most 30 destinations are supported.",
    });
    return { destinations, destIds };
  }
  value.forEach((item, idx) => {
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
  return { destinations, destIds };
}

export function parseTubeTypes(
  value: unknown,
  errors: StudyValidationError[]
): { tubeTypes: TubeTypeSpec[]; tubeCodes: Set<string> } {
  const tubeTypes: TubeTypeSpec[] = [];
  const tubeCodes = new Set<string>();
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({
      path: "tubeTypes",
      message: "Must be a non-empty array of tube types.",
    });
    return { tubeTypes, tubeCodes };
  }
  if (value.length > 30) {
    errors.push({
      path: "tubeTypes",
      message: "At most 30 tube types are supported.",
    });
    return { tubeTypes, tubeCodes };
  }
  value.forEach((item, idx) => {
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
  return { tubeTypes, tubeCodes };
}

export function parseDefaultEnrollment(
  value: unknown,
  errors: StudyValidationError[]
): EnrollmentParams {
  const defaultEnrollment: EnrollmentParams = {
    subjectCount: 60,
    siteCount: 6,
    startDate: "2027-01-04",
    enrollmentWeeks: 16,
    screeningFailureRate: 0.15,
    dropoutRate: 0.12,
  };

  if (!isRecord(value)) {
    errors.push({
      path: "defaultEnrollment",
      message: "Must be an object.",
    });
    return defaultEnrollment;
  }

  checkUnknownKeys(value, ENROLLMENT_KEYS, "defaultEnrollment", errors);
  const startDate = readNonEmptyString(
    value,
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
  return {
    subjectCount: readPositiveInt(
      value,
      "subjectCount",
      "defaultEnrollment.subjectCount",
      errors,
      500
    ),
    siteCount: readPositiveInt(value, "siteCount", "defaultEnrollment.siteCount", errors, 50),
    startDate,
    enrollmentWeeks: readPositiveInt(
      value,
      "enrollmentWeeks",
      "defaultEnrollment.enrollmentWeeks",
      errors,
      104
    ),
    screeningFailureRate: readProbability(
      value,
      "screeningFailureRate",
      "defaultEnrollment.screeningFailureRate",
      errors,
      0.9
    ),
    dropoutRate: readProbability(
      value,
      "dropoutRate",
      "defaultEnrollment.dropoutRate",
      errors,
      0.9
    ),
  };
}

export function parseDefaultAssumptions(
  value: unknown,
  tubeCodes: Set<string>,
  errors: StudyValidationError[]
): LossAssumptions {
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

  if (!isRecord(value)) {
    errors.push({
      path: "defaultAssumptions",
      message: "Must be an object.",
    });
    return defaultAssumptions;
  }

  checkUnknownKeys(value, ASSUMPTION_KEYS, "defaultAssumptions", errors);
  const seed = value.seed;
  if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 2_147_483_647) {
    errors.push({
      path: "defaultAssumptions.seed",
      message: "Must be an integer between 0 and 2147483647.",
    });
  }
  defaultAssumptions = {
    seed: typeof seed === "number" && Number.isInteger(seed) ? seed : 20261227,
    iterations: readPositiveInt(value, "iterations", "defaultAssumptions.iterations", errors, 1000),
    missedCollection: readProbability(
      value,
      "missedCollection",
      "defaultAssumptions.missedCollection",
      errors
    ),
    improperStorage: readProbability(
      value,
      "improperStorage",
      "defaultAssumptions.improperStorage",
      errors
    ),
    transitLoss: readProbability(value, "transitLoss", "defaultAssumptions.transitLoss", errors),
    destruction: readProbability(value, "destruction", "defaultAssumptions.destruction", errors),
    stabilityExpiry: readOptionalProbability(
      value,
      "stabilityExpiry",
      "defaultAssumptions.stabilityExpiry",
      errors
    ),
    siteHoldHours: readNonNegativeNumber(
      value,
      "siteHoldHours",
      "defaultAssumptions.siteHoldHours",
      errors,
      MAX_DWELL_HOURS,
      DEFAULT_SITE_HOLD_HOURS
    ),
    inboundTransitHours: readNonNegativeNumber(
      value,
      "inboundTransitHours",
      "defaultAssumptions.inboundTransitHours",
      errors,
      MAX_DWELL_HOURS,
      DEFAULT_INBOUND_TRANSIT_HOURS
    ),
    processingHours: readNonNegativeNumber(
      value,
      "processingHours",
      "defaultAssumptions.processingHours",
      errors,
      MAX_DWELL_HOURS,
      DEFAULT_PROCESSING_HOURS
    ),
    outboundTransitHours: readNonNegativeNumber(
      value,
      "outboundTransitHours",
      "defaultAssumptions.outboundTransitHours",
      errors,
      MAX_DWELL_HOURS,
      DEFAULT_OUTBOUND_TRANSIT_HOURS
    ),
  };

  if ("tubeLossOverrides" in value) {
    const parsedOverrides = parseTubeLossOverrides(value.tubeLossOverrides, tubeCodes, errors);
    if (parsedOverrides) {
      defaultAssumptions.tubeLossOverrides = parsedOverrides;
    }
  }

  return defaultAssumptions;
}

export function parseTubeRouting(
  routingValue: unknown,
  path: string,
  destIds: Set<string>,
  errors: StudyValidationError[]
): TubeRouting {
  const routing: TubeRouting = { mode: "direct", destinationId: "" };
  if (!isRecord(routingValue)) {
    errors.push({ path, message: "Routing must be an object." });
    return routing;
  }
  if (routingValue.mode === "direct") {
    checkUnknownKeys(routingValue, new Set(["mode", "destinationId"]), path, errors);
    const destinationId = readNonEmptyString(
      routingValue,
      "destinationId",
      `${path}.destinationId`,
      errors,
      60
    );
    if (destinationId && !destIds.has(destinationId)) {
      errors.push({
        path: `${path}.destinationId`,
        message: `Unknown destinationId "${destinationId}".`,
      });
    }
    return { mode: "direct", destinationId };
  }
  if (routingValue.mode === "split") {
    checkUnknownKeys(routingValue, new Set(["mode", "aliquots"]), path, errors);
    const aliquots: AliquotSpec[] = [];
    const aliquotIds = new Set<string>();
    if (!Array.isArray(routingValue.aliquots) || routingValue.aliquots.length < 2) {
      errors.push({
        path: `${path}.aliquots`,
        message: "Split routing must define at least 2 aliquots.",
      });
    } else if (routingValue.aliquots.length > 12) {
      errors.push({
        path: `${path}.aliquots`,
        message: "At most 12 aliquots per primary tube are supported.",
      });
    } else {
      routingValue.aliquots.forEach((aq, aIdx) => {
        const ap = `${path}.aliquots[${aIdx}]`;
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
        const aqDest = readNonEmptyString(aq, "destinationId", `${ap}.destinationId`, errors, 60);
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
          spec.storageOverride = readStorage(aq.storageOverride, `${ap}.storageOverride`, errors);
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
    return { mode: "split", aliquots };
  }
  errors.push({
    path: `${path}.mode`,
    message: 'Routing mode must be "direct" or "split".',
  });
  return routing;
}

export function parseVisitCollectionSpec(
  col: Record<string, unknown>,
  path: string,
  tubeCodes: Set<string>,
  destIds: Set<string>,
  errors: StudyValidationError[],
  extraAllowedKeys?: Set<string>
): VisitCollectionSpec {
  const allowed = extraAllowedKeys
    ? new Set([...COLLECTION_KEYS, ...extraAllowedKeys])
    : COLLECTION_KEYS;
  checkUnknownKeys(col, allowed, path, errors);
  const tubeCode = readNonEmptyString(col, "tubeCode", `${path}.tubeCode`, errors, 40);
  if (tubeCode && !tubeCodes.has(tubeCode)) {
    errors.push({
      path: `${path}.tubeCode`,
      message: `Unknown tubeCode "${tubeCode}" (not defined in tubeTypes).`,
    });
  }
  const tubesPerVisit = readPositiveInt(col, "tubesPerVisit", `${path}.tubesPerVisit`, errors, 20);
  const storageCondition = readStorage(col.storageCondition, `${path}.storageCondition`, errors);
  const stabilityHours = readPositiveNumber(
    col,
    "stabilityHours",
    `${path}.stabilityHours`,
    errors,
    87_600
  );
  const routing = parseTubeRouting(col.routing, `${path}.routing`, destIds, errors);
  return {
    tubeCode,
    tubesPerVisit,
    storageCondition,
    stabilityHours,
    routing,
  };
}

export function parseCommonStudyIdentity(
  input: Record<string, unknown>,
  errors: StudyValidationError[]
): {
  studyCode: string;
  title: string;
  description: string;
  centralLabName: string;
} {
  const studyCode = readNonEmptyString(input, "studyCode", "studyCode", errors, 60);
  const title = readNonEmptyString(input, "title", "title", errors, 160);
  const description = readNonEmptyString(input, "description", "description", errors, 1000);
  const centralLabName = readNonEmptyString(input, "centralLabName", "centralLabName", errors, 120);

  if (typeof input.isFictional !== "boolean") {
    errors.push({ path: "isFictional", message: "Must be a boolean." });
  }

  return { studyCode, title, description, centralLabName };
}
