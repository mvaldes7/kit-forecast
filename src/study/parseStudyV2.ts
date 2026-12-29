import {
  emptyIncludeIsUnresolved,
  includeExcludeOverlap,
  inheritedCollectionApplicability,
  participantMatchesApplicability,
  proportionsSumToOne,
  UNRESOLVED_RULE_REASONS,
  V1_IMPLICIT_ARM_ID,
  type ArmSpec,
  type CohortSpec,
  type CollectionRule,
  type PopulationAllocation,
  type PopulationCatalog,
  type PopulationMembership,
  type RuleApplicability,
  type ScheduleRule,
  type StudyPlanV2,
  type UnresolvedRule,
  type UnresolvedRuleReason,
} from "./schemaV2.js";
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
  readPositiveInt,
  readProbability,
} from "./parseHelpers.js";
import type { ParseStudyResult, StudyValidationError } from "./types.js";

const ROOT_KEYS_V2 = new Set([
  "schemaVersion",
  "studyCode",
  "title",
  "isFictional",
  "description",
  "centralLabName",
  "destinations",
  "tubeTypes",
  "defaultEnrollment",
  "defaultAssumptions",
  "populations",
  "scheduleRules",
  "unresolvedRules",
]);

const POPULATION_KEYS = new Set(["arms", "cohorts", "allocations"]);
const ARM_KEYS = new Set(["id", "name", "description"]);
const COHORT_KEYS = new Set(["id", "name", "description", "armId"]);
const ALLOCATION_COUNT_KEYS = new Set([
  "mode",
  "armId",
  "cohortId",
  "siteIds",
  "enrollmentWeeks",
  "screeningFailureRate",
  "dropoutRate",
  "subjectCount",
]);
const ALLOCATION_PROPORTION_KEYS = new Set([
  "mode",
  "armId",
  "cohortId",
  "siteIds",
  "enrollmentWeeks",
  "screeningFailureRate",
  "dropoutRate",
  "proportion",
]);
const APPLICABILITY_KEYS = new Set([
  "includeArmIds",
  "excludeArmIds",
  "includeCohortIds",
  "excludeCohortIds",
]);
const SCHEDULE_RULE_KEYS = new Set([
  "ruleId",
  "visitId",
  "visitName",
  "dayOffset",
  "isScreening",
  "applicability",
  "collections",
]);
const COLLECTION_RULE_EXTRA_KEYS = new Set(["ruleId", "applicability"]);
const UNRESOLVED_KEYS = new Set(["ruleId", "reason", "message", "citation"]);
const CITATION_KEYS = new Set(["page", "excerpt"]);
const UNRESOLVED_REASON_SET = new Set<string>(UNRESOLVED_RULE_REASONS);

const MAX_ARMS = 20;
const MAX_COHORTS = 40;
const MAX_ALLOCATIONS = 40;
const MAX_SCHEDULE_RULES = 60;
const MAX_UNRESOLVED = 80;
const MAX_SITE_IDS = 50;

export const RUNTIME_V1_ONLY_MESSAGE =
  "schemaVersion 2 parsed successfully, but the current simulator and Review gate still require schemaVersion 1.";

export function parseStudyV2(input: Record<string, unknown>): ParseStudyResult {
  const errors: StudyValidationError[] = [];
  checkUnknownKeys(input, ROOT_KEYS_V2, "", errors);

  const identity = parseCommonStudyIdentity(input, errors);
  const { destinations, destIds } = parseDestinations(input.destinations, errors);
  const { tubeTypes, tubeCodes } = parseTubeTypes(input.tubeTypes, errors);
  const defaultEnrollment = parseDefaultEnrollment(input.defaultEnrollment, errors);
  const defaultAssumptions = parseDefaultAssumptions(
    input.defaultAssumptions,
    tubeCodes,
    errors
  );

  const { populations } = parsePopulations(
    input.populations,
    defaultEnrollment.subjectCount,
    errors
  );
  const scheduleRules = parseScheduleRules(
    input.scheduleRules,
    tubeCodes,
    destIds,
    errors
  );
  const authoredUnresolved = parseAuthoredUnresolvedRules(input.unresolvedRules, errors);
  const detectedUnresolved = detectUnresolvedPredicates(populations, scheduleRules);
  const unresolvedRules = mergeUnresolvedRules(authoredUnresolved, detectedUnresolved);

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const study: StudyPlanV2 = {
    schemaVersion: 2,
    studyCode: identity.studyCode,
    title: identity.title,
    isFictional: input.isFictional as boolean,
    description: identity.description,
    centralLabName: identity.centralLabName,
    destinations,
    tubeTypes,
    defaultEnrollment,
    defaultAssumptions,
    populations,
    scheduleRules,
    unresolvedRules,
  };

  return { ok: true, schemaVersion: 2, study };
}

function parsePopulations(
  value: unknown,
  totalSubjects: number,
  errors: StudyValidationError[]
): {
  populations: PopulationCatalog;
  armIds: Set<string>;
  cohortIds: Set<string>;
} {
  const empty: PopulationCatalog = { arms: [], cohorts: [], allocations: [] };
  if (!isRecord(value)) {
    errors.push({ path: "populations", message: "Must be an object." });
    return { populations: empty, armIds: new Set(), cohortIds: new Set() };
  }
  checkUnknownKeys(value, POPULATION_KEYS, "populations", errors);

  const { arms, armIds } = parseArms(value.arms, errors);
  const { cohorts, cohortIds } = parseCohorts(value.cohorts, armIds, errors);
  const allocations = parseAllocations(
    value.allocations,
    totalSubjects,
    armIds,
    cohorts,
    errors
  );

  return {
    populations: { arms, cohorts, allocations },
    armIds,
    cohortIds,
  };
}

function parseArms(
  value: unknown,
  errors: StudyValidationError[]
): { arms: ArmSpec[]; armIds: Set<string> } {
  const arms: ArmSpec[] = [];
  const armIds = new Set<string>();
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({
      path: "populations.arms",
      message: "Must be a non-empty array of arms.",
    });
    return { arms, armIds };
  }
  if (value.length > MAX_ARMS) {
    errors.push({
      path: "populations.arms",
      message: `At most ${MAX_ARMS} arms are supported.`,
    });
    return { arms, armIds };
  }
  value.forEach((item, idx) => {
    const p = `populations.arms[${idx}]`;
    if (!isRecord(item)) {
      errors.push({ path: p, message: "Arm must be an object." });
      return;
    }
    checkUnknownKeys(item, ARM_KEYS, p, errors);
    const id = readNonEmptyString(item, "id", `${p}.id`, errors, 60);
    if (id) {
      checkSafeIdentifier(id, `${p}.id`, errors);
      if (id === V1_IMPLICIT_ARM_ID) {
        errors.push({
          path: `${p}.id`,
          message: `Arm id "${V1_IMPLICIT_ARM_ID}" is reserved for in-memory v1 mapping and is not allowed in authored schemaVersion 2.`,
        });
      }
      if (armIds.has(id)) {
        errors.push({ path: `${p}.id`, message: `Duplicate arm id "${id}".` });
      }
      armIds.add(id);
    }
    const spec: ArmSpec = {
      id,
      name: readNonEmptyString(item, "name", `${p}.name`, errors, 120),
    };
    if (item.description !== undefined) {
      spec.description = readNonEmptyString(item, "description", `${p}.description`, errors, 240);
    }
    arms.push(spec);
  });
  return { arms, armIds };
}

function parseCohorts(
  value: unknown,
  armIds: Set<string>,
  errors: StudyValidationError[]
): { cohorts: CohortSpec[]; cohortIds: Set<string> } {
  const cohorts: CohortSpec[] = [];
  const cohortIds = new Set<string>();
  if (value === undefined) {
    return { cohorts, cohortIds };
  }
  if (!Array.isArray(value)) {
    errors.push({
      path: "populations.cohorts",
      message: "Must be an array of cohorts when provided.",
    });
    return { cohorts, cohortIds };
  }
  if (value.length > MAX_COHORTS) {
    errors.push({
      path: "populations.cohorts",
      message: `At most ${MAX_COHORTS} cohorts are supported.`,
    });
    return { cohorts, cohortIds };
  }
  value.forEach((item, idx) => {
    const p = `populations.cohorts[${idx}]`;
    if (!isRecord(item)) {
      errors.push({ path: p, message: "Cohort must be an object." });
      return;
    }
    checkUnknownKeys(item, COHORT_KEYS, p, errors);
    const id = readNonEmptyString(item, "id", `${p}.id`, errors, 60);
    if (id) {
      checkSafeIdentifier(id, `${p}.id`, errors);
      if (cohortIds.has(id)) {
        errors.push({ path: `${p}.id`, message: `Duplicate cohort id "${id}".` });
      }
      if (armIds.has(id)) {
        errors.push({
          path: `${p}.id`,
          message: `Cohort id "${id}" collides with an arm id.`,
        });
      }
      cohortIds.add(id);
    }
    const spec: CohortSpec = {
      id,
      name: readNonEmptyString(item, "name", `${p}.name`, errors, 120),
    };
    if (item.description !== undefined) {
      spec.description = readNonEmptyString(item, "description", `${p}.description`, errors, 240);
    }
    if (item.armId !== undefined) {
      const armId = readNonEmptyString(item, "armId", `${p}.armId`, errors, 60);
      if (armId && !armIds.has(armId)) {
        errors.push({
          path: `${p}.armId`,
          message: `Unknown armId "${armId}".`,
        });
      }
      spec.armId = armId;
    }
    cohorts.push(spec);
  });
  return { cohorts, cohortIds };
}

function parseAllocations(
  value: unknown,
  totalSubjects: number,
  armIds: Set<string>,
  cohorts: CohortSpec[],
  errors: StudyValidationError[]
): PopulationAllocation[] {
  const allocations: PopulationAllocation[] = [];
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({
      path: "populations.allocations",
      message: "Must be a non-empty array of allocations. Equal splits are never inferred.",
    });
    return allocations;
  }
  if (value.length > MAX_ALLOCATIONS) {
    errors.push({
      path: "populations.allocations",
      message: `At most ${MAX_ALLOCATIONS} allocations are supported.`,
    });
    return allocations;
  }

  const cohortById = new Map(cohorts.map((c) => [c.id, c]));
  const seenKeys = new Set<string>();
  let studyMode: "counts" | "proportions" | undefined;

  value.forEach((item, idx) => {
    const p = `populations.allocations[${idx}]`;
    if (!isRecord(item)) {
      errors.push({ path: p, message: "Allocation must be an object." });
      return;
    }
    const mode = item.mode;
    if (mode !== "counts" && mode !== "proportions") {
      errors.push({
        path: `${p}.mode`,
        message: 'Allocation mode must be "counts" or "proportions".',
      });
      checkUnknownKeys(item, new Set([...ALLOCATION_COUNT_KEYS, "proportion"]), p, errors);
      return;
    }
    if (studyMode === undefined) {
      studyMode = mode;
    } else if (studyMode !== mode) {
      errors.push({
        path: `${p}.mode`,
        message: `All allocations must use the same mode. Expected "${studyMode}".`,
      });
    }
    const allowed = mode === "counts" ? ALLOCATION_COUNT_KEYS : ALLOCATION_PROPORTION_KEYS;
    checkUnknownKeys(item, allowed, p, errors);

    const armId = readNonEmptyString(item, "armId", `${p}.armId`, errors, 60);
    if (armId && !armIds.has(armId)) {
      errors.push({ path: `${p}.armId`, message: `Unknown armId "${armId}".` });
    }

    let cohortId: string | undefined;
    if (item.cohortId !== undefined) {
      cohortId = readNonEmptyString(item, "cohortId", `${p}.cohortId`, errors, 60);
      if (cohortId) {
        const cohort = cohortById.get(cohortId);
        if (!cohort) {
          errors.push({
            path: `${p}.cohortId`,
            message: `Unknown cohortId "${cohortId}".`,
          });
        } else if (cohort.armId !== undefined && armId && cohort.armId !== armId) {
          errors.push({
            path: `${p}.cohortId`,
            message: `Cohort "${cohortId}" is nested under arm "${cohort.armId}", not "${armId}".`,
          });
        }
      }
    }

    const key = `${armId}\0${cohortId ?? ""}`;
    if (armId && seenKeys.has(key)) {
      errors.push({
        path: p,
        message:
          cohortId !== undefined
            ? `Duplicate allocation for arm "${armId}" and cohort "${cohortId}".`
            : `Duplicate allocation for arm "${armId}" with no cohort.`,
      });
    }
    if (armId) seenKeys.add(key);

    const siteIds = parseSiteIds(item.siteIds, `${p}.siteIds`, errors);

    let enrollmentWeeks: number | undefined;
    if (item.enrollmentWeeks !== undefined) {
      enrollmentWeeks = readPositiveInt(item, "enrollmentWeeks", `${p}.enrollmentWeeks`, errors, 104);
    }
    let screeningFailureRate: number | undefined;
    if (item.screeningFailureRate !== undefined) {
      screeningFailureRate = readProbability(
        item,
        "screeningFailureRate",
        `${p}.screeningFailureRate`,
        errors,
        0.9
      );
    }
    let dropoutRate: number | undefined;
    if (item.dropoutRate !== undefined) {
      dropoutRate = readProbability(item, "dropoutRate", `${p}.dropoutRate`, errors, 0.9);
    }

    const overrides = {
      ...(cohortId !== undefined ? { cohortId } : {}),
      ...(siteIds !== undefined ? { siteIds } : {}),
      ...(enrollmentWeeks !== undefined ? { enrollmentWeeks } : {}),
      ...(screeningFailureRate !== undefined ? { screeningFailureRate } : {}),
      ...(dropoutRate !== undefined ? { dropoutRate } : {}),
    };

    if (mode === "counts") {
      allocations.push({
        mode: "counts",
        armId,
        subjectCount: readPositiveInt(item, "subjectCount", `${p}.subjectCount`, errors, 500),
        ...overrides,
      });
    } else {
      allocations.push({
        mode: "proportions",
        armId,
        proportion: readProbability(item, "proportion", `${p}.proportion`, errors, 1),
        ...overrides,
      });
    }
  });

  if (studyMode === "counts" && allocations.length > 0) {
    const sum = allocations.reduce(
      (total, row) => total + (row.mode === "counts" ? row.subjectCount : 0),
      0
    );
    if (sum !== totalSubjects) {
      errors.push({
        path: "populations.allocations",
        message: `Count allocations must sum to defaultEnrollment.subjectCount (${totalSubjects}); got ${sum}.`,
      });
    }
  }
  if (studyMode === "proportions" && allocations.length > 0) {
    const proportions = allocations.map((row) =>
      row.mode === "proportions" ? row.proportion : 0
    );
    if (!proportionsSumToOne(proportions)) {
      errors.push({
        path: "populations.allocations",
        message: "Proportion allocations must sum to 1 (within 1e-9). Equal splits are never inferred.",
      });
    }
  }

  return allocations;
}

function parseSiteIds(
  value: unknown,
  path: string,
  errors: StudyValidationError[]
): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({
      path,
      message: "siteIds must be a non-empty array of labels when provided.",
    });
    return undefined;
  }
  if (value.length > MAX_SITE_IDS) {
    errors.push({ path, message: `At most ${MAX_SITE_IDS} siteIds are supported.` });
    return undefined;
  }
  const ids: string[] = [];
  const seen = new Set<string>();
  value.forEach((item, idx) => {
    const ip = `${path}[${idx}]`;
    if (typeof item !== "string" || item.trim().length === 0) {
      errors.push({ path: ip, message: "Must be a non-empty string." });
      return;
    }
    const id = item.trim();
    if (id.length > 60) {
      errors.push({ path: ip, message: "Must be at most 60 characters." });
    }
    checkSafeIdentifier(id, ip, errors);
    if (seen.has(id)) {
      errors.push({ path: ip, message: `Duplicate site id "${id}".` });
    }
    seen.add(id);
    ids.push(id);
  });
  return ids;
}

function parseScheduleRules(
  value: unknown,
  tubeCodes: Set<string>,
  destIds: Set<string>,
  errors: StudyValidationError[]
): ScheduleRule[] {
  const scheduleRules: ScheduleRule[] = [];
  const ruleIds = new Set<string>();
  const visitIds = new Set<string>();
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({
      path: "scheduleRules",
      message: "Must be a non-empty array of schedule rules.",
    });
    return scheduleRules;
  }
  if (value.length > MAX_SCHEDULE_RULES) {
    errors.push({
      path: "scheduleRules",
      message: `At most ${MAX_SCHEDULE_RULES} schedule rules are supported.`,
    });
    return scheduleRules;
  }

  value.forEach((item, vIdx) => {
    const vp = `scheduleRules[${vIdx}]`;
    if (!isRecord(item)) {
      errors.push({ path: vp, message: "Schedule rule must be an object." });
      return;
    }
    checkUnknownKeys(item, SCHEDULE_RULE_KEYS, vp, errors);
    const ruleId = readNonEmptyString(item, "ruleId", `${vp}.ruleId`, errors, 80);
    if (ruleId) {
      checkSafeIdentifier(ruleId, `${vp}.ruleId`, errors);
      if (ruleIds.has(ruleId)) {
        errors.push({ path: `${vp}.ruleId`, message: `Duplicate ruleId "${ruleId}".` });
      }
      ruleIds.add(ruleId);
    }
    const visitId = readNonEmptyString(item, "visitId", `${vp}.visitId`, errors, 40);
    if (visitId) {
      checkSafeIdentifier(visitId, `${vp}.visitId`, errors);
      if (visitIds.has(visitId)) {
        errors.push({
          path: `${vp}.visitId`,
          message: `Duplicate visitId "${visitId}". Cohort-specific timing needs a distinct visitId.`,
        });
      }
      visitIds.add(visitId);
    }
    const visitName = readNonEmptyString(item, "visitName", `${vp}.visitName`, errors, 100);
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

    const applicability = parseApplicability(item.applicability, `${vp}.applicability`, errors);
    const collections = parseCollectionRules(
      item.collections,
      vp,
      tubeCodes,
      destIds,
      ruleIds,
      errors
    );

    scheduleRules.push({
      ruleId,
      visitId,
      visitName,
      dayOffset: typeof dayOffset === "number" ? dayOffset : 0,
      ...(typeof item.isScreening === "boolean" ? { isScreening: item.isScreening } : {}),
      ...(applicability !== undefined ? { applicability } : {}),
      collections,
    });
  });

  return scheduleRules;
}

function parseCollectionRules(
  value: unknown,
  visitPath: string,
  tubeCodes: Set<string>,
  destIds: Set<string>,
  ruleIds: Set<string>,
  errors: StudyValidationError[]
): CollectionRule[] {
  const collections: CollectionRule[] = [];
  const path = `${visitPath}.collections`;
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({
      path,
      message: "Each schedule rule must have at least one sample collection.",
    });
    return collections;
  }
  if (value.length > 30) {
    errors.push({
      path,
      message: "At most 30 collection entries per schedule rule are supported.",
    });
    return collections;
  }
  value.forEach((col, cIdx) => {
    const cp = `${path}[${cIdx}]`;
    if (!isRecord(col)) {
      errors.push({ path: cp, message: "Collection entry must be an object." });
      return;
    }
    const spec = parseVisitCollectionSpec(
      col,
      cp,
      tubeCodes,
      destIds,
      errors,
      COLLECTION_RULE_EXTRA_KEYS
    );
    const ruleId = readNonEmptyString(col, "ruleId", `${cp}.ruleId`, errors, 80);
    if (ruleId) {
      checkSafeIdentifier(ruleId, `${cp}.ruleId`, errors);
      if (ruleIds.has(ruleId)) {
        errors.push({ path: `${cp}.ruleId`, message: `Duplicate ruleId "${ruleId}".` });
      }
      ruleIds.add(ruleId);
    }
    const applicability = parseApplicability(col.applicability, `${cp}.applicability`, errors);
    collections.push({
      ruleId,
      ...spec,
      ...(applicability !== undefined ? { applicability } : {}),
    });
  });
  return collections;
}

function parseApplicability(
  value: unknown,
  path: string,
  errors: StudyValidationError[]
): RuleApplicability | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    errors.push({ path, message: "Applicability must be an object when provided." });
    return undefined;
  }
  checkUnknownKeys(value, APPLICABILITY_KEYS, path, errors);
  const result: RuleApplicability = {};
  const includeArmIds = parseIdList(value.includeArmIds, `${path}.includeArmIds`, errors);
  const excludeArmIds = parseIdList(value.excludeArmIds, `${path}.excludeArmIds`, errors);
  const includeCohortIds = parseIdList(value.includeCohortIds, `${path}.includeCohortIds`, errors);
  const excludeCohortIds = parseIdList(value.excludeCohortIds, `${path}.excludeCohortIds`, errors);
  if (includeArmIds !== undefined) result.includeArmIds = includeArmIds;
  if (excludeArmIds !== undefined) result.excludeArmIds = excludeArmIds;
  if (includeCohortIds !== undefined) result.includeCohortIds = includeCohortIds;
  if (excludeCohortIds !== undefined) result.excludeCohortIds = excludeCohortIds;
  return result;
}

function parseIdList(
  value: unknown,
  path: string,
  errors: StudyValidationError[]
): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    errors.push({ path, message: "Must be an array of ids when provided." });
    return undefined;
  }
  const ids: string[] = [];
  const seen = new Set<string>();
  value.forEach((item, idx) => {
    const ip = `${path}[${idx}]`;
    if (typeof item !== "string" || item.trim().length === 0) {
      errors.push({ path: ip, message: "Must be a non-empty string." });
      return;
    }
    const id = item.trim();
    if (id.length > 60) {
      errors.push({ path: ip, message: "Must be at most 60 characters." });
    }
    checkSafeIdentifier(id, ip, errors);
    if (seen.has(id)) {
      errors.push({ path: ip, message: `Duplicate id "${id}".` });
    }
    seen.add(id);
    ids.push(id);
  });
  return ids;
}

function parseAuthoredUnresolvedRules(
  value: unknown,
  errors: StudyValidationError[]
): UnresolvedRule[] {
  if (value === undefined) {
    errors.push({
      path: "unresolvedRules",
      message: "Must be an array (use [] when none).",
    });
    return [];
  }
  if (!Array.isArray(value)) {
    errors.push({ path: "unresolvedRules", message: "Must be an array." });
    return [];
  }
  if (value.length > MAX_UNRESOLVED) {
    errors.push({
      path: "unresolvedRules",
      message: `At most ${MAX_UNRESOLVED} unresolved rules are supported.`,
    });
    return [];
  }
  const rules: UnresolvedRule[] = [];
  value.forEach((item, idx) => {
    const p = `unresolvedRules[${idx}]`;
    if (!isRecord(item)) {
      errors.push({ path: p, message: "Unresolved rule must be an object." });
      return;
    }
    checkUnknownKeys(item, UNRESOLVED_KEYS, p, errors);
    const ruleId = readNonEmptyString(item, "ruleId", `${p}.ruleId`, errors, 80);
    if (ruleId) checkSafeIdentifier(ruleId, `${p}.ruleId`, errors);
    const reasonRaw = item.reason;
    if (typeof reasonRaw !== "string" || !UNRESOLVED_REASON_SET.has(reasonRaw)) {
      errors.push({
        path: `${p}.reason`,
        message: `Must be one of: ${UNRESOLVED_RULE_REASONS.join(", ")}.`,
      });
    }
    const message = readNonEmptyString(item, "message", `${p}.message`, errors, 500);
    const rule: UnresolvedRule = {
      ruleId,
      reason: (
        typeof reasonRaw === "string" && UNRESOLVED_REASON_SET.has(reasonRaw)
          ? reasonRaw
          : "unknown_predicate"
      ) as UnresolvedRuleReason,
      message,
    };
    if (item.citation !== undefined) {
      if (!isRecord(item.citation)) {
        errors.push({ path: `${p}.citation`, message: "Citation must be an object." });
      } else {
        checkUnknownKeys(item.citation, CITATION_KEYS, `${p}.citation`, errors);
        const excerpt = readNonEmptyString(
          item.citation,
          "excerpt",
          `${p}.citation.excerpt`,
          errors,
          400
        );
        const page = item.citation.page;
        if (page !== undefined) {
          if (typeof page !== "number" || !Number.isInteger(page) || page < 1) {
            errors.push({
              path: `${p}.citation.page`,
              message: "Must be an integer page number >= 1 when provided.",
            });
          }
        }
        if (excerpt) {
          rule.citation = {
            excerpt,
            ...(typeof page === "number" && Number.isInteger(page) && page >= 1
              ? { page }
              : {}),
          };
        }
      }
    }
    rules.push(rule);
  });
  return rules;
}

function nestedCohortArmConflicts(
  applicability: RuleApplicability,
  cohortById: Map<string, CohortSpec>
): string[] {
  const messages: string[] = [];
  for (const cohortId of applicability.includeCohortIds ?? []) {
    const parentArmId = cohortById.get(cohortId)?.armId;
    if (parentArmId === undefined) continue;
    if (
      applicability.includeArmIds !== undefined &&
      !applicability.includeArmIds.includes(parentArmId)
    ) {
      messages.push(
        `Cohort "${cohortId}" is nested under arm "${parentArmId}", which is not in includeArmIds.`
      );
    }
    if (
      applicability.excludeArmIds !== undefined &&
      applicability.excludeArmIds.includes(parentArmId)
    ) {
      messages.push(
        `Cohort "${cohortId}" is nested under arm "${parentArmId}", which is in excludeArmIds.`
      );
    }
  }
  return messages;
}

function detectUnresolvedPredicates(
  populations: PopulationCatalog,
  scheduleRules: ScheduleRule[],
  options: { checkUnknownArmIds: boolean; checkUnknownCohortIds: boolean } = {
    checkUnknownArmIds: true,
    checkUnknownCohortIds: true,
  }
): UnresolvedRule[] {
  const detected: UnresolvedRule[] = [];
  const armIds = new Set(populations.arms.map((arm) => arm.id).filter((id) => id.length > 0));
  const cohortIds = new Set(
    populations.cohorts.map((cohort) => cohort.id).filter((id) => id.length > 0)
  );
  const cohortById = new Map(populations.cohorts.map((cohort) => [cohort.id, cohort]));
  const memberships: PopulationMembership[] = populations.allocations.map((row) =>
    row.cohortId !== undefined ? { armId: row.armId, cohortId: row.cohortId } : { armId: row.armId }
  );

  const push = (
    ruleId: string,
    reason: UnresolvedRuleReason,
    message: string
  ): void => {
    detected.push({ ruleId, reason, message });
  };

  const inspect = (ruleId: string, applicability: RuleApplicability | undefined): void => {
    if (applicability === undefined) return;
    if (emptyIncludeIsUnresolved(applicability)) {
      push(
        ruleId,
        "empty_include",
        "Empty includeArmIds or includeCohortIds is unresolved; it does not mean nobody or everybody."
      );
    }
    const overlaps = includeExcludeOverlap(applicability);
    if (overlaps.length > 0) {
      push(
        ruleId,
        "conflicting_statements",
        `Include and exclude lists both contain: ${overlaps.join(", ")}.`
      );
    }
    for (const message of nestedCohortArmConflicts(applicability, cohortById)) {
      push(ruleId, "conflicting_statements", message);
    }
    if (options.checkUnknownArmIds) {
      for (const id of [
        ...(applicability.includeArmIds ?? []),
        ...(applicability.excludeArmIds ?? []),
      ]) {
        if (!armIds.has(id)) {
          push(ruleId, "unknown_population_id", `Unknown arm id "${id}" in applicability.`);
        }
      }
    }
    if (options.checkUnknownCohortIds) {
      for (const id of [
        ...(applicability.includeCohortIds ?? []),
        ...(applicability.excludeCohortIds ?? []),
      ]) {
        if (!cohortIds.has(id)) {
          push(ruleId, "unknown_population_id", `Unknown cohort id "${id}" in applicability.`);
        }
      }
    }
  };

  type CollectionHit = {
    ruleId: string;
    visitId: string;
    tubeCode: string;
    matching: Set<number>;
  };
  const hits: CollectionHit[] = [];

  for (const visit of scheduleRules) {
    inspect(visit.ruleId, visit.applicability);
    for (const collection of visit.collections) {
      inspect(collection.ruleId, collection.applicability);
      const effective = inheritedCollectionApplicability(
        visit.applicability,
        collection.applicability
      );
      const matching = new Set<number>();
      memberships.forEach((membership, index) => {
        if (participantMatchesApplicability(membership, effective)) {
          matching.add(index);
        }
      });
      hits.push({
        ruleId: collection.ruleId,
        visitId: visit.visitId,
        tubeCode: collection.tubeCode,
        matching,
      });
    }
  }

  const flagged = new Set<string>();
  for (let i = 0; i < hits.length; i++) {
    for (let j = i + 1; j < hits.length; j++) {
      const a = hits[i];
      const b = hits[j];
      if (a.visitId !== b.visitId || a.tubeCode !== b.tubeCode) continue;
      const overlap = [...a.matching].some((index) => b.matching.has(index));
      if (!overlap) continue;
      const message = `Rules "${a.ruleId}" and "${b.ruleId}" would collect ${a.tubeCode} twice at visit ${a.visitId} for the same population.`;
      if (!flagged.has(a.ruleId)) {
        push(a.ruleId, "overlapping_rules", message);
        flagged.add(a.ruleId);
      }
      if (!flagged.has(b.ruleId)) {
        push(b.ruleId, "overlapping_rules", message);
        flagged.add(b.ruleId);
      }
    }
  }

  return detected;
}

/**
 * Best-effort predicate scan for extraction when catalog/allocation errors
 * prevent a full v2 parse. Empty includes and similar issues are not parse
 * failures, so they should still become review flags.
 */
export function detectUnresolvedPredicatesFromDraft(input: unknown): UnresolvedRule[] {
  if (!isRecord(input) || input.schemaVersion !== 2) return [];
  const errors: StudyValidationError[] = [];
  const { destIds } = parseDestinations(input.destinations, errors);
  const { tubeCodes } = parseTubeTypes(input.tubeTypes, errors);
  const defaultEnrollment = parseDefaultEnrollment(input.defaultEnrollment, errors);
  const { populations } = parsePopulations(
    input.populations,
    defaultEnrollment.subjectCount,
    errors
  );
  const scheduleRules = parseScheduleRules(
    input.scheduleRules,
    tubeCodes,
    destIds,
    errors
  );
  const catalogPaths = new Set(errors.map((error) => error.path));
  const catalogRejected = catalogPaths.has("populations");
  return detectUnresolvedPredicates(populations, scheduleRules, {
    checkUnknownArmIds:
      !catalogRejected &&
      !catalogPaths.has("populations.arms") &&
      populations.arms.some((arm) => arm.id.length > 0),
    checkUnknownCohortIds:
      !catalogRejected && !catalogPaths.has("populations.cohorts"),
  });
}

export function mergeUnresolvedRules(
  authored: UnresolvedRule[],
  detected: UnresolvedRule[]
): UnresolvedRule[] {
  const seen = new Set<string>();
  const merged: UnresolvedRule[] = [];
  for (const rule of [...authored, ...detected]) {
    const key = `${rule.ruleId}\0${rule.reason}\0${rule.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(rule);
  }
  return merged;
}
