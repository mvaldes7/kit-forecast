import {
  addAliquot,
  addCollection,
  defaultCollection,
  isDraftRecord,
  readDestinationOptions,
  removeAliquot,
  removeCollection,
  setAliquotField,
  setCollectionField,
  setCollectionRoutingMode,
  setDirectDestination,
} from "./reviewDraft.js";
import {
  ALLOCATION_PROPORTION_EPSILON,
  emptyIncludeIsUnresolved,
  includeExcludeOverlap,
  isSharedApplicability,
  type RuleApplicability,
} from "./schemaV2.js";
import type { ParseStudyResult } from "./types.js";

const MAX_ARMS = 20;
const MAX_COHORTS = 40;
const MAX_ALLOCATIONS = 40;
const MAX_SCHEDULE_RULES = 60;

export function isV2Draft(draft: Record<string, unknown> | null): boolean {
  return Boolean(draft && draft.schemaVersion === 2);
}

function asArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

function recordAt(list: unknown[] | null, index: number): Record<string, unknown> | null {
  if (!list || index < 0 || index >= list.length) return null;
  const item = list[index];
  return isDraftRecord(item) ? item : null;
}

function ensurePopulations(draft: Record<string, unknown>): Record<string, unknown> {
  if (!isDraftRecord(draft.populations)) {
    draft.populations = { arms: [], cohorts: [], allocations: [] };
  }
  const pop = draft.populations as Record<string, unknown>;
  if (!Array.isArray(pop.arms)) pop.arms = [];
  if (!Array.isArray(pop.cohorts)) pop.cohorts = [];
  if (!Array.isArray(pop.allocations)) pop.allocations = [];
  return pop;
}

export function armList(draft: Record<string, unknown>): unknown[] | null {
  if (!isDraftRecord(draft.populations)) return null;
  return asArray(draft.populations.arms);
}

export function cohortList(draft: Record<string, unknown>): unknown[] | null {
  if (!isDraftRecord(draft.populations)) return null;
  return asArray(draft.populations.cohorts);
}

export function allocationList(draft: Record<string, unknown>): unknown[] | null {
  if (!isDraftRecord(draft.populations)) return null;
  return asArray(draft.populations.allocations);
}

export function scheduleRuleList(draft: Record<string, unknown>): unknown[] | null {
  return asArray(draft.scheduleRules);
}

export function unresolvedRuleList(draft: Record<string, unknown>): unknown[] | null {
  return asArray(draft.unresolvedRules);
}

export function readArmOptions(
  draft: Record<string, unknown>
): Array<{ id: string; name: string }> {
  const list = armList(draft);
  if (!list) return [];
  const out: Array<{ id: string; name: string }> = [];
  for (const item of list) {
    if (!isDraftRecord(item) || typeof item.id !== "string" || item.id.trim() === "") continue;
    const name =
      typeof item.name === "string" && item.name.trim() ? item.name.trim() : item.id;
    out.push({ id: item.id, name });
  }
  return out;
}

export function readCohortOptions(
  draft: Record<string, unknown>
): Array<{ id: string; name: string; armId?: string }> {
  const list = cohortList(draft);
  if (!list) return [];
  const out: Array<{ id: string; name: string; armId?: string }> = [];
  for (const item of list) {
    if (!isDraftRecord(item) || typeof item.id !== "string" || item.id.trim() === "") continue;
    const name =
      typeof item.name === "string" && item.name.trim() ? item.name.trim() : item.id;
    out.push({
      id: item.id,
      name,
      ...(typeof item.armId === "string" && item.armId.trim() ? { armId: item.armId } : {}),
    });
  }
  return out;
}

function uniqueId(prefix: string, existing: Set<string>): string {
  let n = existing.size + 1;
  let candidate = `${prefix}${n}`;
  while (existing.has(candidate)) {
    n += 1;
    candidate = `${prefix}${n}`;
  }
  return candidate;
}

function replaceIdInArray(arr: unknown, from: string, to: string): void {
  if (!Array.isArray(arr)) return;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] === from) arr[i] = to;
  }
}

function renameApplicabilityId(
  applicability: unknown,
  kind: "arm" | "cohort",
  from: string,
  to: string
): void {
  if (!isDraftRecord(applicability)) return;
  if (kind === "arm") {
    replaceIdInArray(applicability.includeArmIds, from, to);
    replaceIdInArray(applicability.excludeArmIds, from, to);
  } else {
    replaceIdInArray(applicability.includeCohortIds, from, to);
    replaceIdInArray(applicability.excludeCohortIds, from, to);
  }
}

function cascadePopulationIdRename(
  draft: Record<string, unknown>,
  kind: "arm" | "cohort",
  from: string,
  to: string
): void {
  if (!from || !to || from === to) return;
  if (kind === "arm") {
    for (const cohort of cohortList(draft) ?? []) {
      if (isDraftRecord(cohort) && cohort.armId === from) {
        cohort.armId = to;
      }
    }
  }
  for (const alloc of allocationList(draft) ?? []) {
    if (!isDraftRecord(alloc)) continue;
    if (kind === "arm" && alloc.armId === from) alloc.armId = to;
    if (kind === "cohort" && alloc.cohortId === from) alloc.cohortId = to;
  }
  for (const rule of scheduleRuleList(draft) ?? []) {
    if (!isDraftRecord(rule)) continue;
    renameApplicabilityId(rule.applicability, kind, from, to);
    if (Array.isArray(rule.collections)) {
      for (const col of rule.collections) {
        if (isDraftRecord(col)) {
          renameApplicabilityId(col.applicability, kind, from, to);
        }
      }
    }
  }
}

export function canAddArm(draft: Record<string, unknown>): boolean {
  const arms = armList(draft);
  return !arms || arms.length < MAX_ARMS;
}

export function addArm(draft: Record<string, unknown>): void {
  const pop = ensurePopulations(draft);
  const arms = pop.arms as unknown[];
  if (arms.length >= MAX_ARMS) return;
  const existing = new Set<string>();
  for (const arm of arms) {
    if (isDraftRecord(arm) && typeof arm.id === "string") existing.add(arm.id);
  }
  const id = uniqueId("arm-", existing);
  arms.push({
    id,
    name: `Arm ${arms.length + 1}`,
  });
}

export function removeArm(draft: Record<string, unknown>, armIndex: number): void {
  const arms = armList(draft);
  if (!arms || arms.length <= 1) return;
  if (armIndex < 0 || armIndex >= arms.length) return;
  arms.splice(armIndex, 1);
}

export function setArmField(
  draft: Record<string, unknown>,
  armIndex: number,
  key: "id" | "name" | "description",
  value: string
): void {
  const arm = recordAt(armList(draft), armIndex);
  if (!arm) return;
  if (key === "id") {
    const trimmed = value.trim();
    if (!trimmed) return;
    const prev = typeof arm.id === "string" ? arm.id : "";
    if (prev !== trimmed) {
      cascadePopulationIdRename(draft, "arm", prev, trimmed);
    }
    arm.id = trimmed;
    return;
  }
  if (key === "description" && value.trim() === "") {
    delete arm.description;
    return;
  }
  arm[key] = value;
}

export function canAddCohort(draft: Record<string, unknown>): boolean {
  const cohorts = cohortList(draft);
  return !cohorts || cohorts.length < MAX_COHORTS;
}

export function addCohort(draft: Record<string, unknown>): void {
  const pop = ensurePopulations(draft);
  const cohorts = pop.cohorts as unknown[];
  if (cohorts.length >= MAX_COHORTS) return;
  const existing = new Set<string>();
  for (const cohort of cohorts) {
    if (isDraftRecord(cohort) && typeof cohort.id === "string") existing.add(cohort.id);
  }
  const id = uniqueId("cohort-", existing);
  cohorts.push({
    id,
    name: `Cohort ${cohorts.length + 1}`,
  });
}

export function removeCohort(draft: Record<string, unknown>, cohortIndex: number): void {
  const cohorts = cohortList(draft);
  if (!cohorts || cohortIndex < 0 || cohortIndex >= cohorts.length) return;
  cohorts.splice(cohortIndex, 1);
}

export function setCohortField(
  draft: Record<string, unknown>,
  cohortIndex: number,
  key: "id" | "name" | "description" | "armId",
  value: string
): void {
  const cohort = recordAt(cohortList(draft), cohortIndex);
  if (!cohort) return;
  if (key === "id") {
    const trimmed = value.trim();
    if (!trimmed) return;
    const prev = typeof cohort.id === "string" ? cohort.id : "";
    if (prev !== trimmed) {
      cascadePopulationIdRename(draft, "cohort", prev, trimmed);
    }
    cohort.id = trimmed;
    return;
  }
  if (key === "armId") {
    if (value.trim() === "") {
      delete cohort.armId;
    } else {
      cohort.armId = value;
    }
    return;
  }
  if (key === "description" && value.trim() === "") {
    delete cohort.description;
    return;
  }
  cohort[key] = value;
}

export function detectAllocationMode(
  draft: Record<string, unknown>
): "counts" | "proportions" | "mixed" | "none" {
  const allocs = allocationList(draft) ?? [];
  if (allocs.length === 0) return "none";
  let hasCounts = false;
  let hasProportions = false;
  for (const item of allocs) {
    if (!isDraftRecord(item)) continue;
    if (item.mode === "counts") hasCounts = true;
    else if (item.mode === "proportions") hasProportions = true;
  }
  if (hasCounts && hasProportions) return "mixed";
  if (hasProportions) return "proportions";
  if (hasCounts) return "counts";
  return "none";
}

export function canAddAllocation(draft: Record<string, unknown>): boolean {
  const allocs = allocationList(draft);
  return !allocs || allocs.length < MAX_ALLOCATIONS;
}

export function addAllocation(draft: Record<string, unknown>): void {
  const pop = ensurePopulations(draft);
  const allocs = pop.allocations as unknown[];
  if (allocs.length >= MAX_ALLOCATIONS) return;
  const arms = readArmOptions(draft);
  const mode = detectAllocationMode(draft) === "proportions" ? "proportions" : "counts";
  const armId = arms[0]?.id ?? "arm-1";
  if (mode === "proportions") {
    allocs.push({ mode: "proportions", armId, proportion: 0 });
  } else {
    allocs.push({ mode: "counts", armId, subjectCount: 0 });
  }
}

export function removeAllocation(draft: Record<string, unknown>, allocIndex: number): void {
  const allocs = allocationList(draft);
  if (!allocs || allocs.length <= 1) return;
  if (allocIndex < 0 || allocIndex >= allocs.length) return;
  allocs.splice(allocIndex, 1);
}

export function setAllocationMode(
  draft: Record<string, unknown>,
  mode: "counts" | "proportions"
): void {
  const pop = ensurePopulations(draft);
  const allocs = pop.allocations as unknown[];
  const totalSubjects =
    isDraftRecord(draft.defaultEnrollment) &&
    typeof draft.defaultEnrollment.subjectCount === "number" &&
    draft.defaultEnrollment.subjectCount > 0
      ? draft.defaultEnrollment.subjectCount
      : 100;

  for (const item of allocs) {
    if (!isDraftRecord(item)) continue;
    if (mode === "counts") {
      const currentProp = typeof item.proportion === "number" ? item.proportion : 0;
      const count =
        typeof item.subjectCount === "number"
          ? item.subjectCount
          : Math.round(currentProp * totalSubjects);
      delete item.proportion;
      item.mode = "counts";
      item.subjectCount = Math.max(0, count);
    } else {
      const currentCount = typeof item.subjectCount === "number" ? item.subjectCount : 0;
      const prop =
        typeof item.proportion === "number"
          ? item.proportion
          : Number((currentCount / totalSubjects).toFixed(4));
      delete item.subjectCount;
      item.mode = "proportions";
      item.proportion = Math.max(0, Math.min(1, prop));
    }
  }
}

export function setAllocationField(
  draft: Record<string, unknown>,
  allocIndex: number,
  key:
    | "armId"
    | "cohortId"
    | "subjectCount"
    | "proportion"
    | "enrollmentWeeks"
    | "screeningFailureRate"
    | "dropoutRate",
  value: string | number | undefined
): void {
  const alloc = recordAt(allocationList(draft), allocIndex);
  if (!alloc) return;
  if (value === undefined || value === "") {
    if (
      key === "cohortId" ||
      key === "enrollmentWeeks" ||
      key === "screeningFailureRate" ||
      key === "dropoutRate"
    ) {
      delete alloc[key];
    }
    return;
  }
  alloc[key] = value;
}

function existingScheduleVisitIds(draft: Record<string, unknown>): Set<string> {
  const ids = new Set<string>();
  for (const rule of scheduleRuleList(draft) ?? []) {
    if (isDraftRecord(rule) && typeof rule.visitId === "string") ids.add(rule.visitId);
  }
  return ids;
}

function existingScheduleRuleIds(draft: Record<string, unknown>): Set<string> {
  const ids = new Set<string>();
  for (const rule of scheduleRuleList(draft) ?? []) {
    if (isDraftRecord(rule) && typeof rule.ruleId === "string") ids.add(rule.ruleId);
    if (isDraftRecord(rule) && Array.isArray(rule.collections)) {
      for (const col of rule.collections) {
        if (isDraftRecord(col) && typeof col.ruleId === "string") ids.add(col.ruleId);
      }
    }
  }
  return ids;
}

export function canAddScheduleRule(draft: Record<string, unknown>): boolean {
  const rules = scheduleRuleList(draft);
  return !rules || rules.length < MAX_SCHEDULE_RULES;
}

export function addScheduleRule(draft: Record<string, unknown>): void {
  if (!Array.isArray(draft.scheduleRules)) {
    draft.scheduleRules = [];
  }
  const rules = draft.scheduleRules as unknown[];
  if (rules.length >= MAX_SCHEDULE_RULES) return;
  const visitId = uniqueId("V", existingScheduleVisitIds(draft));
  const ruleIds = existingScheduleRuleIds(draft);
  const ruleId = uniqueId(`visit-${visitId}-`, ruleIds);
  ruleIds.add(ruleId);
  const colRuleId = uniqueId(`col-${visitId}-`, ruleIds);
  const col = {
    ruleId: colRuleId,
    ...defaultCollection(draft),
  };
  rules.push({
    ruleId,
    visitId,
    visitName: "New visit",
    dayOffset: 0,
    isScreening: false,
    collections: [col],
  });
}

export function removeScheduleRule(draft: Record<string, unknown>, ruleIndex: number): void {
  const rules = scheduleRuleList(draft);
  if (!rules || rules.length <= 1) return;
  if (ruleIndex < 0 || ruleIndex >= rules.length) return;
  rules.splice(ruleIndex, 1);
}

export function setScheduleRuleField(
  draft: Record<string, unknown>,
  ruleIndex: number,
  key: "ruleId" | "visitId" | "visitName" | "dayOffset" | "isScreening",
  value: string | number | boolean
): void {
  const rule = recordAt(scheduleRuleList(draft), ruleIndex);
  if (!rule) return;
  rule[key] = value;
}

export function addScheduleCollection(draft: Record<string, unknown>, ruleIndex: number): void {
  const rule = recordAt(scheduleRuleList(draft), ruleIndex);
  if (!rule) return;
  const collections = Array.isArray(rule.collections)
    ? rule.collections
    : (rule.collections = []);
  const ruleIds = existingScheduleRuleIds(draft);
  const colRuleId = uniqueId("col-", ruleIds);
  const tempVisit = { collections };
  const tempDraft = {
    visits: [tempVisit],
    tubeTypes: draft.tubeTypes,
    destinations: draft.destinations,
  };
  addCollection(tempDraft, 0);
  const added = collections[collections.length - 1];
  if (isDraftRecord(added)) {
    added.ruleId = colRuleId;
  }
}

export function removeScheduleCollection(
  draft: Record<string, unknown>,
  ruleIndex: number,
  colIndex: number
): void {
  const rule = recordAt(scheduleRuleList(draft), ruleIndex);
  if (!rule || !Array.isArray(rule.collections)) return;
  const tempDraft = { visits: [{ collections: rule.collections }] };
  removeCollection(tempDraft, 0, colIndex);
}

export function setScheduleCollectionField(
  draft: Record<string, unknown>,
  ruleIndex: number,
  colIndex: number,
  key: "ruleId" | "tubeCode" | "tubesPerVisit" | "storageCondition" | "stabilityHours",
  value: string | number
): void {
  const rule = recordAt(scheduleRuleList(draft), ruleIndex);
  if (!rule || !Array.isArray(rule.collections)) return;
  if (key === "ruleId") {
    const col = recordAt(rule.collections, colIndex);
    if (col && typeof value === "string") col.ruleId = value;
    return;
  }
  const tempDraft = { visits: [{ collections: rule.collections }] };
  setCollectionField(tempDraft, 0, colIndex, key, value);
}

export function setScheduleCollectionRoutingMode(
  draft: Record<string, unknown>,
  ruleIndex: number,
  colIndex: number,
  mode: "direct" | "split"
): void {
  const rule = recordAt(scheduleRuleList(draft), ruleIndex);
  if (!rule || !Array.isArray(rule.collections)) return;
  const tempDraft = {
    visits: [{ collections: rule.collections }],
    destinations: draft.destinations,
  };
  setCollectionRoutingMode(tempDraft, 0, colIndex, mode);
}

export function setScheduleDirectDestination(
  draft: Record<string, unknown>,
  ruleIndex: number,
  colIndex: number,
  destinationId: string
): void {
  const rule = recordAt(scheduleRuleList(draft), ruleIndex);
  if (!rule || !Array.isArray(rule.collections)) return;
  const tempDraft = { visits: [{ collections: rule.collections }] };
  setDirectDestination(tempDraft, 0, colIndex, destinationId);
}

export function setScheduleAliquotField(
  draft: Record<string, unknown>,
  ruleIndex: number,
  colIndex: number,
  aliquotIndex: number,
  key: "id" | "label" | "destinationId" | "volumeMl" | "storageOverride" | "stabilityHoursOverride",
  value: string | number | undefined
): void {
  const rule = recordAt(scheduleRuleList(draft), ruleIndex);
  if (!rule || !Array.isArray(rule.collections)) return;
  const tempDraft = { visits: [{ collections: rule.collections }] };
  setAliquotField(tempDraft, 0, colIndex, aliquotIndex, key, value);
}

export function addScheduleAliquot(
  draft: Record<string, unknown>,
  ruleIndex: number,
  colIndex: number
): void {
  const rule = recordAt(scheduleRuleList(draft), ruleIndex);
  if (!rule || !Array.isArray(rule.collections)) return;
  const tempDraft = {
    visits: [{ collections: rule.collections }],
    destinations: draft.destinations,
  };
  addAliquot(tempDraft, 0, colIndex);
}

export function removeScheduleAliquot(
  draft: Record<string, unknown>,
  ruleIndex: number,
  colIndex: number,
  aliquotIndex: number
): void {
  const rule = recordAt(scheduleRuleList(draft), ruleIndex);
  if (!rule || !Array.isArray(rule.collections)) return;
  const tempDraft = { visits: [{ collections: rule.collections }] };
  removeAliquot(tempDraft, 0, colIndex, aliquotIndex);
}

export function readApplicability(record: Record<string, unknown> | null): RuleApplicability | undefined {
  if (!record || !isDraftRecord(record.applicability)) return undefined;
  const app = record.applicability;
  const readList = (k: string): string[] | undefined => {
    const raw = app[k];
    if (!Array.isArray(raw)) return undefined;
    return raw.filter((item): item is string => typeof item === "string");
  };
  const out: RuleApplicability = {};
  const incA = readList("includeArmIds");
  const excA = readList("excludeArmIds");
  const incC = readList("includeCohortIds");
  const excC = readList("excludeCohortIds");
  if (incA !== undefined) out.includeArmIds = incA;
  if (excA !== undefined) out.excludeArmIds = excA;
  if (incC !== undefined) out.includeCohortIds = incC;
  if (excC !== undefined) out.excludeCohortIds = excC;
  return out;
}

function cleanApplicability(applicability: RuleApplicability | undefined): RuleApplicability | undefined {
  if (!applicability) return undefined;
  const out: RuleApplicability = {};
  if (applicability.includeArmIds !== undefined) out.includeArmIds = [...applicability.includeArmIds];
  if (applicability.excludeArmIds && applicability.excludeArmIds.length > 0) {
    out.excludeArmIds = [...applicability.excludeArmIds];
  }
  if (applicability.includeCohortIds !== undefined) {
    out.includeCohortIds = [...applicability.includeCohortIds];
  }
  if (applicability.excludeCohortIds && applicability.excludeCohortIds.length > 0) {
    out.excludeCohortIds = [...applicability.excludeCohortIds];
  }
  if (
    out.includeArmIds === undefined &&
    out.excludeArmIds === undefined &&
    out.includeCohortIds === undefined &&
    out.excludeCohortIds === undefined
  ) {
    return undefined;
  }
  return out;
}

export function setScheduleRuleApplicability(
  draft: Record<string, unknown>,
  ruleIndex: number,
  applicability: RuleApplicability | undefined
): void {
  const rule = recordAt(scheduleRuleList(draft), ruleIndex);
  if (!rule) return;
  const cleaned = cleanApplicability(applicability);
  if (!cleaned) {
    delete rule.applicability;
  } else {
    rule.applicability = cleaned;
  }
}

export function setScheduleCollectionApplicability(
  draft: Record<string, unknown>,
  ruleIndex: number,
  colIndex: number,
  applicability: RuleApplicability | undefined
): void {
  const rule = recordAt(scheduleRuleList(draft), ruleIndex);
  if (!rule || !Array.isArray(rule.collections)) return;
  const col = recordAt(rule.collections, colIndex);
  if (!col) return;
  const cleaned = cleanApplicability(applicability);
  if (!cleaned) {
    delete col.applicability;
  } else {
    col.applicability = cleaned;
  }
}

export function removeUnresolvedRule(draft: Record<string, unknown>, index: number): void {
  const list = unresolvedRuleList(draft);
  if (!list || index < 0 || index >= list.length) return;
  list.splice(index, 1);
}

export interface ApplicabilityBadgeInfo {
  label: string;
  kind: "shared" | "inherited" | "scoped" | "unresolved";
}

function formatIdList(
  ids: string[],
  lookup: Map<string, string>
): string {
  return ids.map((id) => lookup.get(id) ?? id).join(", ");
}

export function describeApplicability(
  applicability: RuleApplicability | undefined,
  arms: Array<{ id: string; name: string }>,
  cohorts: Array<{ id: string; name: string }>,
  isCollectionInherited = false
): ApplicabilityBadgeInfo {
  if (isCollectionInherited) {
    return { label: "Inherits visit applicability", kind: "inherited" };
  }
  if (isSharedApplicability(applicability) || !applicability) {
    return { label: "Shared: all participants", kind: "shared" };
  }
  if (emptyIncludeIsUnresolved(applicability)) {
    return { label: "Unresolved: empty include list", kind: "unresolved" };
  }
  const overlaps = includeExcludeOverlap(applicability);
  if (overlaps.length > 0) {
    return {
      label: `Conflict: ${overlaps.join(", ")} both included & excluded`,
      kind: "unresolved",
    };
  }

  const armNames = new Map(arms.map((a) => [a.id, a.name]));
  const cohortNames = new Map(cohorts.map((c) => [c.id, c.name]));
  const parts: string[] = [];
  if (applicability.includeArmIds?.length) {
    parts.push(`Arms: ${formatIdList(applicability.includeArmIds, armNames)}`);
  }
  if (applicability.excludeArmIds?.length) {
    parts.push(`Excl. arms: ${formatIdList(applicability.excludeArmIds, armNames)}`);
  }
  if (applicability.includeCohortIds?.length) {
    parts.push(`Cohorts: ${formatIdList(applicability.includeCohortIds, cohortNames)}`);
  }
  if (applicability.excludeCohortIds?.length) {
    parts.push(`Excl. cohorts: ${formatIdList(applicability.excludeCohortIds, cohortNames)}`);
  }
  return {
    label: parts.join(" · ") || "Shared: all participants",
    kind: "scoped",
  };
}

export interface GapOrOverlapWarning {
  id: string;
  kind: "gap" | "overlap" | "mismatch";
  message: string;
  targetId?: string;
}

export interface PopulationDiagnostics {
  allocationMode: "counts" | "proportions" | "mixed" | "none";
  targetSubjects: number;
  allocatedSubjects: number;
  totalProportion: number;
  isAllocationBalanced: boolean;
  warnings: GapOrOverlapWarning[];
}

export function computePopulationDiagnostics(
  draft: Record<string, unknown>,
  parsed: ParseStudyResult
): PopulationDiagnostics {
  const arms = readArmOptions(draft);
  const cohorts = readCohortOptions(draft);
  const allocs = allocationList(draft) ?? [];
  const allocationMode = detectAllocationMode(draft);
  const targetSubjects =
    isDraftRecord(draft.defaultEnrollment) &&
    typeof draft.defaultEnrollment.subjectCount === "number" &&
    Number.isFinite(draft.defaultEnrollment.subjectCount)
      ? draft.defaultEnrollment.subjectCount
      : 0;

  let allocatedSubjects = 0;
  let totalProportion = 0;
  const allocatedArmIds = new Set<string>();
  const allocatedCohortIds = new Set<string>();

  for (const raw of allocs) {
    if (!isDraftRecord(raw)) continue;
    if (typeof raw.armId === "string" && raw.armId.trim()) {
      allocatedArmIds.add(raw.armId);
    }
    if (typeof raw.cohortId === "string" && raw.cohortId.trim()) {
      allocatedCohortIds.add(raw.cohortId);
    }
    if (raw.mode === "counts" && typeof raw.subjectCount === "number" && Number.isFinite(raw.subjectCount)) {
      allocatedSubjects += raw.subjectCount;
    }
    if (raw.mode === "proportions" && typeof raw.proportion === "number" && Number.isFinite(raw.proportion)) {
      totalProportion += raw.proportion;
    }
  }

  let isAllocationBalanced = false;
  if (allocationMode === "counts") {
    isAllocationBalanced = allocs.length > 0 && allocatedSubjects === targetSubjects;
  } else if (allocationMode === "proportions") {
    isAllocationBalanced =
      allocs.length > 0 && Math.abs(totalProportion - 1) <= ALLOCATION_PROPORTION_EPSILON;
  }

  const warnings: GapOrOverlapWarning[] = [];

  if (allocationMode === "none") {
    warnings.push({
      id: "alloc-none",
      kind: "gap",
      message: "No enrollment allocations are defined. Add at least one allocation row.",
      targetId: "review-populations-allocations",
    });
  } else if (allocationMode === "mixed") {
    warnings.push({
      id: "alloc-mixed",
      kind: "mismatch",
      message: "Allocation rows mix subject counts and proportions. Switch all rows to one mode.",
      targetId: "review-populations-allocations",
    });
  } else if (allocationMode === "counts" && allocatedSubjects !== targetSubjects) {
    const diff = targetSubjects - allocatedSubjects;
    warnings.push({
      id: "alloc-count-mismatch",
      kind: "mismatch",
      message:
        diff > 0
          ? `Allocated ${allocatedSubjects} of ${targetSubjects} subjects (${diff} unallocated).`
          : `Allocated ${allocatedSubjects} of ${targetSubjects} subjects (${Math.abs(diff)} over target).`,
      targetId: "review-populations-allocations",
    });
  } else if (
    allocationMode === "proportions" &&
    Math.abs(totalProportion - 1) > ALLOCATION_PROPORTION_EPSILON
  ) {
    warnings.push({
      id: "alloc-prop-mismatch",
      kind: "mismatch",
      message: `Allocation proportions sum to ${totalProportion.toFixed(3)} instead of 1.000.`,
      targetId: "review-populations-allocations",
    });
  }

  for (const [idx, arm] of arms.entries()) {
    if (!allocatedArmIds.has(arm.id)) {
      warnings.push({
        id: `unallocated-arm-${arm.id}`,
        kind: "gap",
        message: `Arm "${arm.name}" (${arm.id}) has no enrollment allocation row.`,
        targetId: `review-arm-${idx}-id`,
      });
    }
  }

  for (const [idx, cohort] of cohorts.entries()) {
    if (cohorts.length > 0 && !allocatedCohortIds.has(cohort.id)) {
      warnings.push({
        id: `unallocated-cohort-${cohort.id}`,
        kind: "gap",
        message: `Cohort "${cohort.name}" (${cohort.id}) has no dedicated allocation row.`,
        targetId: `review-cohort-${idx}-id`,
      });
    }
  }

  if (parsed.ok && parsed.schemaVersion === 2) {
    for (const rule of parsed.study.unresolvedRules) {
      if (rule.reason === "overlapping_rules") {
        warnings.push({
          id: `overlap-${rule.ruleId}`,
          kind: "overlap",
          message: rule.message,
          targetId: "review-unresolved",
        });
      }
    }
  }

  // Also check if destinations are empty so editor helpers stay consistent
  void readDestinationOptions(draft);

  return {
    allocationMode,
    targetSubjects,
    allocatedSubjects,
    totalProportion,
    isAllocationBalanced,
    warnings,
  };
}
