import { describe, expect, it } from "vitest";
import fictionalStudyRaw from "../../study/fictionalStudy.json";
import { asStudyPlanV1, normalizeParsedStudyToV2, parseStudy } from "../../study/parseStudy";
import { allocateByLargestRemainder, type StudyPlanV2 } from "../../study/schemaV2";
import type { EnrollmentParams, LossAssumptions } from "../../study/types";
import { buildWeeklyTimelineRows, DEFAULT_POPULATION_SCOPE } from "../../ui/populationFilter";
import { computePopulationFlowStats } from "../../ui/populationFlow";
import { buildForecast } from "../forecast";
import { runMonteCarloSimulation } from "../simulation";

function makeNovaMultiArmFixture(overrides?: Partial<StudyPlanV2>): StudyPlanV2 {
  return {
    schemaVersion: 2,
    studyCode: "NOVA-301",
    title: "Synthetic Multi-Arm Oncology PK & Biomarker Trial",
    isFictional: true,
    description:
      "Synthetic Phase II/III multi-arm study fixture covering shared visits, unequal allocation, arm-specific PK, cohort-only collections, screen failures, dropouts, and split aliquots.",
    centralLabName: "Nova Central Biorepository",
    destinations: [
      {
        id: "lab-central",
        name: "Nova Central Safety Lab",
        shortName: "Central Safety",
        role: "Safety & Hematology",
        location: "Synthetic City, US",
      },
      {
        id: "lab-pk",
        name: "Nova Bioanalytical PK Lab",
        shortName: "PK Lab",
        role: "Pharmacokinetics",
        location: "Synthetic City, US",
      },
      {
        id: "lab-bio",
        name: "Nova Translational Biomarker Lab",
        shortName: "Biomarker Lab",
        role: "Translational Genomics",
        location: "Synthetic City, US",
      },
    ],
    tubeTypes: [
      {
        code: "T-BASE",
        label: "Baseline Serum 4mL",
        volumeMl: 4,
        matrix: "Serum",
        defaultStorage: "frozen_20",
        defaultStabilityHours: 168,
      },
      {
        code: "T-SAFE",
        label: "Safety EDTA 4mL",
        volumeMl: 4,
        matrix: "Whole blood",
        defaultStorage: "refrigerated",
        defaultStabilityHours: 72,
      },
      {
        code: "T-PK",
        label: "PK K2EDTA 3mL",
        volumeMl: 3,
        matrix: "Plasma",
        defaultStorage: "frozen_20",
        defaultStabilityHours: 336,
      },
      {
        code: "T-SPLIT",
        label: "Split Plasma 6mL",
        volumeMl: 6,
        matrix: "Plasma",
        defaultStorage: "frozen_20",
        defaultStabilityHours: 336,
      },
      {
        code: "T-BIO",
        label: "Biomarker PAXgene 2.5mL",
        volumeMl: 2.5,
        matrix: "Whole blood",
        defaultStorage: "frozen_20",
        defaultStabilityHours: 336,
      },
    ],
    populations: {
      arms: [
        { id: "arm-a", name: "Arm A — Active High Dose" },
        { id: "arm-b", name: "Arm B — Standard of Care" },
      ],
      cohorts: [{ id: "cohort-bio", name: "Biomarker Substudy", armId: "arm-a" }],
      allocations: [
        { mode: "proportions", armId: "arm-a", cohortId: "cohort-bio", proportion: 1 / 3 },
        { mode: "proportions", armId: "arm-a", proportion: 1 / 3 },
        { mode: "proportions", armId: "arm-b", proportion: 1 / 3 },
      ],
    },
    scheduleRules: [
      {
        ruleId: "rule-scr",
        visitId: "SCR",
        visitName: "Screening",
        dayOffset: -7,
        isScreening: true,
        collections: [
          {
            ruleId: "col-scr-base",
            tubeCode: "T-BASE",
            tubesPerVisit: 1,
            storageCondition: "frozen_20",
            stabilityHours: 168,
            routing: { mode: "direct", destinationId: "lab-central" },
          },
        ],
      },
      {
        ruleId: "rule-d1",
        visitId: "D1",
        visitName: "Day 1 Baseline",
        dayOffset: 0,
        isScreening: false,
        collections: [
          {
            ruleId: "col-d1-base",
            tubeCode: "T-BASE",
            tubesPerVisit: 1,
            storageCondition: "frozen_20",
            stabilityHours: 168,
            routing: { mode: "direct", destinationId: "lab-central" },
          },
        ],
      },
      {
        ruleId: "rule-d14",
        visitId: "D14",
        visitName: "Day 14 Shared + PK + Split",
        dayOffset: 14,
        isScreening: false,
        collections: [
          {
            ruleId: "col-d14-safe",
            tubeCode: "T-SAFE",
            tubesPerVisit: 1,
            storageCondition: "refrigerated",
            stabilityHours: 72,
            routing: { mode: "direct", destinationId: "lab-central" },
          },
          {
            ruleId: "col-d14-pk",
            applicability: { includeArmIds: ["arm-a"] },
            tubeCode: "T-PK",
            tubesPerVisit: 2,
            storageCondition: "frozen_20",
            stabilityHours: 336,
            routing: { mode: "direct", destinationId: "lab-pk" },
          },
          {
            ruleId: "col-d14-split",
            tubeCode: "T-SPLIT",
            tubesPerVisit: 1,
            storageCondition: "frozen_20",
            stabilityHours: 336,
            routing: {
              mode: "split",
              aliquots: [
                { id: "aliq-central", label: "Central Archive", destinationId: "lab-central" },
                { id: "aliq-pk", label: "PK Assay", destinationId: "lab-pk" },
              ],
            },
          },
        ],
      },
      {
        ruleId: "rule-d28-bio",
        visitId: "D28-BIO",
        visitName: "Day 28 Biomarker Cohort Visit",
        dayOffset: 28,
        isScreening: false,
        applicability: { includeCohortIds: ["cohort-bio"] },
        collections: [
          {
            ruleId: "col-d28-bio",
            tubeCode: "T-BIO",
            tubesPerVisit: 1,
            storageCondition: "frozen_20",
            stabilityHours: 336,
            routing: { mode: "direct", destinationId: "lab-bio" },
          },
        ],
      },
    ],
    unresolvedRules: [],
    defaultEnrollment: {
      startDate: "2026-06-01",
      subjectCount: 30,
      siteCount: 3,
      enrollmentWeeks: 6,
      screeningFailureRate: 0.15,
      dropoutRate: 0.08,
    },
    defaultAssumptions: {
      seed: 42,
      iterations: 60,
      missedCollection: 0.03,
      improperStorage: 0.01,
      transitLoss: 0.02,
      destruction: 0.01,
      stabilityExpiry: 0.02,
      siteHoldHours: 12,
      inboundTransitHours: 24,
      processingHours: 8,
      outboundTransitHours: 24,
    },
    ...overrides,
  };
}

const zeroLossAssumptions: LossAssumptions = {
  seed: 123,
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
};

describe("M8-9 multi-arm regression fixtures & v1 compatibility", () => {
  it("Scenario 1: AURORA-301 v1 produces identical forecast and simulation outputs when mapped to v2", () => {
    const parsed = parseStudy(fictionalStudyRaw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const v1Result = asStudyPlanV1(parsed);
    expect(v1Result.ok).toBe(true);
    if (!v1Result.ok) return;

    const v2Result = normalizeParsedStudyToV2(parsed);
    expect(v2Result.ok).toBe(true);
    if (!v2Result.ok) return;

    const v1Study = v1Result.study;
    const v2Study = v2Result.study;

    const v1Forecast = buildForecast(v1Study, v1Study.defaultEnrollment);
    const v2Forecast = buildForecast(v2Study, v2Study.defaultEnrollment);

    expect(v1Forecast.ok).toBe(true);
    expect(v2Forecast.ok).toBe(true);
    if (!v1Forecast.ok || !v2Forecast.ok) return;

    expect(v2Forecast.totalPrimaryTubes).toBe(v1Forecast.totalPrimaryTubes);
    expect(v2Forecast.totalDestinationItems).toBe(v1Forecast.totalDestinationItems);
    expect(v2Forecast.totalsByDestination).toEqual(v1Forecast.totalsByDestination);
    expect(v2Forecast.totalsByTubeCode).toEqual(v1Forecast.totalsByTubeCode);
    expect(v2Forecast.weekly).toEqual(v1Forecast.weekly);
    expect(v2Forecast.shipments.length).toBe(v1Forecast.shipments.length);

    const v1Sim = runMonteCarloSimulation(v1Study, v1Forecast, v1Study.defaultAssumptions);
    const v2Sim = runMonteCarloSimulation(v2Study, v2Forecast, v2Study.defaultAssumptions);

    expect(v2Sim.tubesCollected).toEqual(v1Sim.tubesCollected);
    expect(v2Sim.usableDestinationItems).toEqual(v1Sim.usableDestinationItems);
    expect(v2Sim.preSplitCascadeLostItems).toEqual(v1Sim.preSplitCascadeLostItems);
    expect(v2Sim.postSplitLostItems).toEqual(v1Sim.postSplitLostItems);
    expect(v2Sim.byDestination).toEqual(v1Sim.byDestination);
    expect(v2Sim.byTubeCode).toEqual(v1Sim.byTubeCode);
    expect(v2Sim.failureBreakdown).toEqual(v1Sim.failureBreakdown);
  });

  it("Scenario 2, 3 & 6: shared baseline is counted once, shared visits work, and arm-only PK is zero on control", () => {
    const fixture = makeNovaMultiArmFixture({
      populations: {
        arms: [
          { id: "arm-a", name: "Arm A" },
          { id: "arm-b", name: "Arm B" },
        ],
        cohorts: [],
        allocations: [
          { mode: "proportions", armId: "arm-a", proportion: 0.5 },
          { mode: "proportions", armId: "arm-b", proportion: 0.5 },
        ],
      },
      scheduleRules: [
        {
          ruleId: "rule-d1",
          visitId: "D1",
          visitName: "Day 1 Shared",
          dayOffset: 0,
          isScreening: false,
          collections: [
            {
              ruleId: "c-base",
              tubeCode: "T-BASE",
              tubesPerVisit: 1,
              storageCondition: "frozen_20",
              stabilityHours: 168,
              routing: { mode: "direct", destinationId: "lab-central" },
            },
            {
              ruleId: "c-pk",
              applicability: { includeArmIds: ["arm-a"] },
              tubeCode: "T-PK",
              tubesPerVisit: 2,
              storageCondition: "frozen_20",
              stabilityHours: 336,
              routing: { mode: "direct", destinationId: "lab-pk" },
            },
          ],
        },
      ],
    });

    const parsed = parseStudy(fixture);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const v2Result = normalizeParsedStudyToV2(parsed);
    expect(v2Result.ok).toBe(true);
    if (!v2Result.ok) return;
    const study = v2Result.study;

    const enrollment: EnrollmentParams = {
      ...study.defaultEnrollment,
      subjectCount: 10,
      siteCount: 1,
      enrollmentWeeks: 1,
      screeningFailureRate: 0,
      dropoutRate: 0,
    };

    const forecast = buildForecast(study, enrollment);
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    // 10 total subjects -> 10 T-BASE tubes (not 20!)
    expect(forecast.totalsByTubeCode["T-BASE"]).toBe(10);
    // Only Arm A (5 subjects) gets 2 T-PK tubes each -> 10 T-PK tubes; Arm B gets 0 PK tubes
    expect(forecast.totalsByTubeCode["T-PK"]).toBe(10);
    expect(forecast.totalPrimaryTubes).toBe(20);

    expect(forecast.totalsByArm["arm-a"]).toBe(15); // 5 T-BASE + 10 T-PK
    expect(forecast.totalsByArm["arm-b"]).toBe(5); // 5 T-BASE + 0 T-PK
  });

  it("Scenario 4: unequal 2:1 allocation uses deterministic Hamilton largest-remainder counts", () => {
    const counts = allocateByLargestRemainder(10, [2 / 3, 1 / 3]);
    // 10 * 2/3 = 6.666..., 10 * 1/3 = 3.333... -> 7 and 3
    expect(counts).toEqual([7, 3]);

    const fixture = makeNovaMultiArmFixture({
      scheduleRules: [
        {
          ruleId: "rule-d1",
          visitId: "D1",
          visitName: "Day 1",
          dayOffset: 0,
          collections: [
            {
              ruleId: "c-base",
              tubeCode: "T-BASE",
              tubesPerVisit: 1,
              storageCondition: "frozen_20",
              stabilityHours: 168,
              routing: { mode: "direct", destinationId: "lab-central" },
            },
          ],
        },
      ],
    });

    const parsed = parseStudy(fixture);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const v2Result = normalizeParsedStudyToV2(parsed);
    expect(v2Result.ok).toBe(true);
    if (!v2Result.ok) return;
    const study = v2Result.study;

    const forecast = buildForecast(study, {
      ...study.defaultEnrollment,
      subjectCount: 10,
      screeningFailureRate: 0,
      dropoutRate: 0,
    });
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    // 10 * [1/3, 1/3, 1/3] -> Hamilton tie-break assigns 4 to arm-a+cohort-bio, 3 to arm-a, 3 to arm-b -> 7 in arm-a, 3 in arm-b
    expect(forecast.totalsByArm["arm-a"]).toBe(7);
    expect(forecast.totalsByArm["arm-b"]).toBe(3);
  });

  it("Scenario 5 & 7: cohort-only visits scope strictly to cohort members and splits preserve 1 physical parent", () => {
    const parsed = parseStudy(makeNovaMultiArmFixture());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const v2Result = normalizeParsedStudyToV2(parsed);
    expect(v2Result.ok).toBe(true);
    if (!v2Result.ok) return;
    const study = v2Result.study;

    const forecast = buildForecast(study, {
      ...study.defaultEnrollment,
      subjectCount: 12, // 4 in arm-a+cohort-bio, 4 in arm-a (no cohort), 4 in arm-b
      siteCount: 1,
      enrollmentWeeks: 1,
      screeningFailureRate: 0,
      dropoutRate: 0,
    });
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    // Cohort-only visit D28-BIO: only 4 subjects in cohort-bio receive T-BIO
    expect(forecast.totalsByTubeCode["T-BIO"]).toBe(4);
    expect(forecast.totalsByCohort["cohort-bio"]).toBeGreaterThan(0);

    // Split plasma at D14: 12 physical parent T-SPLIT tubes -> 24 destination items
    expect(forecast.totalsByTubeCode["T-SPLIT"]).toBe(12);
    expect(forecast.totalAliquotsCreated).toBe(24);

    // Verify lineage and population metadata in simulation trace
    const sim = runMonteCarloSimulation(study, forecast, zeroLossAssumptions);
    const splitTubes = sim.representativeTrace.tubes.filter((t) => t.tubeCode === "T-SPLIT");
    expect(splitTubes.length).toBe(12);
    for (const tube of splitTubes) {
      expect(tube.childItems.length).toBe(2);
      expect(tube.armId === "arm-a" || tube.armId === "arm-b").toBe(true);
      for (const child of tube.childItems) {
        expect(child.armId).toBe(tube.armId);
        expect(child.cohortId).toBe(tube.cohortId);
      }
    }
  });

  it("Scenario 8 & 9: shipment loss correlates across arms, screen failures/dropouts apply, and aggregate percentiles come from combined iterations", () => {
    const parsed = parseStudy(makeNovaMultiArmFixture());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const v2Result = normalizeParsedStudyToV2(parsed);
    expect(v2Result.ok).toBe(true);
    if (!v2Result.ok) return;
    const study = v2Result.study;

    const forecast = buildForecast(study, {
      ...study.defaultEnrollment,
      subjectCount: 18,
      siteCount: 1,
      enrollmentWeeks: 2,
      screeningFailureRate: 0.2,
      dropoutRate: 0.1,
    });
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    expect(forecast.screenFailedSubjectCount).toBeGreaterThan(0);
    expect(forecast.dropoutSubjectCount).toBeGreaterThan(0);

    // 100% transit loss fails every shipped item across all arms
    const totalTransitLoss: LossAssumptions = {
      ...zeroLossAssumptions,
      transitLoss: 1,
    };
    const lostSim = runMonteCarloSimulation(study, forecast, totalTransitLoss);
    expect(lostSim.usableDestinationItems.p50).toBe(0);
    for (const armSummary of lostSim.byArm) {
      expect(armSummary.usable.p50).toBe(0);
    }

    // Stochastic run: combined percentiles are computed from combined iterations, not by summing arm percentiles
    const stochasticSim = runMonteCarloSimulation(study, forecast, {
      ...study.defaultAssumptions,
      iterations: 80,
      seed: 99,
    });
    expect(stochasticSim.usableDestinationItems.p10).toBeLessThanOrEqual(
      stochasticSim.usableDestinationItems.p50,
    );
    expect(stochasticSim.usableDestinationItems.p50).toBeLessThanOrEqual(
      stochasticSim.usableDestinationItems.p90,
    );
    expect(stochasticSim.byArm).toHaveLength(2);
    expect(stochasticSim.byCohort).toHaveLength(1);
  });

  it("Scenario 10 & 11: conflicting or unknown applicability rules block trusted forecast and stay excluded in exploratory mode", () => {
    const conflictingStudy = makeNovaMultiArmFixture({
      unresolvedRules: [
        {
          ruleId: "col-d14-pk",
          reason: "conflicting_statements",
          message:
            "Conflicting PK draw schedule between Table 1 (all arms) and Section 5.2 (Arm A only)",
          citation: { page: 12, excerpt: "Section 5.2 vs Table 1" },
        },
        {
          ruleId: "rule-d28-bio",
          reason: "unknown_predicate",
          message: "Optional biomarker draw for patients with elevated baseline ALT",
          citation: { page: 15, excerpt: "Section 6.1" },
        },
      ],
    });

    const parsed = parseStudy(conflictingStudy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const v2Result = normalizeParsedStudyToV2(parsed);
    expect(v2Result.ok).toBe(true);
    if (!v2Result.ok) return;
    const study = v2Result.study;

    const blocked = buildForecast(study, study.defaultEnrollment);
    expect(blocked.ok).toBe(false);

    const exploratory = buildForecast(study, study.defaultEnrollment, {
      allowUnresolvedExploratory: true,
    });
    expect(exploratory.ok).toBe(true);
    if (!exploratory.ok) return;

    // Exploratory forecast excludes unresolved rules rather than treating them as "all" participants
    expect(exploratory.excludedUnresolvedRuleIds).toEqual(["col-d14-pk", "rule-d28-bio"]);
    expect(exploratory.totalsByTubeCode["T-PK"]).toBe(0);
    expect(exploratory.totalsByTubeCode["T-BIO"]).toBe(0);

    // Contradictory include + exclude arm overlap is either rejected by parseStudy or flagged to block trusted forecast
    const overlapInvalid = makeNovaMultiArmFixture();
    overlapInvalid.scheduleRules[0] = {
      ...overlapInvalid.scheduleRules[0],
      applicability: {
        includeArmIds: ["arm-a"],
        excludeArmIds: ["arm-a"],
      },
    };
    const overlapParsed = parseStudy(overlapInvalid);
    if (overlapParsed.ok) {
      const overlapNormalized = normalizeParsedStudyToV2(overlapParsed);
      expect(overlapNormalized.ok).toBe(true);
      if (overlapNormalized.ok) {
        expect(buildForecast(overlapNormalized.study, overlapNormalized.study.defaultEnrollment).ok).toBe(false);
      }
    }

    // Nested cohort allocated to wrong arm is rejected by parseStudy
    const cohortMismatch = makeNovaMultiArmFixture({
      populations: {
        arms: [
          { id: "arm-a", name: "Arm A" },
          { id: "arm-b", name: "Arm B" },
        ],
        cohorts: [{ id: "cohort-bio", name: "Biomarker Substudy", armId: "arm-a" }],
        allocations: [
          { mode: "counts", armId: "arm-b", cohortId: "cohort-bio", subjectCount: 5 },
          { mode: "counts", armId: "arm-a", subjectCount: 5 },
        ],
      },
    });
    expect(parseStudy(cohortMismatch).ok).toBe(false);
  });

  it("Scenario 12: mutually exclusive arm sums reconcile to combined totals and UI filter/flow helpers do not double-count", () => {
    const parsed = parseStudy(makeNovaMultiArmFixture());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const v2Result = normalizeParsedStudyToV2(parsed);
    expect(v2Result.ok).toBe(true);
    if (!v2Result.ok) return;
    const study = v2Result.study;

    const forecast = buildForecast(study, study.defaultEnrollment);
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const armTubeSum = Object.values(forecast.totalsByArm).reduce((sum, count) => sum + count, 0);
    expect(armTubeSum).toBe(forecast.totalPrimaryTubes);

    const armSeries = [
      { id: "arm-a", label: "Arm A", sublabel: "arm-a", color: "#0072B2" },
      { id: "arm-b", label: "Arm B", sublabel: "arm-b", color: "#009E73" },
    ];
    const weeklyRows = buildWeeklyTimelineRows(
      forecast,
      armSeries,
      "arm",
      "all",
      DEFAULT_POPULATION_SCOPE,
    );
    const weeklyTubeSum = weeklyRows.reduce((sum, row) => sum + row.total, 0);
    expect(weeklyTubeSum).toBe(forecast.totalPrimaryTubes);

    const sim = runMonteCarloSimulation(study, forecast, zeroLossAssumptions);
    const flowStats = computePopulationFlowStats(
      sim.representativeTrace,
      study.destinations,
      forecast.arms,
      forecast.totalWeeks - 1,
      true,
      DEFAULT_POPULATION_SCOPE,
    );
    const flowPlannedSum = flowStats.armBranches.reduce((sum, arm) => sum + arm.plannedTubes, 0);
    expect(flowPlannedSum).toBe(flowStats.plannedTubes);
  });
});
