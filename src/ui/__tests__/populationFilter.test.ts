import { describe, expect, it } from "vitest";
import { buildForecast } from "../../engine/forecast";
import type { StudyPlanV2 } from "../../study/schemaV2";
import {
  buildArmOverlaySeries,
  buildWeeklyTimelineRows,
  DEFAULT_POPULATION_SCOPE,
  isMultiPopulationForecast,
  scopeSummaryLabel,
} from "../populationFilter";

const multiArmStudy: StudyPlanV2 = {
  schemaVersion: 2,
  studyCode: "UI-V2-01",
  title: "Multi-arm UI Verification Study",
  isFictional: true,
  description: "Synthetic study for forecast selector tests.",
  centralLabName: "Central Hub",
  destinations: [
    { id: "safety", name: "Safety Lab", shortName: "Safety", role: "Safety", location: "Dallas" },
  ],
  tubeTypes: [
    {
      code: "EDTA",
      label: "K2-EDTA 6 mL",
      volumeMl: 6,
      matrix: "Plasma",
      defaultStorage: "refrigerated",
      defaultStabilityHours: 48,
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
    seed: 1,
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
          stabilityHours: 48,
          routing: { mode: "direct", destinationId: "safety" },
        },
      ],
    },
    {
      ruleId: "rule-d8",
      visitId: "D8",
      visitName: "Day 8 Biomarker",
      dayOffset: 7,
      applicability: { includeCohortIds: ["bio"] },
      collections: [
        {
          ruleId: "col-d8",
          tubeCode: "EDTA",
          tubesPerVisit: 1,
          storageCondition: "refrigerated",
          stabilityHours: 48,
          routing: { mode: "direct", destinationId: "safety" },
        },
      ],
    },
  ],
  unresolvedRules: [],
};

describe("populationFilter (M8-7)", () => {
  it("builds combined, arm, cohort, and arm-by-cohort weekly rows and overlays", () => {
    const forecast = buildForecast(multiArmStudy, multiArmStudy.defaultEnrollment);
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    expect(isMultiPopulationForecast(forecast)).toBe(true);
    expect(scopeSummaryLabel(forecast, DEFAULT_POPULATION_SCOPE)).toBe("Combined (2 arms)");

    const armSeries = [
      { id: "arm-a", label: "Arm A", sublabel: "arm-a", color: "#0072B2" },
      { id: "arm-b", label: "Arm B", sublabel: "arm-b", color: "#009E73" },
    ];

    const stackedAll = buildWeeklyTimelineRows(
      forecast,
      armSeries,
      "arm",
      "all",
      DEFAULT_POPULATION_SCOPE
    );
    expect(stackedAll.reduce((s, r) => s + r.total, 0)).toBe(10); // 4*(D1+D8) + 2*D1

    const armBOnly = buildWeeklyTimelineRows(forecast, armSeries, "arm", "all", {
      mode: "arm",
      armId: "arm-b",
      cohortId: "all",
    });
    expect(armBOnly.reduce((s, r) => s + r.total, 0)).toBe(2);

    const bioCohortOnly = buildWeeklyTimelineRows(forecast, armSeries, "arm", "all", {
      mode: "cohort",
      armId: "all",
      cohortId: "bio",
    });
    expect(bioCohortOnly.reduce((s, r) => s + r.total, 0)).toBe(8);

    const overlays = buildArmOverlaySeries(forecast, "all", DEFAULT_POPULATION_SCOPE);
    expect(overlays[0].total).toBe(8);
    expect(overlays[1].total).toBe(2);
  });
});
