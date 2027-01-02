import {
  allocateByLargestRemainder,
  inheritedCollectionApplicability,
  mapStudyPlanV1ToV2,
  participantMatchesApplicability,
  type PopulationMembership,
  type ScheduleRule,
  type StudyPlanV2,
} from "../study/schemaV2";
import {
  MAX_GENERATED_PRIMARY_TUBES,
  type EnrollmentParams,
  type StorageCondition,
  type StudyPlan,
} from "../study/types";
import {
  addDaysUtc,
  diffWeeksUtc,
  formatIsoDateUtc,
  parseIsoDateUtc,
  startOfWeekUtc,
} from "./dates";

export interface ForecastOptions {
  /**
   * When true, unresolved rules are excluded instead of blocking the forecast.
   * Defaults to false so unknown/conflicting applicability never silently runs.
   */
  allowUnresolvedExploratory?: boolean;
}

export interface PlannedDestinationItem {
  id: string;
  parentTubeId: string;
  subjectId: string;
  siteId: string;
  armId: string;
  cohortId?: string;
  visitId: string;
  visitName: string;
  tubeCode: string;
  destinationId: string;
  isAliquot: boolean;
  aliquotLabel: string;
  storageCondition: StorageCondition;
  stabilityHours: number;
  collectionDate: string;
  weekIndex: number;
  weekStartDate: string;
  outboundShipmentKey: string | null; // null for direct whole-tube shipments
}

export interface PlannedPrimaryTube {
  id: string;
  subjectId: string;
  siteId: string;
  armId: string;
  cohortId?: string;
  visitId: string;
  visitName: string;
  dayOffset: number;
  tubeCode: string;
  storageCondition: StorageCondition;
  stabilityHours: number;
  collectionDate: string;
  weekIndex: number;
  weekStartDate: string;
  routingMode: "direct" | "split";
  directDestinationId: string | null;
  inboundShipmentKey: string;
  childItems: PlannedDestinationItem[];
}

export interface PlannedShipment {
  key: string;
  id: string;
  direction: "inbound" | "direct" | "outbound";
  originLabel: string;
  destinationId: string;
  destinationLabel: string;
  siteId: string | null;
  weekIndex: number;
  weekStartDate: string;
  storageConditions: StorageCondition[];
  itemIds: string[]; // tube IDs for inbound/direct; aliquot IDs for outbound
  itemCount: number;
}

export interface WeeklyForecast {
  weekIndex: number;
  weekNumber: number; // 1-based
  weekStartDate: string;
  primaryTubesTotal: number;
  aliquotsCreatedTotal: number;
  destinationItemsTotal: number;
  byTubeCode: Record<string, number>;
  byDestination: Record<string, number>;
  bySite: Record<string, number>;
  byArm: Record<string, number>;
  byCohort: Record<string, number>;
  bySiteTubeCode: Record<string, Record<string, number>>;
  bySiteDestination: Record<string, Record<string, number>>;
}

export interface ForecastResult {
  ok: true;
  enrolledSubjectCount: number;
  screenFailedSubjectCount: number;
  totalScreenedSubjects: number;
  dropoutSubjectCount: number;
  sites: string[];
  arms: Array<{ id: string; name: string }>;
  cohorts: Array<{ id: string; name: string; armId?: string }>;
  firstWeekStartDate: string;
  totalWeeks: number;
  primaryTubes: PlannedPrimaryTube[];
  destinationItems: PlannedDestinationItem[];
  shipments: PlannedShipment[];
  weekly: WeeklyForecast[];
  totalsByTubeCode: Record<string, number>;
  totalsByDestination: Record<string, number>;
  totalsBySite: Record<string, number>;
  totalsByArm: Record<string, number>;
  totalsByCohort: Record<string, number>;
  excludedUnresolvedRuleIds: string[];
  totalPrimaryTubes: number;
  totalAliquotsCreated: number;
  totalDestinationItems: number;
}

export interface ForecastError {
  ok: false;
  message: string;
}

export function buildForecast(
  studyInput: StudyPlan | StudyPlanV2,
  enrollment: EnrollmentParams,
  options: ForecastOptions = {}
): ForecastResult | ForecastError {
  const study: StudyPlanV2 =
    studyInput.schemaVersion === 1 ? mapStudyPlanV1ToV2(studyInput) : studyInput;

  const unresolvedIds = new Set(study.unresolvedRules.map((r) => r.ruleId));
  if (unresolvedIds.size > 0 && !options.allowUnresolvedExploratory) {
    return {
      ok: false,
      message: `Study plan has ${unresolvedIds.size} unresolved population or applicability rule${
        unresolvedIds.size === 1 ? "" : "s"
      }. Resolve them in Review before running a trusted forecast.`,
    };
  }

  const startUtc = parseIsoDateUtc(enrollment.startDate);
  const siteCount = Math.max(1, Math.round(enrollment.siteCount));
  const enrolledCount = Math.max(1, Math.round(enrollment.subjectCount));
  const defaultEnrollmentWeeks = Math.max(1, Math.round(enrollment.enrollmentWeeks));

  const defaultSites = Array.from({ length: siteCount }, (_, i) =>
    `Site ${String(i + 1).padStart(2, "0")}`
  );

  const allocations = study.populations.allocations;
  if (allocations.length === 0) {
    return {
      ok: false,
      message: "Study plan has no population allocations.",
    };
  }

  // Compute integer subject counts per allocation row
  let allocSubjectCounts: number[];
  if (allocations[0].mode === "counts") {
    const rawCounts = allocations.map((a) => (a.mode === "counts" ? a.subjectCount : 0));
    const rawSum = rawCounts.reduce((sum, n) => sum + n, 0);
    if (rawSum === enrolledCount) {
      allocSubjectCounts = rawCounts;
    } else if (rawSum > 0) {
      allocSubjectCounts = allocateByLargestRemainder(
        enrolledCount,
        rawCounts.map((c) => c / rawSum)
      );
    } else {
      allocSubjectCounts = allocateByLargestRemainder(
        enrolledCount,
        allocations.map(() => 1 / allocations.length)
      );
    }
  } else {
    allocSubjectCounts = allocateByLargestRemainder(
      enrolledCount,
      allocations.map((a) => (a.mode === "proportions" ? a.proportion : 0))
    );
  }

  // Collect all site labels (explicit siteIds + global Site 01..NN when any row omits siteIds)
  const siteSet = new Set<string>();
  let usesDefaultSites = false;
  for (const alloc of allocations) {
    if (alloc.siteIds && alloc.siteIds.length > 0) {
      for (const s of alloc.siteIds) siteSet.add(s);
    } else {
      usesDefaultSites = true;
    }
  }
  if (usesDefaultSites) {
    for (const s of defaultSites) siteSet.add(s);
  }
  const sites = [...siteSet];

  // Filter out unresolved rules if exploratory mode is enabled
  const activeScheduleRules = study.scheduleRules
    .filter((rule) => !unresolvedIds.has(rule.ruleId))
    .slice()
    .sort((a, b) => a.dayOffset - b.dayOffset);

  const eligibleRulesForMembership = (
    membership: PopulationMembership
  ): { screening: ScheduleRule[]; postScreening: ScheduleRule[] } => {
    const screening: ScheduleRule[] = [];
    const postScreening: ScheduleRule[] = [];
    for (const rule of activeScheduleRules) {
      if (!participantMatchesApplicability(membership, rule.applicability)) continue;
      const eligibleCollections = rule.collections.filter(
        (col) =>
          !unresolvedIds.has(col.ruleId) &&
          participantMatchesApplicability(
            membership,
            inheritedCollectionApplicability(rule.applicability, col.applicability)
          )
      );
      if (eligibleCollections.length === 0) continue;
      const filteredRule: ScheduleRule = { ...rule, collections: eligibleCollections };
      if (rule.isScreening === true || rule.dayOffset < 0) {
        screening.push(filteredRule);
      } else {
        postScreening.push(filteredRule);
      }
    }
    return { screening, postScreening };
  };

  interface ResolvedAllocationPlan {
    membership: PopulationMembership;
    enrolledSubjects: number;
    screenFailedSubjects: number;
    dropoutSubjects: number;
    enrollmentDays: number;
    rowSites: string[];
    screeningRules: ScheduleRule[];
    postScreeningRules: ScheduleRule[];
  }

  const allocPlans: ResolvedAllocationPlan[] = allocations.map((alloc, idx) => {
    const membership: PopulationMembership = {
      armId: alloc.armId,
      ...(alloc.cohortId ? { cohortId: alloc.cohortId } : {}),
    };
    const { screening, postScreening } = eligibleRulesForMembership(membership);
    const allocEnrolled = allocSubjectCounts[idx];
    const sfRate = Math.min(
      0.9,
      Math.max(0, alloc.screeningFailureRate ?? enrollment.screeningFailureRate)
    );
    const allocScreenFailed =
      screening.length > 0 && sfRate > 0 && allocEnrolled > 0
        ? Math.round((allocEnrolled * sfRate) / (1 - sfRate))
        : 0;
    const dropoutRate = Math.min(0.9, Math.max(0, alloc.dropoutRate ?? enrollment.dropoutRate));
    const allocDropouts =
      postScreening.length > 1 && allocEnrolled > 0 ? Math.round(allocEnrolled * dropoutRate) : 0;
    const allocWeeks = Math.max(1, Math.round(alloc.enrollmentWeeks ?? defaultEnrollmentWeeks));
    const rowSites = alloc.siteIds && alloc.siteIds.length > 0 ? alloc.siteIds : defaultSites;

    return {
      membership,
      enrolledSubjects: allocEnrolled,
      screenFailedSubjects: allocScreenFailed,
      dropoutSubjects: allocDropouts,
      enrollmentDays: allocWeeks * 7,
      rowSites,
      screeningRules: screening,
      postScreeningRules: postScreening,
    };
  });

  // Safety cap pre-check across all allocation rows
  let estimatedPrimaryTubes = 0;
  for (const plan of allocPlans) {
    const tubesPerEnrolled = [...plan.screeningRules, ...plan.postScreeningRules].reduce(
      (sum, r) => sum + r.collections.reduce((s, c) => s + c.tubesPerVisit, 0),
      0
    );
    const tubesPerSf = plan.screeningRules.reduce(
      (sum, r) => sum + r.collections.reduce((s, c) => s + c.tubesPerVisit, 0),
      0
    );
    estimatedPrimaryTubes +=
      plan.enrolledSubjects * tubesPerEnrolled + plan.screenFailedSubjects * tubesPerSf;
  }
  if (estimatedPrimaryTubes > MAX_GENERATED_PRIMARY_TUBES) {
    return {
      ok: false,
      message: `Forecast would generate more than ${MAX_GENERATED_PRIMARY_TUBES.toLocaleString()} primary tubes. Reduce subjects, screening failure rate, or tubes per visit to keep the browser responsive.`,
    };
  }

  const destMap = new Map(study.destinations.map((d) => [d.id, d]));

  interface RawTubeDraft {
    id: string;
    subjectId: string;
    siteId: string;
    armId: string;
    cohortId?: string;
    visitId: string;
    visitName: string;
    dayOffset: number;
    tubeCode: string;
    storageCondition: StorageCondition;
    stabilityHours: number;
    collectionUtc: number;
    weekStartUtc: number;
    routingMode: "direct" | "split";
    directDestinationId: string | null;
    aliquots: Array<{
      idSuffix: string;
      destinationId: string;
      isAliquot: boolean;
      label: string;
      storageCondition: StorageCondition;
      stabilityHours: number;
    }>;
  }

  const rawTubes: RawTubeDraft[] = [];
  let minWeekStartUtc = Number.POSITIVE_INFINITY;
  let maxWeekStartUtc = Number.NEGATIVE_INFINITY;

  const baselineDayForIndex = (index: number, total: number, days: number): number => {
    if (total <= 1) return 0;
    return Math.floor((index * Math.max(1, days - 1)) / (total - 1));
  };

  const pushRulesForSubject = (
    subjectId: string,
    siteId: string,
    membership: PopulationMembership,
    baselineUtc: number,
    rules: ScheduleRule[]
  ) => {
    for (const rule of rules) {
      const colUtc = addDaysUtc(baselineUtc, rule.dayOffset);
      const weekStart = startOfWeekUtc(colUtc);
      if (weekStart < minWeekStartUtc) minWeekStartUtc = weekStart;
      if (weekStart > maxWeekStartUtc) maxWeekStartUtc = weekStart;

      let tubeSeq = 0;
      for (const col of rule.collections) {
        for (let t = 0; t < col.tubesPerVisit; t++) {
          tubeSeq++;
          const tubeId = `${subjectId}-${rule.visitId}-T${tubeSeq}`;
          if (col.routing.mode === "direct") {
            rawTubes.push({
              id: tubeId,
              subjectId,
              siteId,
              armId: membership.armId,
              ...(membership.cohortId ? { cohortId: membership.cohortId } : {}),
              visitId: rule.visitId,
              visitName: rule.visitName,
              dayOffset: rule.dayOffset,
              tubeCode: col.tubeCode,
              storageCondition: col.storageCondition,
              stabilityHours: col.stabilityHours,
              collectionUtc: colUtc,
              weekStartUtc: weekStart,
              routingMode: "direct",
              directDestinationId: col.routing.destinationId,
              aliquots: [
                {
                  idSuffix: "D1",
                  destinationId: col.routing.destinationId,
                  isAliquot: false,
                  label: `Whole tube (${col.tubeCode})`,
                  storageCondition: col.storageCondition,
                  stabilityHours: col.stabilityHours,
                },
              ],
            });
          } else {
            rawTubes.push({
              id: tubeId,
              subjectId,
              siteId,
              armId: membership.armId,
              ...(membership.cohortId ? { cohortId: membership.cohortId } : {}),
              visitId: rule.visitId,
              visitName: rule.visitName,
              dayOffset: rule.dayOffset,
              tubeCode: col.tubeCode,
              storageCondition: col.storageCondition,
              stabilityHours: col.stabilityHours,
              collectionUtc: colUtc,
              weekStartUtc: weekStart,
              routingMode: "split",
              directDestinationId: null,
              aliquots: col.routing.aliquots.map((aq, aIdx) => ({
                idSuffix: `A${aIdx + 1}`,
                destinationId: aq.destinationId,
                isAliquot: true,
                label: aq.label,
                storageCondition: aq.storageOverride ?? col.storageCondition,
                stabilityHours: aq.stabilityHoursOverride ?? col.stabilityHours,
              })),
            });
          }
        }
      }
    }
  };

  let globalEnrolledSeq = 0;
  let globalSfSeq = 0;
  let totalScreenFailedCount = 0;
  let totalDropoutCount = 0;

  // 1. Enrolled subjects per allocation
  for (const plan of allocPlans) {
    totalDropoutCount += plan.dropoutSubjects;
    for (let i = 0; i < plan.enrolledSubjects; i++) {
      globalEnrolledSeq++;
      const subjectId = `S${String(globalEnrolledSeq).padStart(3, "0")}`;
      const siteId = plan.rowSites[i % plan.rowSites.length];
      const baselineUtc = addDaysUtc(
        startUtc,
        baselineDayForIndex(i, plan.enrolledSubjects, plan.enrollmentDays)
      );

      let maxPostVisitCount = plan.postScreeningRules.length;
      if (plan.dropoutSubjects > 0 && plan.postScreeningRules.length > 1) {
        const dropRank = Math.floor((i * plan.dropoutSubjects) / plan.enrolledSubjects);
        const prevRank =
          i === 0 ? -1 : Math.floor(((i - 1) * plan.dropoutSubjects) / plan.enrolledSubjects);
        if (dropRank > prevRank) {
          const remainingSlots = plan.postScreeningRules.length - 1;
          maxPostVisitCount = 1 + (dropRank % remainingSlots);
        }
      }

      const activeRules = [
        ...plan.screeningRules,
        ...plan.postScreeningRules.slice(0, maxPostVisitCount),
      ];
      pushRulesForSubject(subjectId, siteId, plan.membership, baselineUtc, activeRules);
    }
  }

  // 2. Screen-failed subjects per allocation (screening visits only)
  for (const plan of allocPlans) {
    totalScreenFailedCount += plan.screenFailedSubjects;
    for (let j = 0; j < plan.screenFailedSubjects; j++) {
      globalSfSeq++;
      const subjectId = `SF${String(globalSfSeq).padStart(3, "0")}`;
      const siteId = plan.rowSites[j % plan.rowSites.length];
      const baselineUtc = addDaysUtc(
        startUtc,
        baselineDayForIndex(j, plan.screenFailedSubjects, plan.enrollmentDays)
      );
      pushRulesForSubject(subjectId, siteId, plan.membership, baselineUtc, plan.screeningRules);
    }
  }

  if (rawTubes.length === 0) {
    return {
      ok: false,
      message: "Study plan produced zero scheduled sample collections.",
    };
  }

  const totalWeeks = diffWeeksUtc(minWeekStartUtc, maxWeekStartUtc) + 1;
  const firstWeekStartDate = formatIsoDateUtc(minWeekStartUtc);

  const weekly: WeeklyForecast[] = Array.from({ length: totalWeeks }, (_, wIdx) => {
    const wDate = formatIsoDateUtc(addDaysUtc(minWeekStartUtc, wIdx * 7));
    const byTubeCode: Record<string, number> = {};
    const byDestination: Record<string, number> = {};
    const bySite: Record<string, number> = {};
    const byArm: Record<string, number> = {};
    const byCohort: Record<string, number> = {};
    const bySiteTubeCode: Record<string, Record<string, number>> = {};
    const bySiteDestination: Record<string, Record<string, number>> = {};

    for (const tt of study.tubeTypes) byTubeCode[tt.code] = 0;
    for (const d of study.destinations) byDestination[d.id] = 0;
    for (const arm of study.populations.arms) byArm[arm.id] = 0;
    for (const cohort of study.populations.cohorts) byCohort[cohort.id] = 0;
    for (const s of sites) {
      bySite[s] = 0;
      bySiteTubeCode[s] = {};
      bySiteDestination[s] = {};
      for (const tt of study.tubeTypes) bySiteTubeCode[s][tt.code] = 0;
      for (const d of study.destinations) bySiteDestination[s][d.id] = 0;
    }

    return {
      weekIndex: wIdx,
      weekNumber: wIdx + 1,
      weekStartDate: wDate,
      primaryTubesTotal: 0,
      aliquotsCreatedTotal: 0,
      destinationItemsTotal: 0,
      byTubeCode,
      byDestination,
      bySite,
      byArm,
      byCohort,
      bySiteTubeCode,
      bySiteDestination,
    };
  });

  const totalsByTubeCode: Record<string, number> = {};
  const totalsByDestination: Record<string, number> = {};
  const totalsBySite: Record<string, number> = {};
  const totalsByArm: Record<string, number> = {};
  const totalsByCohort: Record<string, number> = {};
  for (const tt of study.tubeTypes) totalsByTubeCode[tt.code] = 0;
  for (const d of study.destinations) totalsByDestination[d.id] = 0;
  for (const s of sites) totalsBySite[s] = 0;
  for (const arm of study.populations.arms) totalsByArm[arm.id] = 0;
  for (const cohort of study.populations.cohorts) totalsByCohort[cohort.id] = 0;

  const shipmentBuilders = new Map<
    string,
    {
      key: string;
      direction: "inbound" | "direct" | "outbound";
      originLabel: string;
      destinationId: string;
      destinationLabel: string;
      siteId: string | null;
      weekIndex: number;
      weekStartDate: string;
      storageSet: Set<StorageCondition>;
      itemIds: string[];
    }
  >();

  const primaryTubes: PlannedPrimaryTube[] = [];
  const destinationItems: PlannedDestinationItem[] = [];
  let totalAliquotsCreated = 0;

  for (const draft of rawTubes) {
    const weekIndex = diffWeeksUtc(minWeekStartUtc, draft.weekStartUtc);
    const weekStartDate = weekly[weekIndex].weekStartDate;
    const collectionDate = formatIsoDateUtc(draft.collectionUtc);

    const inboundDirection = draft.routingMode === "direct" ? "direct" : "inbound";
    const inboundDestId =
      draft.routingMode === "direct"
        ? (draft.directDestinationId as string)
        : "__central_lab__";
    const inboundDestLabel =
      draft.routingMode === "direct"
        ? destMap.get(inboundDestId)?.shortName ?? inboundDestId
        : study.centralLabName;

    const inboundShipmentKey = `${inboundDirection}|${draft.siteId}|${inboundDestId}|W${weekIndex}`;
    let inShip = shipmentBuilders.get(inboundShipmentKey);
    if (!inShip) {
      inShip = {
        key: inboundShipmentKey,
        direction: inboundDirection,
        originLabel: draft.siteId,
        destinationId: inboundDestId,
        destinationLabel: inboundDestLabel,
        siteId: draft.siteId,
        weekIndex,
        weekStartDate,
        storageSet: new Set<StorageCondition>(),
        itemIds: [],
      };
      shipmentBuilders.set(inboundShipmentKey, inShip);
    }
    inShip.storageSet.add(draft.storageCondition);
    inShip.itemIds.push(draft.id);

    const childItems: PlannedDestinationItem[] = draft.aliquots.map((aq) => {
      const itemId = `${draft.id}-${aq.idSuffix}`;
      let outboundShipmentKey: string | null = null;
      if (draft.routingMode === "split") {
        totalAliquotsCreated++;
        weekly[weekIndex].aliquotsCreatedTotal++;
        outboundShipmentKey = `outbound|central|${aq.destinationId}|W${weekIndex}`;
        let outShip = shipmentBuilders.get(outboundShipmentKey);
        if (!outShip) {
          outShip = {
            key: outboundShipmentKey,
            direction: "outbound",
            originLabel: study.centralLabName,
            destinationId: aq.destinationId,
            destinationLabel: destMap.get(aq.destinationId)?.shortName ?? aq.destinationId,
            siteId: null,
            weekIndex,
            weekStartDate,
            storageSet: new Set<StorageCondition>(),
            itemIds: [],
          };
          shipmentBuilders.set(outboundShipmentKey, outShip);
        }
        outShip.storageSet.add(aq.storageCondition);
        outShip.itemIds.push(itemId);
      }

      const item: PlannedDestinationItem = {
        id: itemId,
        parentTubeId: draft.id,
        subjectId: draft.subjectId,
        siteId: draft.siteId,
        armId: draft.armId,
        ...(draft.cohortId ? { cohortId: draft.cohortId } : {}),
        visitId: draft.visitId,
        visitName: draft.visitName,
        tubeCode: draft.tubeCode,
        destinationId: aq.destinationId,
        isAliquot: aq.isAliquot,
        aliquotLabel: aq.label,
        storageCondition: aq.storageCondition,
        stabilityHours: aq.stabilityHours,
        collectionDate,
        weekIndex,
        weekStartDate,
        outboundShipmentKey,
      };
      destinationItems.push(item);

      weekly[weekIndex].destinationItemsTotal++;
      weekly[weekIndex].byDestination[aq.destinationId] =
        (weekly[weekIndex].byDestination[aq.destinationId] ?? 0) + 1;
      weekly[weekIndex].bySiteDestination[draft.siteId][aq.destinationId] =
        (weekly[weekIndex].bySiteDestination[draft.siteId][aq.destinationId] ?? 0) + 1;
      totalsByDestination[aq.destinationId] =
        (totalsByDestination[aq.destinationId] ?? 0) + 1;

      return item;
    });

    const tube: PlannedPrimaryTube = {
      id: draft.id,
      subjectId: draft.subjectId,
      siteId: draft.siteId,
      armId: draft.armId,
      ...(draft.cohortId ? { cohortId: draft.cohortId } : {}),
      visitId: draft.visitId,
      visitName: draft.visitName,
      dayOffset: draft.dayOffset,
      tubeCode: draft.tubeCode,
      storageCondition: draft.storageCondition,
      stabilityHours: draft.stabilityHours,
      collectionDate,
      weekIndex,
      weekStartDate,
      routingMode: draft.routingMode,
      directDestinationId: draft.directDestinationId,
      inboundShipmentKey,
      childItems,
    };
    primaryTubes.push(tube);

    weekly[weekIndex].primaryTubesTotal++;
    weekly[weekIndex].byTubeCode[draft.tubeCode] =
      (weekly[weekIndex].byTubeCode[draft.tubeCode] ?? 0) + 1;
    weekly[weekIndex].bySite[draft.siteId] =
      (weekly[weekIndex].bySite[draft.siteId] ?? 0) + 1;
    weekly[weekIndex].byArm[draft.armId] =
      (weekly[weekIndex].byArm[draft.armId] ?? 0) + 1;
    if (draft.cohortId) {
      weekly[weekIndex].byCohort[draft.cohortId] =
        (weekly[weekIndex].byCohort[draft.cohortId] ?? 0) + 1;
    }
    weekly[weekIndex].bySiteTubeCode[draft.siteId][draft.tubeCode] =
      (weekly[weekIndex].bySiteTubeCode[draft.siteId][draft.tubeCode] ?? 0) + 1;

    totalsByTubeCode[draft.tubeCode] = (totalsByTubeCode[draft.tubeCode] ?? 0) + 1;
    totalsBySite[draft.siteId] = (totalsBySite[draft.siteId] ?? 0) + 1;
    totalsByArm[draft.armId] = (totalsByArm[draft.armId] ?? 0) + 1;
    if (draft.cohortId) {
      totalsByCohort[draft.cohortId] = (totalsByCohort[draft.cohortId] ?? 0) + 1;
    }
  }

  // Assign deterministic readable shipment IDs sorted by week, direction, origin, destination
  const sortedShipBuilders = [...shipmentBuilders.values()].sort((a, b) => {
    if (a.weekIndex !== b.weekIndex) return a.weekIndex - b.weekIndex;
    if (a.direction !== b.direction) return a.direction.localeCompare(b.direction);
    if (a.originLabel !== b.originLabel) return a.originLabel.localeCompare(b.originLabel);
    return a.destinationId.localeCompare(b.destinationId);
  });

  const shipments: PlannedShipment[] = sortedShipBuilders.map((b, idx) => ({
    key: b.key,
    id: `SHP-W${String(b.weekIndex + 1).padStart(2, "0")}-${String(idx + 1).padStart(3, "0")}`,
    direction: b.direction,
    originLabel: b.originLabel,
    destinationId: b.destinationId,
    destinationLabel: b.destinationLabel,
    siteId: b.siteId,
    weekIndex: b.weekIndex,
    weekStartDate: b.weekStartDate,
    storageConditions: [...b.storageSet],
    itemIds: b.itemIds,
    itemCount: b.itemIds.length,
  }));

  return {
    ok: true,
    enrolledSubjectCount: enrolledCount,
    screenFailedSubjectCount: totalScreenFailedCount,
    totalScreenedSubjects: enrolledCount + totalScreenFailedCount,
    dropoutSubjectCount: totalDropoutCount,
    sites,
    arms: study.populations.arms.map((a) => ({ id: a.id, name: a.name })),
    cohorts: study.populations.cohorts.map((c) => ({
      id: c.id,
      name: c.name,
      ...(c.armId ? { armId: c.armId } : {}),
    })),
    firstWeekStartDate,
    totalWeeks,
    primaryTubes,
    destinationItems,
    shipments,
    weekly,
    totalsByTubeCode,
    totalsByDestination,
    totalsBySite,
    totalsByArm,
    totalsByCohort,
    excludedUnresolvedRuleIds: [...unresolvedIds],
    totalPrimaryTubes: primaryTubes.length,
    totalAliquotsCreated,
    totalDestinationItems: destinationItems.length,
  };
}
