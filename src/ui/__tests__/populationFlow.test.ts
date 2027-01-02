import { describe, expect, it } from "vitest";
import { buildForecast } from "../../engine/forecast";
import { runMonteCarloSimulation } from "../../engine/simulation";
import type { StudyPlanV2 } from "../../study/schemaV2";
import { DEFAULT_POPULATION_SCOPE } from "../populationFilter";
import { computePopulationFlowStats } from "../populationFlow";

const study: StudyPlanV2 = {
  schemaVersion: 2,
  studyCode: "FLOW-V2-01",
  title: "Multi-arm Flow Verification Study",
  isFictional: true,
  description: "Synthetic study for population flow verification.",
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
    subjectCount: 6,
    siteCount: 2,
    startDate: "2027-01-04",
    enrollmentWeeks: 1,
    screeningFailureRate: 0,
    dropoutRate: 0,
  },
  defaultAssumptions: {
    seed: 12,
    iterations: 20,
    missedCollection: 0,
    improperStorage: 0,
    transitLoss: 0,
    destruction: 0,
    stabilityExpiry: 0,
    siteHoldHours: 0,
    inboundTransitHours: 0,
    processingHours: 0,
    outboundTransitHours: 0,
  },
  populations: {
    arms: [
      { id: "arm-a", name: "Arm A" },
      { id: "arm-b", name: "Arm B" },
    ],
    cohorts: [{ id: "bio", name: "Biomarker", armId: "arm-a" }],
    allocations: [
      { mode: "counts", armId: "arm-a", cohortId: "bio", subjectCount: 4 },
      { mode: "counts", armId: "arm-b", subjectCount: 2 },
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
          ruleId: "col-d1",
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
  ],
  unresolvedRules: [],
};

describe("computePopulationFlowStats (M8-8)", () => {
  it("counts shared upstream collections once and reconciles arm branches", () => {
    const forecast = buildForecast(study, study.defaultEnrollment);
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const sim = runMonteCarloSimulation(study, forecast, study.defaultAssumptions);
    const stats = computePopulationFlowStats(
      sim.representativeTrace,
      study.destinations,
      forecast.arms,
      forecast.totalWeeks - 1,
      true,
      DEFAULT_POPULATION_SCOPE
    );

    // 6 subjects * 1 shared split tube = 6 physical tubes -> 12 aliquots
    expect(stats.plannedTubes).toBe(6);
    expect(stats.collectedTubes).toBe(6);
    expect(stats.aliquotsCreated).toBe(12);
    expect(stats.usableItems).toBe(12);

    expect(stats.armBranches).toHaveLength(2);
    expect(stats.armBranches[0].plannedTubes).toBe(4);
    expect(stats.armBranches[0].aliquotsUsable).toBe(8);
    expect(stats.armBranches[1].plannedTubes).toBe(2);
    expect(stats.armBranches[1].aliquotsUsable).toBe(4);

    // Scoped filter to Arm B only
    const armBStats = computePopulationFlowStats(
      sim.representativeTrace,
      study.destinations,
      forecast.arms,
      forecast.totalWeeks - 1,
      true,
      { mode: "arm", armId: "arm-b", cohortId: "all" }
    );
    expect(armBStats.plannedTubes).toBe(2);
    expect(armBStats.usableItems).toBe(4);
  });
});
