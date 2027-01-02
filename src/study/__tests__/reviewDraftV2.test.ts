import { describe, expect, it } from "vitest";
import { parseStudy } from "../parseStudy";
import {
  addAllocation,
  addArm,
  addCohort,
  addScheduleRule,
  computePopulationDiagnostics,
  describeApplicability,
  isV2Draft,
  removeUnresolvedRule,
  setAllocationField,
  setAllocationMode,
  setArmField,
  setCohortField,
  setScheduleCollectionApplicability,
  setScheduleRuleApplicability,
} from "../reviewDraftV2";

function makeV2Draft(): Record<string, unknown> {
  return {
    schemaVersion: 2,
    studyCode: "MULTI-201",
    title: "Multi-arm oncology study",
    isFictional: true,
    description: "Synthetic two-arm study",
    centralLabName: "Central Lab",
    destinations: [
      {
        id: "central",
        name: "Central Lab",
        shortName: "Central",
        role: "Core chemistry",
        location: "Dallas, TX",
      },
    ],
    tubeTypes: [
      {
        code: "EDTA-6ML",
        label: "K2-EDTA 6 mL",
        volumeMl: 6,
        matrix: "Plasma",
        defaultStorage: "refrigerated",
        defaultStabilityHours: 48,
      },
    ],
    defaultEnrollment: {
      subjectCount: 100,
      siteCount: 5,
      startDate: "2027-01-04",
      enrollmentWeeks: 12,
      screeningFailureRate: 0.1,
      dropoutRate: 0.05,
    },
    defaultAssumptions: {
      seed: 1,
      iterations: 100,
      missedCollection: 0.02,
      improperStorage: 0.01,
      transitLoss: 0.01,
      destruction: 0.005,
      stabilityExpiry: 0,
      siteHoldHours: 6,
      inboundTransitHours: 18,
      processingHours: 6,
      outboundTransitHours: 18,
    },
    populations: {
      arms: [
        { id: "arm-a", name: "Arm A" },
        { id: "arm-b", name: "Arm B" },
      ],
      cohorts: [{ id: "dose-1", name: "Dose 1", armId: "arm-a" }],
      allocations: [
        { mode: "counts", armId: "arm-a", subjectCount: 60 },
        { mode: "counts", armId: "arm-b", subjectCount: 40 },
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
            tubeCode: "EDTA-6ML",
            tubesPerVisit: 1,
            storageCondition: "refrigerated",
            stabilityHours: 48,
            routing: { mode: "direct", destinationId: "central" },
          },
        ],
      },
    ],
    unresolvedRules: [],
  };
}

describe("reviewDraftV2 (M8-4)", () => {
  it("detects v2 drafts and cascades arm/cohort id renames", () => {
    const draft = makeV2Draft();
    expect(isV2Draft(draft)).toBe(true);

    setScheduleRuleApplicability(draft, 0, { includeArmIds: ["arm-a"] });
    setScheduleCollectionApplicability(draft, 0, 0, { includeCohortIds: ["dose-1"] });

    setArmField(draft, 0, "id", "arm-alpha");
    setCohortField(draft, 0, "id", "cohort-d1");

    const parsed = parseStudy(draft);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.schemaVersion !== 2) return;
    expect(parsed.study.populations.cohorts[0]?.armId).toBe("arm-alpha");
    expect(parsed.study.populations.allocations[0]?.armId).toBe("arm-alpha");
    expect(parsed.study.scheduleRules[0]?.applicability?.includeArmIds).toEqual(["arm-alpha"]);
    expect(parsed.study.scheduleRules[0]?.collections[0]?.applicability?.includeCohortIds).toEqual([
      "cohort-d1",
    ]);
  });

  it("switches allocation modes cleanly and detects count/gap/overlap diagnostics", () => {
    const draft = makeV2Draft();
    addArm(draft);
    addCohort(draft);
    addAllocation(draft);
    setAllocationField(draft, 0, "subjectCount", 30);

    const parsed = parseStudy(draft);
    const diag = computePopulationDiagnostics(draft, parsed);
    expect(diag.isAllocationBalanced).toBe(false);
    expect(diag.warnings.some((w) => w.kind === "mismatch")).toBe(true);
    expect(diag.warnings.some((w) => w.kind === "gap")).toBe(true);

    setAllocationMode(draft, "proportions");
    expect(computePopulationDiagnostics(draft, parseStudy(draft)).allocationMode).toBe(
      "proportions"
    );
  });

  it("describes shared, inherited, scoped, and unresolved applicability", () => {
    const arms = [
      { id: "arm-a", name: "Arm A" },
      { id: "arm-b", name: "Arm B" },
    ];
    const cohorts = [{ id: "c1", name: "Cohort 1" }];

    expect(describeApplicability(undefined, arms, cohorts, false)).toEqual({
      label: "Shared: all participants",
      kind: "shared",
    });
    expect(describeApplicability(undefined, arms, cohorts, true)).toEqual({
      label: "Inherits visit applicability",
      kind: "inherited",
    });
    expect(describeApplicability({ includeArmIds: ["arm-a"] }, arms, cohorts)).toEqual({
      label: "Arms: Arm A",
      kind: "scoped",
    });
    expect(describeApplicability({ includeArmIds: [] }, arms, cohorts).kind).toBe("unresolved");
    expect(
      describeApplicability({ includeArmIds: ["arm-a"], excludeArmIds: ["arm-a"] }, arms, cohorts)
        .kind
    ).toBe("unresolved");
  });

  it("adds schedule rules and removes authored unresolved rules", () => {
    const draft = makeV2Draft();
    draft.unresolvedRules = [
      {
        ruleId: "rule-x",
        reason: "unknown_predicate",
        message: "Unclear condition",
        citation: { page: 3, excerpt: "Only for subset X" },
      },
    ];
    addScheduleRule(draft);
    expect((draft.scheduleRules as unknown[]).length).toBe(2);

    removeUnresolvedRule(draft, 0);
    expect((draft.unresolvedRules as unknown[]).length).toBe(0);
  });
});
