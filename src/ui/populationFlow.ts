import type { RepresentativeTrace } from "../engine/simulation";
import type { DestinationSpec } from "../study/types";
import { seriesColorForIndex } from "./palette";
import {
  DEFAULT_POPULATION_SCOPE,
  matchesPopulationScope,
  type PopulationScope,
} from "./populationFilter";

export interface ArmFlowBranch {
  armId: string;
  armName: string;
  color: string;
  plannedTubes: number;
  collectedTubes: number;
  preSplitLostTubes: number;
  directUsable: number;
  aliquotsUsable: number;
  postSplitLost: number;
}

export interface PopulationFlowStats {
  plannedTubes: number;
  collectedTubes: number;
  preSplitLostTubes: number;
  preSplitSplitTubesLost: number;
  preSplitDirectTubesLost: number;
  inboundShipments: number;
  inboundLost: number;
  aliquotsCreated: number;
  directUsableTotal: number;
  splitTubesEnteringCentral: number;
  outboundShipments: number;
  outboundLost: number;
  preSplitCascadeItems: number;
  postSplitLostItems: number;
  usableItems: number;
  usableByDest: Record<string, number>;
  directUsableByDest: Record<string, number>;
  aliquotUsableByDest: Record<string, number>;
  lostByDest: Record<string, number>;
  armBranches: ArmFlowBranch[];
}

export function computePopulationFlowStats(
  trace: RepresentativeTrace,
  destinations: DestinationSpec[],
  arms: Array<{ id: string; name: string }>,
  currentWeekIndex: number,
  cumulativeMode: boolean,
  scope: PopulationScope = DEFAULT_POPULATION_SCOPE
): PopulationFlowStats {
  const startIdx = cumulativeMode ? 0 : currentWeekIndex;
  const endIdx = currentWeekIndex;
  const isUnfiltered = scope.mode === "combined";

  let plannedTubes = 0;
  let collectedTubes = 0;
  let preSplitLostTubes = 0;
  let preSplitSplitTubesLost = 0;
  let preSplitDirectTubesLost = 0;
  let inboundShipments = 0;
  let inboundLost = 0;
  let aliquotsCreated = 0;
  let directUsableTotal = 0;
  let splitTubesEnteringCentral = 0;
  let outboundShipments = 0;
  let outboundLost = 0;
  let preSplitCascadeItems = 0;
  let postSplitLostItems = 0;
  let usableItems = 0;

  const usableByDest: Record<string, number> = {};
  const directUsableByDest: Record<string, number> = {};
  const aliquotUsableByDest: Record<string, number> = {};
  const lostByDest: Record<string, number> = {};
  for (const d of destinations) {
    usableByDest[d.id] = 0;
    directUsableByDest[d.id] = 0;
    aliquotUsableByDest[d.id] = 0;
    lostByDest[d.id] = 0;
  }

  const branchMap = new Map<string, ArmFlowBranch>();
  const armBranches: ArmFlowBranch[] = arms.map((arm, idx) => {
    const branch: ArmFlowBranch = {
      armId: arm.id,
      armName: arm.name,
      color: seriesColorForIndex(idx),
      plannedTubes: 0,
      collectedTubes: 0,
      preSplitLostTubes: 0,
      directUsable: 0,
      aliquotsUsable: 0,
      postSplitLost: 0,
    };
    branchMap.set(arm.id, branch);
    return branch;
  });

  if (isUnfiltered) {
    for (let i = startIdx; i <= endIdx; i++) {
      const w = trace.weeklySummary[i];
      if (!w) continue;
      inboundShipments += w.inboundShipmentsDispatched;
      inboundLost += w.inboundShipmentsLost;
      outboundShipments += w.outboundShipmentsDispatched;
      outboundLost += w.outboundShipmentsLost;
    }
  } else {
    const inboundSet = new Set<string>();
    const outboundSet = new Set<string>();
    for (const tube of trace.tubes) {
      if (tube.weekIndex < startIdx || tube.weekIndex > endIdx) continue;
      if (!matchesPopulationScope(tube, scope)) continue;
      if (tube.preSplitLossStage !== "missed_collection" && tube.preSplitLossStage !== "improper_storage_pre_split") {
        inboundSet.add(tube.inboundShipmentId);
      }
      for (const child of tube.childItems) {
        if (child.outboundShipmentId && child.status !== "lost_pre_split_cascade" && child.lossStage !== "improper_storage_post_split") {
          outboundSet.add(child.outboundShipmentId);
        }
      }
    }
    for (const ship of trace.shipments) {
      if (ship.weekIndex < startIdx || ship.weekIndex > endIdx) continue;
      if (ship.direction === "outbound") {
        if (outboundSet.has(ship.id)) {
          outboundShipments++;
          if (ship.lostInTransit) outboundLost++;
        }
      } else if (inboundSet.has(ship.id)) {
        inboundShipments++;
        if (ship.lostInTransit) inboundLost++;
      }
    }
  }

  for (const tube of trace.tubes) {
    if (tube.weekIndex < startIdx || tube.weekIndex > endIdx) continue;
    if (!matchesPopulationScope(tube, scope)) continue;

    plannedTubes++;
    const branch = branchMap.get(tube.armId);
    if (branch) branch.plannedTubes++;

    if (tube.preSplitLossStage !== "missed_collection") {
      collectedTubes++;
      if (branch) branch.collectedTubes++;
    }

    if (tube.routingMode === "direct") {
      if (tube.status === "lost_pre_split") {
        preSplitLostTubes++;
        preSplitDirectTubesLost++;
        preSplitCascadeItems += tube.childItems.length;
        if (branch) branch.preSplitLostTubes++;
        for (const child of tube.childItems) {
          if (child.destinationId in lostByDest) lostByDest[child.destinationId]++;
        }
      } else {
        directUsableTotal++;
        usableItems++;
        if (branch) branch.directUsable++;
        const destId = tube.childItems[0]?.destinationId;
        if (destId && destId in directUsableByDest) {
          directUsableByDest[destId]++;
          usableByDest[destId]++;
        }
      }
    } else {
      if (tube.status === "lost_pre_split") {
        preSplitLostTubes++;
        preSplitSplitTubesLost++;
        preSplitCascadeItems += tube.childItems.length;
        if (branch) branch.preSplitLostTubes++;
        for (const child of tube.childItems) {
          if (child.destinationId in lostByDest) lostByDest[child.destinationId]++;
        }
      } else {
        splitTubesEnteringCentral++;
        aliquotsCreated += tube.childItems.length;
        for (const child of tube.childItems) {
          if (child.status === "usable") {
            usableItems++;
            if (branch) branch.aliquotsUsable++;
            if (child.destinationId in aliquotUsableByDest) {
              aliquotUsableByDest[child.destinationId]++;
              usableByDest[child.destinationId]++;
            }
          } else if (child.status === "lost_post_split") {
            postSplitLostItems++;
            if (branch) branch.postSplitLost++;
            if (child.destinationId in lostByDest) lostByDest[child.destinationId]++;
          }
        }
      }
    }
  }

  return {
    plannedTubes,
    collectedTubes,
    preSplitLostTubes,
    preSplitSplitTubesLost,
    preSplitDirectTubesLost,
    inboundShipments,
    inboundLost,
    aliquotsCreated,
    directUsableTotal,
    splitTubesEnteringCentral,
    outboundShipments,
    outboundLost,
    preSplitCascadeItems,
    postSplitLostItems,
    usableItems,
    usableByDest,
    directUsableByDest,
    aliquotUsableByDest,
    lostByDest,
    armBranches,
  };
}
