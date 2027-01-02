import { describe, expect, it } from "vitest";
import fictionalStudyRaw from "../../study/fictionalStudy.json";
import { asStudyPlanV1, parseStudy } from "../../study/parseStudy";
import type { StudyPlanV2 } from "../../study/schemaV2";
import { buildForecast } from "../forecast";
import { runMonteCarloSimulation } from "../simulation";

function makeV2Study(): StudyPlanV2 {
  return {
    schemaVersion: 2,
    studyCode: "SIM-V2-01",
    title: "Multi-arm Simulation Verification Study",
    isFictional: true,
    description: "Synthetic multi-arm study for Monte Carlo population verification.",
    centralLabName: "Central Hub",
    destinations: [
      { id: "safety", name: "Safety Lab", shortName: "Safety", role: "Safety", location: "Dallas" },
      { id: "pk", name: "PK Lab", shortName: "PK", role: "PK", location: "Boston" },
    ],
    tubeTypes: [
      {
        code: "EDTA",
        label: "K2-EDTA 6 mL",
        volumeMl: 6,
        matrix: "Plasma",
        defaultStorage: "refrigerated",
        defaultStabilityHours: 72,
      },
    ],
    defaultEnrollment: {
      subjectCount: 12,
      siteCount: 2,
      startDate: "2027-01-04",
      enrollmentWeeks: 2,
      screeningFailureRate: 0,
      dropoutRate: 0,
    },
    defaultAssumptions: {
      seed: 99,
      iterations: 60,
      missedCollection: 0.05,
      improperStorage: 0.04,
      transitLoss: 0.1,
      destruction: 0.03,
      stabilityExpiry: 0,
      siteHoldHours: 4,
      inboundTransitHours: 12,
      processingHours: 4,
      outboundTransitHours: 12,
    },
    populations: {
      arms: [
        { id: "arm-a", name: "Arm A" },
        { id: "arm-b", name: "Arm B" },
      ],
      cohorts: [{ id: "bio", name: "Biomarker", armId: "arm-a" }],
      allocations: [
        { mode: "counts", armId: "arm-a", cohortId: "bio", subjectCount: 6 },
        { mode: "counts", armId: "arm-b", subjectCount: 6 },
      ],
    },
    scheduleRules: [
      {
        ruleId: "rule-d1",
        visitId: "D1",
        visitName: "Day 1",
        dayOffset: 0,
        collections: [
          {
            ruleId: "col-d1-split",
            tubeCode: "EDTA",
            tubesPerVisit: 1,
            storageCondition: "refrigerated",
            stabilityHours: 72,
            routing: {
              mode: "split",
              aliquots: [
                { id: "a1", label: "Safety", destinationId: "safety" },
                { id: "a2", label: "PK", destinationId: "pk" },
              ],
            },
          },
        ],
      },
      {
        ruleId: "rule-d8-bio",
        visitId: "D8",
        visitName: "Day 8 Biomarker",
        dayOffset: 7,
        applicability: { includeCohortIds: ["bio"] },
        collections: [
          {
            ruleId: "col-d8-direct",
            tubeCode: "EDTA",
            tubesPerVisit: 1,
            storageCondition: "refrigerated",
            stabilityHours: 72,
            routing: { mode: "direct", destinationId: "pk" },
          },
        ],
      },
    ],
    unresolvedRules: [],
  };
}

describe("runMonteCarloSimulation M8-6 population labels and aggregation", () => {
  it("retains arm and cohort labels on traced tubes, aliquots, shipments, and weekly summaries", () => {
    const study = makeV2Study();
    const forecast = buildForecast(study, study.defaultEnrollment);
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const sim = runMonteCarloSimulation(study, forecast, study.defaultAssumptions);
    expect(sim.byArm).toHaveLength(2);
    expect(sim.byCohort).toHaveLength(1);

    const sumArmPlanned = sim.byArm.reduce((s, a) => s + a.plannedItems, 0);
    expect(sumArmPlanned).toBe(sim.plannedDestinationItems);

    const trace = sim.representativeTrace;
    expect(trace.tubes.length).toBe(forecast.totalPrimaryTubes);
    for (const tube of trace.tubes) {
      expect(tube.armId === "arm-a" || tube.armId === "arm-b").toBe(true);
      if (tube.armId === "arm-a") expect(tube.cohortId).toBe("bio");
      else expect(tube.cohortId).toBeUndefined();
      for (const child of tube.childItems) {
        expect(child.armId).toBe(tube.armId);
        expect(child.cohortId).toBe(tube.cohortId);
      }
    }

    // Shared D1 inbound shipments carry both arms
    const d1Shipments = trace.shipments.filter((s) => s.direction === "inbound");
    expect(d1Shipments.length).toBeGreaterThan(0);
    for (const s of d1Shipments) {
      expect(s.armIds.length).toBeGreaterThan(0);
    }

    // Weekly trace arm totals reconcile with weekly usableItems and lost items
    for (const wt of trace.weeklySummary) {
      const armUsableSum = Object.values(wt.usableByArm).reduce((a, b) => a + b, 0);
      const armLostSum = Object.values(wt.lostByArm).reduce((a, b) => a + b, 0);
      expect(armUsableSum).toBe(wt.usableItems);
      expect(armLostSum).toBe(wt.preSplitCascadeLostItems + wt.postSplitLostAliquots);
    }
  });

  it("computes combined percentiles from per-iteration totals and keeps shipment correlation", () => {
    const study = makeV2Study();
    // High transit loss only so P10/P90 differ strongly from summing arm percentiles
    const assumptions = {
      ...study.defaultAssumptions,
      iterations: 100,
      missedCollection: 0,
      improperStorage: 0,
      transitLoss: 0.35,
      destruction: 0,
    };
    const forecast = buildForecast(study, study.defaultEnrollment);
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const sim = runMonteCarloSimulation(study, forecast, assumptions);
    expect(sim.usableDestinationItems.p10).toBeLessThanOrEqual(sim.usableDestinationItems.p50);
    expect(sim.usableDestinationItems.p50).toBeLessThanOrEqual(sim.usableDestinationItems.p90);

    // Every lost shipment in the representative trace marks all its items lost together
    for (const ship of sim.representativeTrace.shipments) {
      if (ship.lostInTransit) {
        expect(ship.deliveredItems).toBe(0);
      }
    }
  });

  it("preserves v1 AURORA-301 simulation outputs and populates implicit arm summary", () => {
    const parsed = asStudyPlanV1(parseStudy(fictionalStudyRaw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const forecast = buildForecast(parsed.study, parsed.study.defaultEnrollment);
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const sim = runMonteCarloSimulation(parsed.study, forecast, parsed.study.defaultAssumptions);
    expect(sim.byArm).toHaveLength(1);
    expect(sim.byArm[0].id).toBe("all");
    expect(sim.byArm[0].usable).toEqual(sim.usableDestinationItems);
    expect(sim.byCohort).toEqual([]);
  });
});
