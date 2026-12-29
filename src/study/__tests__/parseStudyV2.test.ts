import { describe, expect, it } from "vitest";
import fictionalStudy from "../fictionalStudy.json";
import {
  asStudyPlanV1,
  normalizeParsedStudyToV2,
  parseStudy,
  parseStudyJsonText,
  RUNTIME_V1_ONLY_MESSAGE,
} from "../parseStudy";
import { detectUnresolvedPredicatesFromDraft } from "../parseStudyV2";

function sharedEnvelope(): Record<string, unknown> {
  return {
    schemaVersion: 2,
    studyCode: "NOVA-201",
    title: "Fictional two-arm oncology example",
    isFictional: true,
    description: "Synthetic two-arm schedule used to test authored schemaVersion 2 parsing.",
    centralLabName: "Central Lab Hub (Chicago)",
    destinations: structuredClone(fictionalStudy.destinations),
    tubeTypes: structuredClone(fictionalStudy.tubeTypes),
    defaultEnrollment: {
      subjectCount: 90,
      siteCount: 6,
      startDate: "2027-01-04",
      enrollmentWeeks: 16,
      screeningFailureRate: 0.15,
      dropoutRate: 0.12,
    },
    defaultAssumptions: structuredClone(fictionalStudy.defaultAssumptions),
  };
}

function directEdtaCollection(ruleId: string, extras: Record<string, unknown> = {}) {
  return {
    ruleId,
    tubeCode: "EDTA-4ML",
    tubesPerVisit: 1,
    storageCondition: "refrigerated",
    stabilityHours: 48,
    routing: { mode: "direct", destinationId: "central-safety" },
    ...extras,
  };
}

function validTwoArmStudy(): Record<string, unknown> {
  return {
    ...sharedEnvelope(),
    populations: {
      arms: [
        { id: "active", name: "Active" },
        { id: "placebo", name: "Placebo" },
      ],
      cohorts: [{ id: "expansion", name: "Expansion", armId: "active" }],
      allocations: [
        { mode: "counts", armId: "active", subjectCount: 60 },
        { mode: "counts", armId: "placebo", subjectCount: 30 },
      ],
    },
    scheduleRules: [
      {
        ruleId: "visit:scr",
        visitId: "scr",
        visitName: "Screening",
        dayOffset: -14,
        isScreening: true,
        collections: [directEdtaCollection("visit:scr:edta")],
      },
      {
        ruleId: "visit:w0",
        visitId: "w0",
        visitName: "Baseline",
        dayOffset: 0,
        collections: [
          directEdtaCollection("visit:w0:edta"),
          {
            ruleId: "visit:w0:pax-active",
            tubeCode: "PAX-2.5ML",
            tubesPerVisit: 1,
            storageCondition: "ultra_low_80",
            stabilityHours: 336,
            routing: { mode: "direct", destinationId: "specialty-biomarker" },
            applicability: { includeArmIds: ["active"] },
          },
        ],
      },
    ],
    unresolvedRules: [],
  };
}

function errorPaths(result: ReturnType<typeof parseStudy>): string[] {
  return result.ok ? [] : result.errors.map((e) => e.path);
}

describe("parseStudy schemaVersion 2", () => {
  it("accepts a valid two-arm authored study", () => {
    const result = parseStudy(validTwoArmStudy());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schemaVersion).toBe(2);
    if (result.schemaVersion !== 2) return;
    expect(result.study.studyCode).toBe("NOVA-201");
    expect(result.study.populations.arms.map((a) => a.id)).toEqual(["active", "placebo"]);
    expect(result.study.scheduleRules).toHaveLength(2);
    expect(result.study.unresolvedRules).toEqual([]);
  });

  it("keeps v1 AURORA-301 as schemaVersion 1 and does not rewrite it to v2", () => {
    const result = parseStudy(fictionalStudy);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schemaVersion).toBe(1);
    expect("visits" in result.study).toBe(true);
  });

  it("rejects reserved arm id all in authored v2", () => {
    const draft = validTwoArmStudy();
    const populations = draft.populations as {
      arms: Array<{ id: string; name: string }>;
      allocations: Array<Record<string, unknown>>;
    };
    populations.arms[0].id = "all";
    populations.allocations[0].armId = "all";
    const result = parseStudy(draft);
    expect(result.ok).toBe(false);
    expect(errorPaths(result)).toContain("populations.arms[0].id");
  });

  it("rejects mixed allocation modes and count totals that do not match subjectCount", () => {
    const mixed = validTwoArmStudy();
    const mixedAlloc = (mixed.populations as { allocations: Array<Record<string, unknown>> })
      .allocations;
    mixedAlloc[1] = { mode: "proportions", armId: "placebo", proportion: 0.3 };
    const mixedResult = parseStudy(mixed);
    expect(mixedResult.ok).toBe(false);
    expect(errorPaths(mixedResult)).toContain("populations.allocations[1].mode");

    const badSum = validTwoArmStudy();
    const countAlloc = (badSum.populations as { allocations: Array<{ subjectCount: number }> })
      .allocations;
    countAlloc[0].subjectCount = 40;
    const sumResult = parseStudy(badSum);
    expect(sumResult.ok).toBe(false);
    expect(errorPaths(sumResult)).toContain("populations.allocations");
  });

  it("accepts proportion allocations that sum to 1 and rejects silent 1:1 leftovers", () => {
    const ok = validTwoArmStudy();
    (ok.populations as { allocations: unknown }).allocations = [
      { mode: "proportions", armId: "active", proportion: 2 / 3 },
      { mode: "proportions", armId: "placebo", proportion: 1 / 3 },
    ];
    expect(parseStudy(ok).ok).toBe(true);

    const bad = validTwoArmStudy();
    (bad.populations as { allocations: unknown }).allocations = [
      { mode: "proportions", armId: "active", proportion: 0.5 },
      { mode: "proportions", armId: "placebo", proportion: 0.4 },
    ];
    const result = parseStudy(bad);
    expect(result.ok).toBe(false);
    expect(errorPaths(result)).toContain("populations.allocations");
  });

  it("rejects unknown allocation population references and nested cohort arm mismatch", () => {
    const unknownArm = validTwoArmStudy();
    (unknownArm.populations as { allocations: Array<{ armId: string }> }).allocations[0].armId =
      "missing";
    expect(errorPaths(parseStudy(unknownArm))).toContain("populations.allocations[0].armId");

    const nested = validTwoArmStudy();
    (nested.populations as { allocations: Array<Record<string, unknown>> }).allocations[1] = {
      mode: "counts",
      armId: "placebo",
      cohortId: "expansion",
      subjectCount: 30,
    };
    expect(errorPaths(parseStudy(nested))).toContain("populations.allocations[1].cohortId");
  });

  it("rejects duplicate ruleId and visitId", () => {
    const dupRule = validTwoArmStudy();
    const rules = dupRule.scheduleRules as Array<{ ruleId: string; visitId: string }>;
    rules[1].ruleId = rules[0].ruleId;
    expect(errorPaths(parseStudy(dupRule))).toContain("scheduleRules[1].ruleId");

    const dupVisit = validTwoArmStudy();
    const visits = dupVisit.scheduleRules as Array<{ visitId: string }>;
    visits[1].visitId = visits[0].visitId;
    expect(errorPaths(parseStudy(dupVisit))).toContain("scheduleRules[1].visitId");
  });

  it("records empty include lists as unresolved rather than shared or nobody", () => {
    const draft = validTwoArmStudy();
    const rules = draft.scheduleRules as Array<{ collections: Array<Record<string, unknown>> }>;
    rules[1].collections[1].applicability = { includeArmIds: [] };
    const result = parseStudy(draft);
    expect(result.ok).toBe(true);
    if (!result.ok || result.schemaVersion !== 2) return;
    expect(result.study.unresolvedRules.some((r) => r.reason === "empty_include")).toBe(true);
  });

  it("records include/exclude overlap and unknown applicability ids as unresolved", () => {
    const overlap = validTwoArmStudy();
    const overlapRules = overlap.scheduleRules as Array<{
      collections: Array<Record<string, unknown>>;
    }>;
    overlapRules[1].collections[1].applicability = {
      includeArmIds: ["active"],
      excludeArmIds: ["active"],
    };
    const overlapResult = parseStudy(overlap);
    expect(overlapResult.ok).toBe(true);
    if (!overlapResult.ok || overlapResult.schemaVersion !== 2) return;
    expect(
      overlapResult.study.unresolvedRules.some((r) => r.reason === "conflicting_statements")
    ).toBe(true);

    const unknown = validTwoArmStudy();
    const unknownRules = unknown.scheduleRules as Array<{
      collections: Array<Record<string, unknown>>;
    }>;
    unknownRules[1].collections[1].applicability = { includeArmIds: ["not-an-arm"] };
    const unknownResult = parseStudy(unknown);
    expect(unknownResult.ok).toBe(true);
    if (!unknownResult.ok || unknownResult.schemaVersion !== 2) return;
    expect(
      unknownResult.study.unresolvedRules.some((r) => r.reason === "unknown_population_id")
    ).toBe(true);
  });

  it("records a nested cohort that cannot belong to the included or excluded arms", () => {
    const wrongArm = validTwoArmStudy();
    const wrongArmRules = wrongArm.scheduleRules as Array<{
      collections: Array<Record<string, unknown>>;
    }>;
    wrongArmRules[1].collections[1].applicability = {
      includeArmIds: ["placebo"],
      includeCohortIds: ["expansion"],
    };
    const wrongArmResult = parseStudy(wrongArm);
    expect(wrongArmResult.ok).toBe(true);
    if (!wrongArmResult.ok || wrongArmResult.schemaVersion !== 2) return;
    expect(
      wrongArmResult.study.unresolvedRules.some(
        (r) =>
          r.reason === "conflicting_statements" &&
          r.ruleId === "visit:w0:pax-active" &&
          r.message.includes("nested under arm")
      )
    ).toBe(true);

    const excludedParent = validTwoArmStudy();
    const excludedRules = excludedParent.scheduleRules as Array<{
      collections: Array<Record<string, unknown>>;
    }>;
    excludedRules[1].collections[1].applicability = {
      excludeArmIds: ["active"],
      includeCohortIds: ["expansion"],
    };
    const excludedResult = parseStudy(excludedParent);
    expect(excludedResult.ok).toBe(true);
    if (!excludedResult.ok || excludedResult.schemaVersion !== 2) return;
    expect(
      excludedResult.study.unresolvedRules.some(
        (r) => r.reason === "conflicting_statements" && r.message.includes("excludeArmIds")
      )
    ).toBe(true);

    const matchingParent = validTwoArmStudy();
    const matchingRules = matchingParent.scheduleRules as Array<{
      collections: Array<Record<string, unknown>>;
    }>;
    matchingRules[1].collections[1].applicability = {
      includeArmIds: ["active"],
      includeCohortIds: ["expansion"],
    };
    const matchingResult = parseStudy(matchingParent);
    expect(matchingResult.ok).toBe(true);
    if (!matchingResult.ok || matchingResult.schemaVersion !== 2) return;
    expect(matchingResult.study.unresolvedRules).toEqual([]);
  });

  it("records overlapping visit+tube collections that would double-count a population", () => {
    const draft = validTwoArmStudy();
    const rules = draft.scheduleRules as Array<{ collections: Array<Record<string, unknown>> }>;
    rules[1].collections.push(
      directEdtaCollection("visit:w0:edta-again", { applicability: { includeArmIds: ["active"] } })
    );
    const result = parseStudy(draft);
    expect(result.ok).toBe(true);
    if (!result.ok || result.schemaVersion !== 2) return;
    expect(result.study.unresolvedRules.some((r) => r.reason === "overlapping_rules")).toBe(true);
  });

  it("does not flag overlapping_rules when scoped collections target disjoint arms", () => {
    const draft = validTwoArmStudy();
    const rules = draft.scheduleRules as Array<{ collections: Array<Record<string, unknown>> }>;
    rules[1].collections = [
      directEdtaCollection("visit:w0:edta-active", { applicability: { includeArmIds: ["active"] } }),
      directEdtaCollection("visit:w0:edta-placebo", {
        applicability: { includeArmIds: ["placebo"] },
      }),
    ];
    const result = parseStudy(draft);
    expect(result.ok).toBe(true);
    if (!result.ok || result.schemaVersion !== 2) return;
    expect(result.study.unresolvedRules).toEqual([]);
  });

  it("keeps authored unresolvedRules and merges parser-detected ones", () => {
    const draft = validTwoArmStudy();
    draft.unresolvedRules = [
      {
        ruleId: "visit:w0:pax-active",
        reason: "crossover_or_adaptive",
        message: "Protocol mentions optional crossover after progression.",
        citation: { page: 12, excerpt: "Subjects may cross over after progression." },
      },
    ];
    const rules = draft.scheduleRules as Array<{ collections: Array<Record<string, unknown>> }>;
    rules[1].collections[1].applicability = { includeArmIds: [] };
    const result = parseStudy(draft);
    expect(result.ok).toBe(true);
    if (!result.ok || result.schemaVersion !== 2) return;
    const reasons = result.study.unresolvedRules.map((r) => r.reason);
    expect(reasons).toContain("crossover_or_adaptive");
    expect(reasons).toContain("empty_include");
  });

  it("accepts unresolved-rule citations that omit page for Word or plain-text sources", () => {
    const draft = validTwoArmStudy();
    draft.unresolvedRules = [
      {
        ruleId: "visit:w0:pax-active",
        reason: "unknown_predicate",
        message: "PK if clinically indicated is not a supported applicability expression.",
        citation: { excerpt: "Collect PK if clinically indicated after dosing." },
      },
    ];
    const result = parseStudy(draft);
    expect(result.ok).toBe(true);
    if (!result.ok || result.schemaVersion !== 2) return;
    const rule = result.study.unresolvedRules.find((r) => r.reason === "unknown_predicate");
    expect(rule?.citation?.excerpt).toContain("clinically indicated");
    expect(rule?.citation?.page).toBeUndefined();
  });

  it("rejects unknown v2 fields and v1 visits on a v2 document", () => {
    const extra = validTwoArmStudy();
    extra.visits = [];
    extra.unexpected = true;
    const result = parseStudy(extra);
    expect(result.ok).toBe(false);
    const paths = errorPaths(result);
    expect(paths).toContain("visits");
    expect(paths).toContain("unexpected");
  });

  it("normalizes authored v2 through normalizeParsedStudyToV2 without mapping onto arm all", () => {
    const parsed = parseStudy(validTwoArmStudy());
    const normalized = normalizeParsedStudyToV2(parsed);
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    expect(normalized.study.schemaVersion).toBe(2);
    expect(normalized.study.populations.arms.map((a) => a.id)).toEqual(["active", "placebo"]);
  });

  it("blocks runtime consumers from loading valid v2 JSON as StudyPlan v1", () => {
    const parsed = parseStudyJsonText(JSON.stringify(validTwoArmStudy()));
    const runtime = asStudyPlanV1(parsed);
    expect(parsed.ok).toBe(true);
    expect(runtime.ok).toBe(false);
    if (!runtime.ok) {
      expect(runtime.errors[0]?.message).toBe(RUNTIME_V1_ONLY_MESSAGE);
    }
  });

  it("does not flag applicability ids as unknown when the arm catalog is rejected as a whole", () => {
    const draft = validTwoArmStudy();
    (draft.populations as { arms: unknown }).arms = [];
    const detected = detectUnresolvedPredicatesFromDraft(draft);
    expect(detected.some((rule) => rule.reason === "unknown_population_id")).toBe(false);
  });

  it("still flags empty includes and genuine unknown ids when the catalog parses", () => {
    const emptyInclude = validTwoArmStudy();
    const emptyRules = emptyInclude.scheduleRules as Array<{
      collections: Array<Record<string, unknown>>;
    }>;
    emptyRules[1].collections[1].applicability = { includeArmIds: [] };
    expect(
      detectUnresolvedPredicatesFromDraft(emptyInclude).some((rule) => rule.reason === "empty_include")
    ).toBe(true);

    const unknown = validTwoArmStudy();
    const unknownRules = unknown.scheduleRules as Array<{
      collections: Array<Record<string, unknown>>;
    }>;
    unknownRules[1].collections[1].applicability = { includeArmIds: ["not-an-arm"] };
    expect(
      detectUnresolvedPredicatesFromDraft(unknown).some(
        (rule) => rule.reason === "unknown_population_id" && rule.message.includes("not-an-arm")
      )
    ).toBe(true);
  });
});
