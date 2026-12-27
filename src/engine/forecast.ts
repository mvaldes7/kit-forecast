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

export interface PlannedDestinationItem {
  id: string;
  parentTubeId: string;
  subjectId: string;
  siteId: string;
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
  firstWeekStartDate: string;
  totalWeeks: number;
  primaryTubes: PlannedPrimaryTube[];
  destinationItems: PlannedDestinationItem[];
  shipments: PlannedShipment[];
  weekly: WeeklyForecast[];
  totalsByTubeCode: Record<string, number>;
  totalsByDestination: Record<string, number>;
  totalsBySite: Record<string, number>;
  totalPrimaryTubes: number;
  totalAliquotsCreated: number;
  totalDestinationItems: number;
}

export interface ForecastError {
  ok: false;
  message: string;
}

export function buildForecast(
  study: StudyPlan,
  enrollment: EnrollmentParams
): ForecastResult | ForecastError {
  const startUtc = parseIsoDateUtc(enrollment.startDate);
  const siteCount = Math.max(1, Math.round(enrollment.siteCount));
  const enrolledCount = Math.max(1, Math.round(enrollment.subjectCount));
  const enrollmentWeeks = Math.max(1, Math.round(enrollment.enrollmentWeeks));
  const enrollmentDays = enrollmentWeeks * 7;

  const sites = Array.from({ length: siteCount }, (_, i) =>
    `Site ${String(i + 1).padStart(2, "0")}`
  );

  const sortedVisits = [...study.visits].sort((a, b) => a.dayOffset - b.dayOffset);
  const screeningVisits = sortedVisits.filter(
    (v) => v.isScreening === true || v.dayOffset < 0
  );
  const postScreeningVisits = sortedVisits.filter(
    (v) => !(v.isScreening === true || v.dayOffset < 0)
  );

  // Additional screened-only subjects from screening failure rate
  const sfRate = Math.min(0.9, Math.max(0, enrollment.screeningFailureRate));
  const screenFailedCount =
    screeningVisits.length > 0 && sfRate > 0
      ? Math.round((enrolledCount * sfRate) / (1 - sfRate))
      : 0;

  // Determine dropout cutoffs deterministically across enrolled subjects
  const dropoutRate = Math.min(0.9, Math.max(0, enrollment.dropoutRate));
  const dropoutSubjectCount =
    postScreeningVisits.length > 1
      ? Math.round(enrolledCount * dropoutRate)
      : 0;

  // Quick safety cap pre-check
  const maxTubesPerSubject = sortedVisits.reduce(
    (sum, v) => sum + v.collections.reduce((s, c) => s + c.tubesPerVisit, 0),
    0
  );
  if ((enrolledCount + screenFailedCount) * maxTubesPerSubject > MAX_GENERATED_PRIMARY_TUBES) {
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

  // Helper to assign subject baseline date evenly across enrollment period
  const baselineDayForIndex = (index: number, total: number): number => {
    if (total <= 1) return 0;
    return Math.floor((index * Math.max(1, enrollmentDays - 1)) / (total - 1));
  };

  // 1. Enrolled subjects
  for (let i = 0; i < enrolledCount; i++) {
    const subjectId = `S${String(i + 1).padStart(3, "0")}`;
    const siteId = sites[i % siteCount];
    const baselineUtc = addDaysUtc(startUtc, baselineDayForIndex(i, enrolledCount));

    // Decide whether this subject drops out and after how many post-screening visits
    let maxPostVisitCount = postScreeningVisits.length;
    if (dropoutSubjectCount > 0 && postScreeningVisits.length > 1) {
      // Spread dropouts evenly across the cohort so every site sees proportional attrition
      const dropRank = Math.floor((i * dropoutSubjectCount) / enrolledCount);
      const prevRank = i === 0 ? -1 : Math.floor(((i - 1) * dropoutSubjectCount) / enrolledCount);
      if (dropRank > prevRank) {
        // Keep at least the first post-screening visit (baseline), drop out before one of the later visits
        const remainingSlots = postScreeningVisits.length - 1;
        maxPostVisitCount = 1 + (dropRank % remainingSlots);
      }
    }

    const activeVisits = [
      ...screeningVisits,
      ...postScreeningVisits.slice(0, maxPostVisitCount),
    ];

    for (const visit of activeVisits) {
      const colUtc = addDaysUtc(baselineUtc, visit.dayOffset);
      const weekStart = startOfWeekUtc(colUtc);
      if (weekStart < minWeekStartUtc) minWeekStartUtc = weekStart;
      if (weekStart > maxWeekStartUtc) maxWeekStartUtc = weekStart;

      let tubeSeq = 0;
      for (const col of visit.collections) {
        for (let t = 0; t < col.tubesPerVisit; t++) {
          tubeSeq++;
          const tubeId = `${subjectId}-${visit.id}-T${tubeSeq}`;
          if (col.routing.mode === "direct") {
            rawTubes.push({
              id: tubeId,
              subjectId,
              siteId,
              visitId: visit.id,
              visitName: visit.name,
              dayOffset: visit.dayOffset,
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
              visitId: visit.id,
              visitName: visit.name,
              dayOffset: visit.dayOffset,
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
  }

  // 2. Screen-failed subjects (screening visits only)
  for (let j = 0; j < screenFailedCount; j++) {
    const subjectId = `SF${String(j + 1).padStart(3, "0")}`;
    const siteId = sites[j % siteCount];
    const baselineUtc = addDaysUtc(startUtc, baselineDayForIndex(j, screenFailedCount));

    for (const visit of screeningVisits) {
      const colUtc = addDaysUtc(baselineUtc, visit.dayOffset);
      const weekStart = startOfWeekUtc(colUtc);
      if (weekStart < minWeekStartUtc) minWeekStartUtc = weekStart;
      if (weekStart > maxWeekStartUtc) maxWeekStartUtc = weekStart;

      let tubeSeq = 0;
      for (const col of visit.collections) {
        for (let t = 0; t < col.tubesPerVisit; t++) {
          tubeSeq++;
          const tubeId = `${subjectId}-${visit.id}-T${tubeSeq}`;
          if (col.routing.mode === "direct") {
            rawTubes.push({
              id: tubeId,
              subjectId,
              siteId,
              visitId: visit.id,
              visitName: visit.name,
              dayOffset: visit.dayOffset,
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
              visitId: visit.id,
              visitName: visit.name,
              dayOffset: visit.dayOffset,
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
    const bySiteTubeCode: Record<string, Record<string, number>> = {};
    const bySiteDestination: Record<string, Record<string, number>> = {};

    for (const tt of study.tubeTypes) byTubeCode[tt.code] = 0;
    for (const d of study.destinations) byDestination[d.id] = 0;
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
      bySiteTubeCode,
      bySiteDestination,
    };
  });

  const totalsByTubeCode: Record<string, number> = {};
  const totalsByDestination: Record<string, number> = {};
  const totalsBySite: Record<string, number> = {};
  for (const tt of study.tubeTypes) totalsByTubeCode[tt.code] = 0;
  for (const d of study.destinations) totalsByDestination[d.id] = 0;
  for (const s of sites) totalsBySite[s] = 0;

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
    weekly[weekIndex].bySiteTubeCode[draft.siteId][draft.tubeCode] =
      (weekly[weekIndex].bySiteTubeCode[draft.siteId][draft.tubeCode] ?? 0) + 1;

    totalsByTubeCode[draft.tubeCode] = (totalsByTubeCode[draft.tubeCode] ?? 0) + 1;
    totalsBySite[draft.siteId] = (totalsBySite[draft.siteId] ?? 0) + 1;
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
    screenFailedSubjectCount: screenFailedCount,
    totalScreenedSubjects: enrolledCount + screenFailedCount,
    dropoutSubjectCount,
    sites,
    firstWeekStartDate,
    totalWeeks,
    primaryTubes,
    destinationItems,
    shipments,
    weekly,
    totalsByTubeCode,
    totalsByDestination,
    totalsBySite,
    totalPrimaryTubes: primaryTubes.length,
    totalAliquotsCreated,
    totalDestinationItems: destinationItems.length,
  };
}
