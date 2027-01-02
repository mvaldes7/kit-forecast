import type { StudyPlanV2 } from "../study/schemaV2";
import type { LossAssumptions, StorageCondition, StudyPlan } from "../study/types";
import type { ForecastResult, PlannedPrimaryTube, PlannedShipment } from "./forecast";
import { hashDraw } from "./prng";
import {
  isStabilityExpired,
  sampleDwellHours,
  typicalInboundDwellHours,
  typicalOutboundDwellHours,
} from "./stability";
import { resolveTubeLossRate } from "./tubeLoss";

export type LossStage =
  | "missed_collection"
  | "improper_storage_pre_split"
  | "in_transit_loss_pre_split"
  | "destroyed_pre_split"
  | "stability_expired_pre_split"
  | "improper_storage_post_split"
  | "in_transit_loss_post_split"
  | "destroyed_post_split"
  | "stability_expired_post_split";

export const LOSS_STAGE_LABELS: Record<LossStage, string> = {
  missed_collection: "Missed collection at site",
  improper_storage_pre_split: "Improper storage (pre-split)",
  in_transit_loss_pre_split: "Lost in transit (inbound shipment)",
  destroyed_pre_split: "Destroyed / damaged (pre-split)",
  stability_expired_pre_split: "Stability window expired (pre-split)",
  improper_storage_post_split: "Improper storage (post-split aliquot)",
  in_transit_loss_post_split: "Lost in transit (outbound shipment)",
  destroyed_post_split: "Destroyed / damaged (post-split aliquot)",
  stability_expired_post_split: "Stability window expired (post-split aliquot)",
};

export interface PercentileSummary {
  p10: number;
  p50: number;
  p90: number;
}

export interface DestinationOutcomeSummary {
  destinationId: string;
  plannedItems: number;
  usable: PercentileSummary;
  preSplitCascadeLost: PercentileSummary;
  postSplitLost: PercentileSummary;
  yieldPctP50: number;
}

export interface TubeCodeOutcomeSummary {
  tubeCode: string;
  plannedItems: number;
  usable: PercentileSummary;
  yieldPctP50: number;
}

export interface PopulationOutcomeSummary {
  id: string;
  name: string;
  armId?: string;
  plannedItems: number;
  usable: PercentileSummary;
  preSplitCascadeLost: PercentileSummary;
  postSplitLost: PercentileSummary;
  yieldPctP50: number;
}

export interface FailureBreakdownSummary {
  missedCollection: PercentileSummary;
  improperStorage: PercentileSummary;
  transitLoss: PercentileSummary;
  destruction: PercentileSummary;
  stabilityExpiry: PercentileSummary;
}

export interface TracedAliquot {
  id: string;
  parentTubeId: string;
  armId: string;
  cohortId?: string;
  destinationId: string;
  isAliquot: boolean;
  label: string;
  storageCondition: StorageCondition;
  stabilityHours: number;
  outboundShipmentId: string | null;
  status: "usable" | "lost_pre_split_cascade" | "lost_post_split";
  lossStage: LossStage | null;
  receiptDwellHours: number | null;
}

export interface TracedPrimaryTube {
  id: string;
  subjectId: string;
  siteId: string;
  armId: string;
  cohortId?: string;
  visitId: string;
  visitName: string;
  tubeCode: string;
  storageCondition: StorageCondition;
  stabilityHours: number;
  collectionDate: string;
  weekIndex: number;
  weekStartDate: string;
  routingMode: "direct" | "split";
  inboundShipmentId: string;
  status: "usable" | "lost_pre_split" | "partial_aliquot_loss";
  preSplitLossStage: LossStage | null;
  inboundDwellHours: number | null;
  childItems: TracedAliquot[];
}

export interface TracedShipment {
  id: string;
  key: string;
  direction: "inbound" | "direct" | "outbound";
  originLabel: string;
  destinationId: string;
  destinationLabel: string;
  siteId: string | null;
  armIds: string[];
  cohortIds: string[];
  weekIndex: number;
  weekStartDate: string;
  storageConditions: StorageCondition[];
  plannedItems: number;
  dispatchedItems: number;
  deliveredItems: number;
  lostInTransit: boolean;
  itemIds: string[];
}

export interface WeekTraceSummary {
  weekIndex: number;
  weekNumber: number;
  weekStartDate: string;
  plannedTubes: number;
  collectedTubes: number;
  preSplitLostTubes: number;
  inboundShipmentsDispatched: number;
  inboundShipmentsLost: number;
  aliquotsCreated: number;
  outboundShipmentsDispatched: number;
  outboundShipmentsLost: number;
  postSplitLostAliquots: number;
  preSplitCascadeLostItems: number;
  usableItems: number;
  usableByDestination: Record<string, number>;
  lostByDestination: Record<string, number>;
  usableByArm: Record<string, number>;
  lostByArm: Record<string, number>;
  usableByCohort: Record<string, number>;
  lostByCohort: Record<string, number>;
}

export interface RepresentativeTrace {
  iterationIndex: number;
  tubes: TracedPrimaryTube[];
  shipments: TracedShipment[];
  weeklySummary: WeekTraceSummary[];
}

export interface SimulationResult {
  iterations: number;
  seed: number;
  plannedPrimaryTubes: number;
  plannedDestinationItems: number;
  tubesCollected: PercentileSummary;
  shipmentsDispatched: PercentileSummary;
  usableDestinationItems: PercentileSummary;
  preSplitCascadeLostItems: PercentileSummary;
  postSplitLostItems: PercentileSummary;
  overallYieldPctP50: number;
  byDestination: DestinationOutcomeSummary[];
  byTubeCode: TubeCodeOutcomeSummary[];
  byArm: PopulationOutcomeSummary[];
  byCohort: PopulationOutcomeSummary[];
  failureBreakdown: FailureBreakdownSummary;
  representativeTrace: RepresentativeTrace;
}

export function computePercentile(sortedAscending: number[], percentile: number): number {
  if (sortedAscending.length === 0) return 0;
  if (sortedAscending.length === 1) return sortedAscending[0];
  const idx = (percentile / 100) * (sortedAscending.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAscending[lo];
  const frac = idx - lo;
  return Math.round(sortedAscending[lo] + frac * (sortedAscending[hi] - sortedAscending[lo]));
}

export function summarizeDistribution(values: number[]): PercentileSummary {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    p10: computePercentile(sorted, 10),
    p50: computePercentile(sorted, 50),
    p90: computePercentile(sorted, 90),
  };
}

interface IterationEval {
  tubesCollected: number;
  shipmentsDispatched: number;
  usableTotal: number;
  preSplitCascadeLostTotal: number;
  postSplitLostTotal: number;
  destUsable: Record<string, number>;
  destPreSplitLost: Record<string, number>;
  destPostSplitLost: Record<string, number>;
  tubeUsable: Record<string, number>;
  armUsable: Record<string, number>;
  armPreSplitLost: Record<string, number>;
  armPostSplitLost: Record<string, number>;
  cohortUsable: Record<string, number>;
  cohortPreSplitLost: Record<string, number>;
  cohortPostSplitLost: Record<string, number>;
  failMissed: number;
  failStorage: number;
  failTransit: number;
  failDestruction: number;
  failStability: number;
}

function runSingleIteration(
  study: StudyPlan | StudyPlanV2,
  forecast: ForecastResult,
  assumptions: LossAssumptions,
  iteration: number,
  captureTrace: boolean
): { evalStats: IterationEval; trace?: RepresentativeTrace } {
  const { seed } = assumptions;

  // Shipment-level transit loss drawn ONCE per shipment so all items in a lost shipment fail together
  const shipmentLostMap = new Map<string, boolean>();
  const shipmentIdByKey = new Map<string, string>();
  const shipmentMap = new Map<string, PlannedShipment>();
  for (const s of forecast.shipments) {
    shipmentMap.set(s.key, s);
    shipmentIdByKey.set(s.key, s.id);
    const lost = hashDraw(seed, iteration, s.key, "transit_loss") < assumptions.transitLoss;
    shipmentLostMap.set(s.key, lost);
  }

  const destUsable: Record<string, number> = {};
  const destPreSplitLost: Record<string, number> = {};
  const destPostSplitLost: Record<string, number> = {};
  for (const d of study.destinations) {
    destUsable[d.id] = 0;
    destPreSplitLost[d.id] = 0;
    destPostSplitLost[d.id] = 0;
  }

  const tubeUsable: Record<string, number> = {};
  for (const tt of study.tubeTypes) {
    tubeUsable[tt.code] = 0;
  }

  const armUsable: Record<string, number> = {};
  const armPreSplitLost: Record<string, number> = {};
  const armPostSplitLost: Record<string, number> = {};
  for (const arm of forecast.arms) {
    armUsable[arm.id] = 0;
    armPreSplitLost[arm.id] = 0;
    armPostSplitLost[arm.id] = 0;
  }

  const cohortUsable: Record<string, number> = {};
  const cohortPreSplitLost: Record<string, number> = {};
  const cohortPostSplitLost: Record<string, number> = {};
  for (const cohort of forecast.cohorts) {
    cohortUsable[cohort.id] = 0;
    cohortPreSplitLost[cohort.id] = 0;
    cohortPostSplitLost[cohort.id] = 0;
  }

  let tubesCollected = 0;
  let usableTotal = 0;
  let preSplitCascadeLostTotal = 0;
  let postSplitLostTotal = 0;
  let failMissed = 0;
  let failStorage = 0;
  let failTransit = 0;
  let failDestruction = 0;
  let failStability = 0;

  // Track which shipments actually had at least 1 dispatched item
  const dispatchedByShipmentKey = new Map<string, number>();
  const deliveredByShipmentKey = new Map<string, number>();

  const tracedTubes: TracedPrimaryTube[] = [];
  const weeklyTrace: WeekTraceSummary[] = captureTrace
    ? forecast.weekly.map((w) => {
        const usableByDestination: Record<string, number> = {};
        const lostByDestination: Record<string, number> = {};
        const usableByArm: Record<string, number> = {};
        const lostByArm: Record<string, number> = {};
        const usableByCohort: Record<string, number> = {};
        const lostByCohort: Record<string, number> = {};
        for (const d of study.destinations) {
          usableByDestination[d.id] = 0;
          lostByDestination[d.id] = 0;
        }
        for (const arm of forecast.arms) {
          usableByArm[arm.id] = 0;
          lostByArm[arm.id] = 0;
        }
        for (const cohort of forecast.cohorts) {
          usableByCohort[cohort.id] = 0;
          lostByCohort[cohort.id] = 0;
        }
        return {
          weekIndex: w.weekIndex,
          weekNumber: w.weekNumber,
          weekStartDate: w.weekStartDate,
          plannedTubes: w.primaryTubesTotal,
          collectedTubes: 0,
          preSplitLostTubes: 0,
          inboundShipmentsDispatched: 0,
          inboundShipmentsLost: 0,
          aliquotsCreated: 0,
          outboundShipmentsDispatched: 0,
          outboundShipmentsLost: 0,
          postSplitLostAliquots: 0,
          preSplitCascadeLostItems: 0,
          usableItems: 0,
          usableByDestination,
          lostByDestination,
          usableByArm,
          lostByArm,
          usableByCohort,
          lostByCohort,
        };
      })
    : [];

  const typicalInbound = typicalInboundDwellHours(assumptions);
  const typicalOutbound = typicalOutboundDwellHours(assumptions);

  const evaluatePrimaryTube = (tube: PlannedPrimaryTube): void => {
    const wt = captureTrace ? weeklyTrace[tube.weekIndex] : null;

    // Stage 1: Missed collection
    if (
      hashDraw(seed, iteration, tube.id, "missed_collection") <
      resolveTubeLossRate(assumptions, tube.tubeCode, "missedCollection")
    ) {
      failMissed += tube.childItems.length;
      preSplitCascadeLostTotal += tube.childItems.length;
      armPreSplitLost[tube.armId] = (armPreSplitLost[tube.armId] ?? 0) + tube.childItems.length;
      if (tube.cohortId) {
        cohortPreSplitLost[tube.cohortId] =
          (cohortPreSplitLost[tube.cohortId] ?? 0) + tube.childItems.length;
      }
      if (wt) {
        wt.preSplitLostTubes++;
        wt.preSplitCascadeLostItems += tube.childItems.length;
        wt.lostByArm[tube.armId] = (wt.lostByArm[tube.armId] ?? 0) + tube.childItems.length;
        if (tube.cohortId) {
          wt.lostByCohort[tube.cohortId] =
            (wt.lostByCohort[tube.cohortId] ?? 0) + tube.childItems.length;
        }
      }
      for (const child of tube.childItems) {
        destPreSplitLost[child.destinationId]++;
        if (wt) wt.lostByDestination[child.destinationId]++;
      }
      if (captureTrace) {
        tracedTubes.push({
          id: tube.id,
          subjectId: tube.subjectId,
          siteId: tube.siteId,
          armId: tube.armId,
          ...(tube.cohortId ? { cohortId: tube.cohortId } : {}),
          visitId: tube.visitId,
          visitName: tube.visitName,
          tubeCode: tube.tubeCode,
          storageCondition: tube.storageCondition,
          stabilityHours: tube.stabilityHours,
          collectionDate: tube.collectionDate,
          weekIndex: tube.weekIndex,
          weekStartDate: tube.weekStartDate,
          routingMode: tube.routingMode,
          inboundShipmentId: shipmentIdByKey.get(tube.inboundShipmentKey) ?? tube.inboundShipmentKey,
          status: "lost_pre_split",
          preSplitLossStage: "missed_collection",
          inboundDwellHours: null,
          childItems: tube.childItems.map((c) => ({
            id: c.id,
            parentTubeId: c.parentTubeId,
            armId: c.armId,
            ...(c.cohortId ? { cohortId: c.cohortId } : {}),
            destinationId: c.destinationId,
            isAliquot: c.isAliquot,
            label: c.aliquotLabel,
            storageCondition: c.storageCondition,
            stabilityHours: c.stabilityHours,
            outboundShipmentId: c.outboundShipmentKey
              ? shipmentIdByKey.get(c.outboundShipmentKey) ?? c.outboundShipmentKey
              : null,
            status: "lost_pre_split_cascade",
            lossStage: "missed_collection",
            receiptDwellHours: null,
          })),
        });
      }
      return;
    }

    // Tube was collected
    tubesCollected++;
    if (wt) wt.collectedTubes++;
    const inboundDwellHours = sampleDwellHours(
      typicalInbound,
      seed,
      iteration,
      tube.id,
      "dwell_inbound"
    );

    // Stage 2: Site improper storage (pre-split)
    let preSplitStage: LossStage | null = null;
    if (
      hashDraw(seed, iteration, tube.id, "improper_storage_pre") <
      resolveTubeLossRate(assumptions, tube.tubeCode, "improperStorage")
    ) {
      preSplitStage = "improper_storage_pre_split";
      failStorage += tube.childItems.length;
    } else {
      // Tube enters inbound/direct shipment
      dispatchedByShipmentKey.set(
        tube.inboundShipmentKey,
        (dispatchedByShipmentKey.get(tube.inboundShipmentKey) ?? 0) + 1
      );

      // Stage 3: Inbound/direct shipment transit loss (shipment-level)
      if (shipmentLostMap.get(tube.inboundShipmentKey) === true) {
        preSplitStage = "in_transit_loss_pre_split";
        failTransit += tube.childItems.length;
      } else {
        deliveredByShipmentKey.set(
          tube.inboundShipmentKey,
          (deliveredByShipmentKey.get(tube.inboundShipmentKey) ?? 0) + 1
        );

        // Stage 4: Destruction / damage (pre-split)
        if (
          hashDraw(seed, iteration, tube.id, "destroyed_pre") <
          resolveTubeLossRate(assumptions, tube.tubeCode, "destruction")
        ) {
          preSplitStage = "destroyed_pre_split";
          failDestruction += tube.childItems.length;
        } else if (isStabilityExpired(inboundDwellHours, tube.stabilityHours)) {
          // Stage 5: Stability-window expiry (pre-split) from inbound dwell vs study hours
          preSplitStage = "stability_expired_pre_split";
          failStability += tube.childItems.length;
        }
      }
    }

    if (preSplitStage !== null) {
      // Pre-split loss cascades to ALL child aliquots / destination items
      preSplitCascadeLostTotal += tube.childItems.length;
      armPreSplitLost[tube.armId] = (armPreSplitLost[tube.armId] ?? 0) + tube.childItems.length;
      if (tube.cohortId) {
        cohortPreSplitLost[tube.cohortId] =
          (cohortPreSplitLost[tube.cohortId] ?? 0) + tube.childItems.length;
      }
      if (wt) {
        wt.preSplitLostTubes++;
        wt.preSplitCascadeLostItems += tube.childItems.length;
        wt.lostByArm[tube.armId] = (wt.lostByArm[tube.armId] ?? 0) + tube.childItems.length;
        if (tube.cohortId) {
          wt.lostByCohort[tube.cohortId] =
            (wt.lostByCohort[tube.cohortId] ?? 0) + tube.childItems.length;
        }
      }
      for (const child of tube.childItems) {
        destPreSplitLost[child.destinationId]++;
        if (wt) wt.lostByDestination[child.destinationId]++;
      }
      if (captureTrace) {
        tracedTubes.push({
          id: tube.id,
          subjectId: tube.subjectId,
          siteId: tube.siteId,
          armId: tube.armId,
          ...(tube.cohortId ? { cohortId: tube.cohortId } : {}),
          visitId: tube.visitId,
          visitName: tube.visitName,
          tubeCode: tube.tubeCode,
          storageCondition: tube.storageCondition,
          stabilityHours: tube.stabilityHours,
          collectionDate: tube.collectionDate,
          weekIndex: tube.weekIndex,
          weekStartDate: tube.weekStartDate,
          routingMode: tube.routingMode,
          inboundShipmentId: shipmentIdByKey.get(tube.inboundShipmentKey) ?? tube.inboundShipmentKey,
          status: "lost_pre_split",
          preSplitLossStage: preSplitStage,
          inboundDwellHours,
          childItems: tube.childItems.map((c) => ({
            id: c.id,
            parentTubeId: c.parentTubeId,
            armId: c.armId,
            ...(c.cohortId ? { cohortId: c.cohortId } : {}),
            destinationId: c.destinationId,
            isAliquot: c.isAliquot,
            label: c.aliquotLabel,
            storageCondition: c.storageCondition,
            stabilityHours: c.stabilityHours,
            outboundShipmentId: c.outboundShipmentKey
              ? shipmentIdByKey.get(c.outboundShipmentKey) ?? c.outboundShipmentKey
              : null,
            status: "lost_pre_split_cascade",
            lossStage: preSplitStage,
            receiptDwellHours: null,
          })),
        });
      }
      return;
    }

    // Primary tube survived pre-split stages!
    if (tube.routingMode === "direct") {
      // Whole tube arrived usable directly at destination
      const child = tube.childItems[0];
      usableTotal++;
      destUsable[child.destinationId]++;
      tubeUsable[tube.tubeCode] = (tubeUsable[tube.tubeCode] ?? 0) + 1;
      armUsable[tube.armId] = (armUsable[tube.armId] ?? 0) + 1;
      if (tube.cohortId) {
        cohortUsable[tube.cohortId] = (cohortUsable[tube.cohortId] ?? 0) + 1;
      }
      if (wt) {
        wt.usableItems++;
        wt.usableByDestination[child.destinationId]++;
        wt.usableByArm[tube.armId] = (wt.usableByArm[tube.armId] ?? 0) + 1;
        if (tube.cohortId) {
          wt.usableByCohort[tube.cohortId] = (wt.usableByCohort[tube.cohortId] ?? 0) + 1;
        }
      }
      if (captureTrace) {
        tracedTubes.push({
          id: tube.id,
          subjectId: tube.subjectId,
          siteId: tube.siteId,
          armId: tube.armId,
          ...(tube.cohortId ? { cohortId: tube.cohortId } : {}),
          visitId: tube.visitId,
          visitName: tube.visitName,
          tubeCode: tube.tubeCode,
          storageCondition: tube.storageCondition,
          stabilityHours: tube.stabilityHours,
          collectionDate: tube.collectionDate,
          weekIndex: tube.weekIndex,
          weekStartDate: tube.weekStartDate,
          routingMode: "direct",
          inboundShipmentId: shipmentIdByKey.get(tube.inboundShipmentKey) ?? tube.inboundShipmentKey,
          status: "usable",
          preSplitLossStage: null,
          inboundDwellHours,
          childItems: [
            {
              id: child.id,
              parentTubeId: child.parentTubeId,
              armId: child.armId,
              ...(child.cohortId ? { cohortId: child.cohortId } : {}),
              destinationId: child.destinationId,
              isAliquot: false,
              label: child.aliquotLabel,
              storageCondition: child.storageCondition,
              stabilityHours: child.stabilityHours,
              outboundShipmentId: null,
              status: "usable",
              lossStage: null,
              receiptDwellHours: inboundDwellHours,
            },
          ],
        });
      }
      return;
    }

    // Split mode: tube is aliquoted at Central Lab; each child aliquot routes independently
    if (wt) wt.aliquotsCreated += tube.childItems.length;
    const tracedChildren: TracedAliquot[] = [];
    let anyPostSplitLoss = false;

    for (const child of tube.childItems) {
      let postStage: LossStage | null = null;
      let receiptDwellHours: number | null = null;
      const outKey = child.outboundShipmentKey as string;

      // Post-split Stage 1: Improper storage of aliquot
      if (
        hashDraw(seed, iteration, child.id, "improper_storage_post") <
        resolveTubeLossRate(assumptions, tube.tubeCode, "improperStorage")
      ) {
        postStage = "improper_storage_post_split";
        failStorage++;
      } else {
        dispatchedByShipmentKey.set(outKey, (dispatchedByShipmentKey.get(outKey) ?? 0) + 1);

        // Post-split Stage 2: Outbound shipment transit loss (shipment-level)
        if (shipmentLostMap.get(outKey) === true) {
          postStage = "in_transit_loss_post_split";
          failTransit++;
        } else {
          deliveredByShipmentKey.set(outKey, (deliveredByShipmentKey.get(outKey) ?? 0) + 1);

          // Post-split Stage 3: Destruction / damage
          if (
            hashDraw(seed, iteration, child.id, "destroyed_post") <
            resolveTubeLossRate(assumptions, tube.tubeCode, "destruction")
          ) {
            postStage = "destroyed_post_split";
            failDestruction++;
          } else {
            const outboundDwellHours = sampleDwellHours(
              typicalOutbound,
              seed,
              iteration,
              child.id,
              "dwell_outbound"
            );
            receiptDwellHours = inboundDwellHours + outboundDwellHours;
            if (isStabilityExpired(receiptDwellHours, child.stabilityHours)) {
              postStage = "stability_expired_post_split";
              failStability++;
            }
          }
        }
      }

      if (postStage !== null) {
        anyPostSplitLoss = true;
        postSplitLostTotal++;
        destPostSplitLost[child.destinationId]++;
        armPostSplitLost[child.armId] = (armPostSplitLost[child.armId] ?? 0) + 1;
        if (child.cohortId) {
          cohortPostSplitLost[child.cohortId] = (cohortPostSplitLost[child.cohortId] ?? 0) + 1;
        }
        if (wt) {
          wt.postSplitLostAliquots++;
          wt.lostByDestination[child.destinationId]++;
          wt.lostByArm[child.armId] = (wt.lostByArm[child.armId] ?? 0) + 1;
          if (child.cohortId) {
            wt.lostByCohort[child.cohortId] = (wt.lostByCohort[child.cohortId] ?? 0) + 1;
          }
        }
        if (captureTrace) {
          tracedChildren.push({
            id: child.id,
            parentTubeId: child.parentTubeId,
            armId: child.armId,
            ...(child.cohortId ? { cohortId: child.cohortId } : {}),
            destinationId: child.destinationId,
            isAliquot: true,
            label: child.aliquotLabel,
            storageCondition: child.storageCondition,
            stabilityHours: child.stabilityHours,
            outboundShipmentId: shipmentIdByKey.get(outKey) ?? outKey,
            status: "lost_post_split",
            lossStage: postStage,
            receiptDwellHours,
          });
        }
      } else {
        usableTotal++;
        destUsable[child.destinationId]++;
        tubeUsable[tube.tubeCode] = (tubeUsable[tube.tubeCode] ?? 0) + 1;
        armUsable[child.armId] = (armUsable[child.armId] ?? 0) + 1;
        if (child.cohortId) {
          cohortUsable[child.cohortId] = (cohortUsable[child.cohortId] ?? 0) + 1;
        }
        if (wt) {
          wt.usableItems++;
          wt.usableByDestination[child.destinationId]++;
          wt.usableByArm[child.armId] = (wt.usableByArm[child.armId] ?? 0) + 1;
          if (child.cohortId) {
            wt.usableByCohort[child.cohortId] = (wt.usableByCohort[child.cohortId] ?? 0) + 1;
          }
        }
        if (captureTrace) {
          tracedChildren.push({
            id: child.id,
            parentTubeId: child.parentTubeId,
            armId: child.armId,
            ...(child.cohortId ? { cohortId: child.cohortId } : {}),
            destinationId: child.destinationId,
            isAliquot: true,
            label: child.aliquotLabel,
            storageCondition: child.storageCondition,
            stabilityHours: child.stabilityHours,
            outboundShipmentId: shipmentIdByKey.get(outKey) ?? outKey,
            status: "usable",
            lossStage: null,
            receiptDwellHours,
          });
        }
      }
    }

    if (captureTrace) {
      tracedTubes.push({
        id: tube.id,
        subjectId: tube.subjectId,
        siteId: tube.siteId,
        armId: tube.armId,
        ...(tube.cohortId ? { cohortId: tube.cohortId } : {}),
        visitId: tube.visitId,
        visitName: tube.visitName,
        tubeCode: tube.tubeCode,
        storageCondition: tube.storageCondition,
        stabilityHours: tube.stabilityHours,
        collectionDate: tube.collectionDate,
        weekIndex: tube.weekIndex,
        weekStartDate: tube.weekStartDate,
        routingMode: "split",
        inboundShipmentId: shipmentIdByKey.get(tube.inboundShipmentKey) ?? tube.inboundShipmentKey,
        status: anyPostSplitLoss ? "partial_aliquot_loss" : "usable",
        preSplitLossStage: null,
        inboundDwellHours,
        childItems: tracedChildren,
      });
    }
  };

  for (const tube of forecast.primaryTubes) {
    evaluatePrimaryTube(tube);
  }

  const shipmentArmSets = new Map<string, Set<string>>();
  const shipmentCohortSets = new Map<string, Set<string>>();
  if (captureTrace) {
    for (const tube of forecast.primaryTubes) {
      let arms = shipmentArmSets.get(tube.inboundShipmentKey);
      if (!arms) {
        arms = new Set();
        shipmentArmSets.set(tube.inboundShipmentKey, arms);
      }
      arms.add(tube.armId);
      if (tube.cohortId) {
        let cohorts = shipmentCohortSets.get(tube.inboundShipmentKey);
        if (!cohorts) {
          cohorts = new Set();
          shipmentCohortSets.set(tube.inboundShipmentKey, cohorts);
        }
        cohorts.add(tube.cohortId);
      }
      for (const child of tube.childItems) {
        if (!child.outboundShipmentKey) continue;
        let outArms = shipmentArmSets.get(child.outboundShipmentKey);
        if (!outArms) {
          outArms = new Set();
          shipmentArmSets.set(child.outboundShipmentKey, outArms);
        }
        outArms.add(child.armId);
        if (child.cohortId) {
          let outCohorts = shipmentCohortSets.get(child.outboundShipmentKey);
          if (!outCohorts) {
            outCohorts = new Set();
            shipmentCohortSets.set(child.outboundShipmentKey, outCohorts);
          }
          outCohorts.add(child.cohortId);
        }
      }
    }
  }

  let shipmentsDispatched = 0;
  const tracedShipments: TracedShipment[] = [];
  for (const ship of forecast.shipments) {
    const dispatched = dispatchedByShipmentKey.get(ship.key) ?? 0;
    const delivered = deliveredByShipmentKey.get(ship.key) ?? 0;
    const lost = dispatched > 0 && shipmentLostMap.get(ship.key) === true;
    if (dispatched > 0) {
      shipmentsDispatched++;
      if (captureTrace) {
        const wt = weeklyTrace[ship.weekIndex];
        if (ship.direction === "outbound") {
          wt.outboundShipmentsDispatched++;
          if (lost) wt.outboundShipmentsLost++;
        } else {
          wt.inboundShipmentsDispatched++;
          if (lost) wt.inboundShipmentsLost++;
        }
      }
    }
    if (captureTrace) {
      tracedShipments.push({
        id: ship.id,
        key: ship.key,
        direction: ship.direction,
        originLabel: ship.originLabel,
        destinationId: ship.destinationId,
        destinationLabel: ship.destinationLabel,
        siteId: ship.siteId,
        armIds: [...(shipmentArmSets.get(ship.key) ?? [])],
        cohortIds: [...(shipmentCohortSets.get(ship.key) ?? [])],
        weekIndex: ship.weekIndex,
        weekStartDate: ship.weekStartDate,
        storageConditions: ship.storageConditions,
        plannedItems: ship.itemCount,
        dispatchedItems: dispatched,
        deliveredItems: delivered,
        lostInTransit: lost,
        itemIds: ship.itemIds,
      });
    }
  }

  return {
    evalStats: {
      tubesCollected,
      shipmentsDispatched,
      usableTotal,
      preSplitCascadeLostTotal,
      postSplitLostTotal,
      destUsable,
      destPreSplitLost,
      destPostSplitLost,
      tubeUsable,
      armUsable,
      armPreSplitLost,
      armPostSplitLost,
      cohortUsable,
      cohortPreSplitLost,
      cohortPostSplitLost,
      failMissed,
      failStorage,
      failTransit,
      failDestruction,
      failStability,
    },
    trace: captureTrace
      ? {
          iterationIndex: iteration,
          tubes: tracedTubes,
          shipments: tracedShipments,
          weeklySummary: weeklyTrace,
        }
      : undefined,
  };
}

export function runMonteCarloSimulation(
  study: StudyPlan | StudyPlanV2,
  forecast: ForecastResult,
  assumptions: LossAssumptions
): SimulationResult {
  const iterations = Math.max(1, Math.min(1000, Math.round(assumptions.iterations)));

  const tubesCollectedDist: number[] = new Array(iterations);
  const shipmentsDispatchedDist: number[] = new Array(iterations);
  const usableTotalDist: number[] = new Array(iterations);
  const preSplitCascadeDist: number[] = new Array(iterations);
  const postSplitLostDist: number[] = new Array(iterations);

  const failMissedDist: number[] = new Array(iterations);
  const failStorageDist: number[] = new Array(iterations);
  const failTransitDist: number[] = new Array(iterations);
  const failDestructionDist: number[] = new Array(iterations);
  const failStabilityDist: number[] = new Array(iterations);

  const destUsableDist: Record<string, number[]> = {};
  const destPreSplitDist: Record<string, number[]> = {};
  const destPostSplitDist: Record<string, number[]> = {};
  for (const d of study.destinations) {
    destUsableDist[d.id] = new Array(iterations);
    destPreSplitDist[d.id] = new Array(iterations);
    destPostSplitDist[d.id] = new Array(iterations);
  }

  const plannedItemsByTubeCode: Record<string, number> = {};
  for (const tt of study.tubeTypes) {
    plannedItemsByTubeCode[tt.code] = 0;
  }
  const plannedItemsByArm: Record<string, number> = {};
  for (const arm of forecast.arms) {
    plannedItemsByArm[arm.id] = 0;
  }
  const plannedItemsByCohort: Record<string, number> = {};
  for (const cohort of forecast.cohorts) {
    plannedItemsByCohort[cohort.id] = 0;
  }
  for (const item of forecast.destinationItems) {
    plannedItemsByTubeCode[item.tubeCode] = (plannedItemsByTubeCode[item.tubeCode] ?? 0) + 1;
    plannedItemsByArm[item.armId] = (plannedItemsByArm[item.armId] ?? 0) + 1;
    if (item.cohortId) {
      plannedItemsByCohort[item.cohortId] = (plannedItemsByCohort[item.cohortId] ?? 0) + 1;
    }
  }

  const tubeUsableDist: Record<string, number[]> = {};
  for (const tt of study.tubeTypes) {
    tubeUsableDist[tt.code] = new Array(iterations);
  }

  const armUsableDist: Record<string, number[]> = {};
  const armPreSplitDist: Record<string, number[]> = {};
  const armPostSplitDist: Record<string, number[]> = {};
  for (const arm of forecast.arms) {
    armUsableDist[arm.id] = new Array(iterations);
    armPreSplitDist[arm.id] = new Array(iterations);
    armPostSplitDist[arm.id] = new Array(iterations);
  }

  const cohortUsableDist: Record<string, number[]> = {};
  const cohortPreSplitDist: Record<string, number[]> = {};
  const cohortPostSplitDist: Record<string, number[]> = {};
  for (const cohort of forecast.cohorts) {
    cohortUsableDist[cohort.id] = new Array(iterations);
    cohortPreSplitDist[cohort.id] = new Array(iterations);
    cohortPostSplitDist[cohort.id] = new Array(iterations);
  }

  for (let i = 0; i < iterations; i++) {
    const { evalStats } = runSingleIteration(study, forecast, assumptions, i, false);
    tubesCollectedDist[i] = evalStats.tubesCollected;
    shipmentsDispatchedDist[i] = evalStats.shipmentsDispatched;
    usableTotalDist[i] = evalStats.usableTotal;
    preSplitCascadeDist[i] = evalStats.preSplitCascadeLostTotal;
    postSplitLostDist[i] = evalStats.postSplitLostTotal;

    failMissedDist[i] = evalStats.failMissed;
    failStorageDist[i] = evalStats.failStorage;
    failTransitDist[i] = evalStats.failTransit;
    failDestructionDist[i] = evalStats.failDestruction;
    failStabilityDist[i] = evalStats.failStability;

    for (const d of study.destinations) {
      destUsableDist[d.id][i] = evalStats.destUsable[d.id];
      destPreSplitDist[d.id][i] = evalStats.destPreSplitLost[d.id];
      destPostSplitDist[d.id][i] = evalStats.destPostSplitLost[d.id];
    }
    for (const tt of study.tubeTypes) {
      tubeUsableDist[tt.code][i] = evalStats.tubeUsable[tt.code] ?? 0;
    }
    for (const arm of forecast.arms) {
      armUsableDist[arm.id][i] = evalStats.armUsable[arm.id] ?? 0;
      armPreSplitDist[arm.id][i] = evalStats.armPreSplitLost[arm.id] ?? 0;
      armPostSplitDist[arm.id][i] = evalStats.armPostSplitLost[arm.id] ?? 0;
    }
    for (const cohort of forecast.cohorts) {
      cohortUsableDist[cohort.id][i] = evalStats.cohortUsable[cohort.id] ?? 0;
      cohortPreSplitDist[cohort.id][i] = evalStats.cohortPreSplitLost[cohort.id] ?? 0;
      cohortPostSplitDist[cohort.id][i] = evalStats.cohortPostSplitLost[cohort.id] ?? 0;
    }
  }

  const usableDestinationItems = summarizeDistribution(usableTotalDist);

  // Pick the iteration whose total usable items is closest to P50 for the representative trace
  let repIteration = 0;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < iterations; i++) {
    const diff = Math.abs(usableTotalDist[i] - usableDestinationItems.p50);
    if (diff < bestDiff) {
      bestDiff = diff;
      repIteration = i;
    }
  }

  const { trace } = runSingleIteration(study, forecast, assumptions, repIteration, true);

  const byDestination: DestinationOutcomeSummary[] = study.destinations.map((d) => {
    const planned = forecast.totalsByDestination[d.id] ?? 0;
    const usable = summarizeDistribution(destUsableDist[d.id]);
    return {
      destinationId: d.id,
      plannedItems: planned,
      usable,
      preSplitCascadeLost: summarizeDistribution(destPreSplitDist[d.id]),
      postSplitLost: summarizeDistribution(destPostSplitDist[d.id]),
      yieldPctP50: planned > 0 ? (usable.p50 / planned) * 100 : 0,
    };
  });

  const overallYieldPctP50 =
    forecast.totalDestinationItems > 0
      ? (usableDestinationItems.p50 / forecast.totalDestinationItems) * 100
      : 0;

  const byTubeCode: TubeCodeOutcomeSummary[] = study.tubeTypes.map((tt) => {
    const planned = plannedItemsByTubeCode[tt.code] ?? 0;
    const usable = summarizeDistribution(tubeUsableDist[tt.code]);
    return {
      tubeCode: tt.code,
      plannedItems: planned,
      usable,
      yieldPctP50: planned > 0 ? (usable.p50 / planned) * 100 : 0,
    };
  });

  const byArm: PopulationOutcomeSummary[] = forecast.arms.map((arm) => {
    const planned = plannedItemsByArm[arm.id] ?? 0;
    const usable = summarizeDistribution(armUsableDist[arm.id]);
    return {
      id: arm.id,
      name: arm.name,
      plannedItems: planned,
      usable,
      preSplitCascadeLost: summarizeDistribution(armPreSplitDist[arm.id]),
      postSplitLost: summarizeDistribution(armPostSplitDist[arm.id]),
      yieldPctP50: planned > 0 ? (usable.p50 / planned) * 100 : 0,
    };
  });

  const byCohort: PopulationOutcomeSummary[] = forecast.cohorts.map((cohort) => {
    const planned = plannedItemsByCohort[cohort.id] ?? 0;
    const usable = summarizeDistribution(cohortUsableDist[cohort.id]);
    return {
      id: cohort.id,
      name: cohort.name,
      ...(cohort.armId ? { armId: cohort.armId } : {}),
      plannedItems: planned,
      usable,
      preSplitCascadeLost: summarizeDistribution(cohortPreSplitDist[cohort.id]),
      postSplitLost: summarizeDistribution(cohortPostSplitDist[cohort.id]),
      yieldPctP50: planned > 0 ? (usable.p50 / planned) * 100 : 0,
    };
  });

  return {
    iterations,
    seed: assumptions.seed,
    plannedPrimaryTubes: forecast.totalPrimaryTubes,
    plannedDestinationItems: forecast.totalDestinationItems,
    tubesCollected: summarizeDistribution(tubesCollectedDist),
    shipmentsDispatched: summarizeDistribution(shipmentsDispatchedDist),
    usableDestinationItems,
    preSplitCascadeLostItems: summarizeDistribution(preSplitCascadeDist),
    postSplitLostItems: summarizeDistribution(postSplitLostDist),
    overallYieldPctP50,
    byDestination,
    byTubeCode,
    byArm,
    byCohort,
    failureBreakdown: {
      missedCollection: summarizeDistribution(failMissedDist),
      improperStorage: summarizeDistribution(failStorageDist),
      transitLoss: summarizeDistribution(failTransitDist),
      destruction: summarizeDistribution(failDestructionDist),
      stabilityExpiry: summarizeDistribution(failStabilityDist),
    },
    representativeTrace: trace as RepresentativeTrace,
  };
}
