import type {
  EnrollmentParams,
  LossAssumptions,
  StudyPlan,
  TubeRouting,
  VisitCollectionSpec,
} from "./types.js";

/**
 * StudyPlan v2 population types, v1 → in-memory v2 mapping, and helpers (M8-1 / M8-2).
 * parseStudy() accepts schemaVersion 1 and authored schemaVersion 2.
 * The forecast engine and Review gate still consume StudyPlan v1.
 * Extraction (M8-3) may emit schemaVersion 2 drafts with populations and applicability.
 * Decisions: docs/adrs/0001-studyplan-v2-populations.md
 */

export const SCHEMA_VERSION_V2 = 2 as const;
export const V1_IMPLICIT_ARM_ID = "all";
export const V1_IMPLICIT_ARM_NAME = "All participants";
export const ALLOCATION_PROPORTION_EPSILON = 1e-9;

export interface ArmSpec {
  id: string;
  name: string;
  description?: string;
}

export interface CohortSpec {
  id: string;
  name: string;
  description?: string;
  /** When set, this cohort is nested under that arm. Omitted = study-wide. */
  armId?: string;
}

export interface PopulationAllocationBase {
  armId: string;
  cohortId?: string;
  siteIds?: string[];
  enrollmentWeeks?: number;
  screeningFailureRate?: number;
  dropoutRate?: number;
}

export type PopulationAllocation =
  | (PopulationAllocationBase & { mode: "counts"; subjectCount: number })
  | (PopulationAllocationBase & { mode: "proportions"; proportion: number });

export interface PopulationCatalog {
  arms: ArmSpec[];
  cohorts: CohortSpec[];
  allocations: PopulationAllocation[];
}

/**
 * Constrained allow-list / deny-list. Omitted object or omitted field means
 * shared on that dimension. Empty include arrays are invalid, not "nobody".
 */
export interface RuleApplicability {
  includeArmIds?: string[];
  excludeArmIds?: string[];
  includeCohortIds?: string[];
  excludeCohortIds?: string[];
}

export interface CollectionRule extends VisitCollectionSpec {
  ruleId: string;
  applicability?: RuleApplicability;
}

export interface ScheduleRule {
  ruleId: string;
  visitId: string;
  visitName: string;
  dayOffset: number;
  isScreening?: boolean;
  applicability?: RuleApplicability;
  collections: CollectionRule[];
}

export const UNRESOLVED_RULE_REASONS = [
  "unknown_predicate",
  "conflicting_statements",
  "unsupported_expression",
  "empty_include",
  "unknown_population_id",
  "overlapping_rules",
  "crossover_or_adaptive",
  "missing_allocation",
] as const;

export type UnresolvedRuleReason = (typeof UNRESOLVED_RULE_REASONS)[number];

export interface UnresolvedRule {
  ruleId: string;
  reason: UnresolvedRuleReason;
  message: string;
  citation?: { page?: number; excerpt: string };
}

export interface StudyPlanV2 {
  schemaVersion: 2;
  studyCode: string;
  title: string;
  isFictional: boolean;
  description: string;
  centralLabName: string;
  destinations: StudyPlan["destinations"];
  tubeTypes: StudyPlan["tubeTypes"];
  defaultEnrollment: EnrollmentParams;
  defaultAssumptions: LossAssumptions;
  populations: PopulationCatalog;
  scheduleRules: ScheduleRule[];
  unresolvedRules: UnresolvedRule[];
}

export interface PopulationMembership {
  armId: string;
  cohortId?: string;
}

export function isSharedApplicability(
  applicability: RuleApplicability | undefined
): boolean {
  if (applicability === undefined) return true;
  return (
    applicability.includeArmIds === undefined &&
    applicability.excludeArmIds === undefined &&
    applicability.includeCohortIds === undefined &&
    applicability.excludeCohortIds === undefined
  );
}

export function emptyIncludeIsUnresolved(
  applicability: RuleApplicability
): boolean {
  return (
    (applicability.includeArmIds !== undefined &&
      applicability.includeArmIds.length === 0) ||
    (applicability.includeCohortIds !== undefined &&
      applicability.includeCohortIds.length === 0)
  );
}

export function includeExcludeOverlap(
  applicability: RuleApplicability
): string[] {
  const overlaps: string[] = [];
  const armIncludes = new Set(applicability.includeArmIds ?? []);
  for (const id of applicability.excludeArmIds ?? []) {
    if (armIncludes.has(id)) overlaps.push(id);
  }
  const cohortIncludes = new Set(applicability.includeCohortIds ?? []);
  for (const id of applicability.excludeCohortIds ?? []) {
    if (cohortIncludes.has(id)) overlaps.push(id);
  }
  return overlaps;
}

/**
 * AND of specified dimensions. A participant with no cohort does not match
 * includeCohortIds and is not removed by excludeCohortIds.
 */
export function participantMatchesApplicability(
  membership: PopulationMembership,
  applicability: RuleApplicability | undefined
): boolean {
  if (isSharedApplicability(applicability) || applicability === undefined) {
    return true;
  }
  if (emptyIncludeIsUnresolved(applicability)) return false;
  if (includeExcludeOverlap(applicability).length > 0) return false;

  if (applicability.includeArmIds !== undefined) {
    if (!applicability.includeArmIds.includes(membership.armId)) return false;
  }
  if (applicability.excludeArmIds !== undefined) {
    if (applicability.excludeArmIds.includes(membership.armId)) return false;
  }
  if (applicability.includeCohortIds !== undefined) {
    if (
      membership.cohortId === undefined ||
      !applicability.includeCohortIds.includes(membership.cohortId)
    ) {
      return false;
    }
  }
  if (
    applicability.excludeCohortIds !== undefined &&
    membership.cohortId !== undefined &&
    applicability.excludeCohortIds.includes(membership.cohortId)
  ) {
    return false;
  }
  return true;
}

export function inheritedCollectionApplicability(
  visit: RuleApplicability | undefined,
  collection: RuleApplicability | undefined
): RuleApplicability | undefined {
  if (collection !== undefined) return collection;
  return visit;
}

export function proportionsSumToOne(proportions: number[]): boolean {
  const sum = proportions.reduce((total, p) => total + p, 0);
  return Math.abs(sum - 1) <= ALLOCATION_PROPORTION_EPSILON;
}

/** Hamilton largest-remainder. Ties go to the earlier allocation index. */
export function allocateByLargestRemainder(
  total: number,
  proportions: number[]
): number[] {
  if (total < 0 || !Number.isInteger(total)) {
    throw new RangeError("total must be a non-negative integer.");
  }
  const raw = proportions.map((p) => p * total);
  const counts = raw.map((x) => Math.floor(x));
  const remaining = total - counts.reduce((sum, n) => sum + n, 0);
  if (remaining > proportions.length) {
    throw new RangeError("proportions must sum to about 1 to allocate a remainder.");
  }
  const order = raw
    .map((x, index) => ({ index, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (let k = 0; k < remaining; k++) {
    counts[order[k].index] += 1;
  }
  return counts;
}

export function mapV1VisitRuleId(visitId: string): string {
  return `visit:${visitId}`;
}

export function mapV1CollectionRuleId(
  visitId: string,
  collectionIndex: number,
  tubeCode: string
): string {
  return `visit:${visitId}:collection:${collectionIndex}:${tubeCode}`;
}

/**
 * Deterministic in-memory v2 view of a parsed v1 study. Does not rewrite
 * files and must not change v1 entity identity used by the engine.
 */
export function mapStudyPlanV1ToV2(study: StudyPlan): StudyPlanV2 {
  const scheduleRules: ScheduleRule[] = study.visits.map((visit) => ({
    ruleId: mapV1VisitRuleId(visit.id),
    visitId: visit.id,
    visitName: visit.name,
    dayOffset: visit.dayOffset,
    ...(visit.isScreening !== undefined ? { isScreening: visit.isScreening } : {}),
    collections: visit.collections.map((collection, index) =>
      mapV1Collection(visit.id, index, collection)
    ),
  }));

  return {
    schemaVersion: SCHEMA_VERSION_V2,
    studyCode: study.studyCode,
    title: study.title,
    isFictional: study.isFictional,
    description: study.description,
    centralLabName: study.centralLabName,
    destinations: study.destinations,
    tubeTypes: study.tubeTypes,
    defaultEnrollment: study.defaultEnrollment,
    defaultAssumptions: study.defaultAssumptions,
    populations: {
      arms: [{ id: V1_IMPLICIT_ARM_ID, name: V1_IMPLICIT_ARM_NAME }],
      cohorts: [],
      allocations: [
        {
          mode: "counts",
          armId: V1_IMPLICIT_ARM_ID,
          subjectCount: study.defaultEnrollment.subjectCount,
        },
      ],
    },
    scheduleRules,
    unresolvedRules: [],
  };
}

function mapV1Collection(
  visitId: string,
  index: number,
  collection: VisitCollectionSpec
): CollectionRule {
  const routing: TubeRouting =
    collection.routing.mode === "direct"
      ? { mode: "direct", destinationId: collection.routing.destinationId }
      : {
          mode: "split",
          aliquots: collection.routing.aliquots.map((aliquot) => ({ ...aliquot })),
        };

  return {
    ruleId: mapV1CollectionRuleId(visitId, index, collection.tubeCode),
    tubeCode: collection.tubeCode,
    tubesPerVisit: collection.tubesPerVisit,
    storageCondition: collection.storageCondition,
    stabilityHours: collection.stabilityHours,
    routing,
  };
}
