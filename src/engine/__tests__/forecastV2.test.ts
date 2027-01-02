import { describe, expect, it } from "vitest";
import fictionalStudyRaw from "../../study/fictionalStudy.json";
import { asStudyPlanV1, parseStudy } from "../../study/parseStudy";
import type { StudyPlanV2 } from "../../study/schemaV2";
import { buildForecast } from "../forecast";

function makeMultiArmStudy(overrides?: Partial<StudyPlanV2>): StudyPlanV2 {
  return {
    schemaVersion: 2,
    studyCode: "ONCO-202",
    title: "Synthetic Multi-Arm Oncology Study",
    isFictional: true,
    description: "Synthetic two-arm study with shared and scoped visits.",
    centralLabName: "Central Hub",
    destinations: [
      { id: "safety", name: "Safety Lab", shortName: "Safety", role: "Safety", location: "Dallas" },
      { id: "pk", name: "PK Bioanalytical", shortName: "PK", role: "PK", location: "Boston" },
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
      {
        code: "PK-4ML",
        label: "PK Lithium Heparin 4 mL",
        volumeMl: 4,
        matrix: "Plasma",
        defaultStorage: "frozen_20",
        defaultStabilityHours: 168,
      },
    ],
    defaultEnrollment: {
      subjectCount: 10,
      siteCount: 2,
      startDate: "2027-01-04",
      enrollmentWeeks: 2,
      screeningFailureRate: 0,
      dropoutRate: 0,
    },
    defaultAssumptions: {
      seed: 123,
      iterations: 50,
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
        { id: "arm-a", name: "Arm A (Experimental)" },
        { id: "arm-b", name: "Arm B (Control)" },
      ],
      cohorts: [{ id: "biomarker", name: "Biomarker Cohort", armId: "arm-a" }],
      allocations: [
        { mode: "counts", armId: "arm-a", cohortId: "biomarker", subjectCount: 4 },
        { mode: "counts", armId: "arm-a", subjectCount: 2 },
        { mode: "counts", armId: "arm-b", subjectCount: 4 },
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
            ruleId: "col-scr-edta",
            tubeCode: "EDTA",
            tubesPerVisit: 1,
            storageCondition: "refrigerated",
            stabilityHours: 48,
            routing: { mode: "direct", destinationId: "safety" },
          },
        ],
      },
      {
        ruleId: "rule-d1",
        visitId: "D1",
        visitName: "Day 1",
        dayOffset: 0,
        isScreening: false,
        collections: [
          {
            ruleId: "col-d1-edta",
            tubeCode: "EDTA",
            tubesPerVisit: 1,
            storageCondition: "refrigerated",
            stabilityHours: 48,
            routing: { mode: "direct", destinationId: "safety" },
          },
          {
            ruleId: "col-d1-pk",
            applicability: { includeArmIds: ["arm-a"] },
            tubeCode: "PK-4ML",
            tubesPerVisit: 1,
            storageCondition: "frozen_20",
            stabilityHours: 168,
            routing: { mode: "direct", destinationId: "pk" },
          },
        ],
      },
      {
        ruleId: "rule-d15-bio",
        visitId: "D15",
        visitName: "Day 15 Biomarker",
        dayOffset: 14,
        isScreening: false,
        applicability: { includeCohortIds: ["biomarker"] },
        collections: [
          {
            ruleId: "col-d15-edta",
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
    ...overrides,
  };
}

describe("buildForecast M8-5 population-aware generation", () => {
  it("counts shared rules once per participant and scopes arm/cohort collections", () => {
    const study = makeMultiArmStudy();
    const res = buildForecast(study, study.defaultEnrollment);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // SCR (shared): 10 EDTA
    // D1 (shared visit): 10 EDTA + 6 PK-4ML (arm-a only)
    // D15 (biomarker cohort only): 4 EDTA
    expect(res.totalsByTubeCode["EDTA"]).toBe(24);
    expect(res.totalsByTubeCode["PK-4ML"]).toBe(6);
    expect(res.totalPrimaryTubes).toBe(30);

    // Arm A: 4*(SCR+D1_EDTA+D1_PK+D15) + 2*(SCR+D1_EDTA+D1_PK) = 16 + 6 = 22
    // Arm B: 4*(SCR+D1_EDTA) = 8
    expect(res.totalsByArm["arm-a"]).toBe(22);
    expect(res.totalsByArm["arm-b"]).toBe(8);
    expect(res.totalsByArm["arm-a"] + res.totalsByArm["arm-b"]).toBe(res.totalPrimaryTubes);

    // Biomarker cohort: 4*(SCR+D1_EDTA+D1_PK+D15) = 16
    expect(res.totalsByCohort["biomarker"]).toBe(16);
  });

  it("allocates proportions deterministically via Hamilton largest-remainder", () => {
    const study = makeMultiArmStudy({
      populations: {
        arms: [
          { id: "arm-a", name: "Arm A" },
          { id: "arm-b", name: "Arm B" },
          { id: "arm-c", name: "Arm C" },
        ],
        cohorts: [],
        allocations: [
          { mode: "proportions", armId: "arm-a", proportion: 0.5 },
          { mode: "proportions", armId: "arm-b", proportion: 0.25 },
          { mode: "proportions", armId: "arm-c", proportion: 0.25 },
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
      ],
    });

    const res = buildForecast(study, { ...study.defaultEnrollment, subjectCount: 10 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // 10 * [0.5, 0.25, 0.25] = [5, 2.5, 2.5] -> remainder 1 goes to arm-b (tie-break earlier index)
    expect(res.totalsByArm["arm-a"]).toBe(5);
    expect(res.totalsByArm["arm-b"]).toBe(3);
    expect(res.totalsByArm["arm-c"]).toBe(2);
  });

  it("honors per-allocation screeningFailureRate, dropoutRate, and siteIds overrides", () => {
    const study = makeMultiArmStudy({
      populations: {
        arms: [
          { id: "arm-a", name: "Arm A" },
          { id: "arm-b", name: "Arm B" },
        ],
        cohorts: [],
        allocations: [
          {
            mode: "counts",
            armId: "arm-a",
            subjectCount: 4,
            screeningFailureRate: 0.5, // adds 4 SF subjects in arm-a
            dropoutRate: 0,
            siteIds: ["Boston-01"],
          },
          {
            mode: "counts",
            armId: "arm-b",
            subjectCount: 4,
            screeningFailureRate: 0,
            dropoutRate: 0.5, // 2 dropouts in arm-b before D15
            siteIds: ["Dallas-01"],
          },
        ],
      },
      scheduleRules: [
        ...makeMultiArmStudy().scheduleRules.slice(0, 2),
        {
          ruleId: "rule-d15",
          visitId: "D15",
          visitName: "Day 15",
          dayOffset: 14,
          collections: [
            {
              ruleId: "col-d15",
              tubeCode: "EDTA",
              tubesPerVisit: 1,
              storageCondition: "refrigerated",
              stabilityHours: 48,
              routing: { mode: "direct", destinationId: "safety" },
            },
          ],
        },
      ],
    });

    const res = buildForecast(study, { ...study.defaultEnrollment, subjectCount: 8 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.sites).toEqual(["Boston-01", "Dallas-01"]);
    expect(res.screenFailedSubjectCount).toBe(4);
    expect(res.dropoutSubjectCount).toBe(2);
    expect(res.totalsBySite["Boston-01"]).toBe(
      4 * 4 + 4 * 1 // 4 enrolled * (SCR + D1_EDTA + D1_PK + D15) + 4 SF * SCR
    );
    expect(res.totalsBySite["Dallas-01"]).toBe(
      4 * 2 + 2 * 1 // 4 enrolled * (SCR + D1_EDTA) + 2 non-dropouts * D15
    );
  });

  it("blocks unresolved rules by default and excludes them in exploratory mode", () => {
    const study = makeMultiArmStudy({
      unresolvedRules: [
        {
          ruleId: "col-d1-pk",
          reason: "unknown_predicate",
          message: "Unclear PK subgroup",
          citation: { page: 5, excerpt: "PK for subset" },
        },
      ],
    });

    const blocked = buildForecast(study, study.defaultEnrollment);
    expect(blocked.ok).toBe(false);

    const exploratory = buildForecast(study, study.defaultEnrollment, {
      allowUnresolvedExploratory: true,
    });
    expect(exploratory.ok).toBe(true);
    if (!exploratory.ok) return;
    expect(exploratory.excludedUnresolvedRuleIds).toEqual(["col-d1-pk"]);
    expect(exploratory.totalsByTubeCode["PK-4ML"]).toBe(0);
  });

  it("preserves v1 AURORA-301 totals and population metadata", () => {
    const parsed = asStudyPlanV1(parseStudy(fictionalStudyRaw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const res = buildForecast(parsed.study, parsed.study.defaultEnrollment);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.arms).toEqual([{ id: "all", name: "All participants" }]);
    expect(res.totalsByArm["all"]).toBe(res.totalPrimaryTubes);
  });
});
