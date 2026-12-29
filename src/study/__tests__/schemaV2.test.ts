import { describe, expect, it } from "vitest";
import fictionalStudy from "../fictionalStudy.json";
import { asStudyPlanV1, normalizeParsedStudyToV2, parseStudy } from "../parseStudy";
import {
  allocateByLargestRemainder,
  emptyIncludeIsUnresolved,
  includeExcludeOverlap,
  inheritedCollectionApplicability,
  isSharedApplicability,
  mapStudyPlanV1ToV2,
  mapV1CollectionRuleId,
  mapV1VisitRuleId,
  participantMatchesApplicability,
  proportionsSumToOne,
  V1_IMPLICIT_ARM_ID,
} from "../schemaV2";

describe("StudyPlan v2 applicability helpers", () => {
  it("treats omitted and empty applicability as shared", () => {
    expect(isSharedApplicability(undefined)).toBe(true);
    expect(isSharedApplicability({})).toBe(true);
    expect(isSharedApplicability({ includeArmIds: ["A"] })).toBe(false);
  });

  it("treats empty include lists as unresolved rather than nobody or everybody", () => {
    expect(emptyIncludeIsUnresolved({ includeArmIds: [] })).toBe(true);
    expect(emptyIncludeIsUnresolved({ includeCohortIds: [] })).toBe(true);
    expect(emptyIncludeIsUnresolved({ includeArmIds: ["A"] })).toBe(false);
  });

  it("detects include/exclude overlap on the same id", () => {
    expect(
      includeExcludeOverlap({
        includeArmIds: ["A", "B"],
        excludeArmIds: ["B"],
      })
    ).toEqual(["B"]);
  });

  it("matches participants with AND semantics and does not default empty include to all", () => {
    const armA = { armId: "A" };
    const armBCohort = { armId: "B", cohortId: "exp" };

    expect(participantMatchesApplicability(armA, undefined)).toBe(true);
    expect(
      participantMatchesApplicability(armA, { includeArmIds: ["A"] })
    ).toBe(true);
    expect(
      participantMatchesApplicability(armA, { includeArmIds: ["B"] })
    ).toBe(false);
    expect(
      participantMatchesApplicability(armA, { includeCohortIds: ["exp"] })
    ).toBe(false);
    expect(
      participantMatchesApplicability(armBCohort, { includeCohortIds: ["exp"] })
    ).toBe(true);
    expect(participantMatchesApplicability(armA, { includeArmIds: [] })).toBe(
      false
    );
    expect(
      participantMatchesApplicability(armA, {
        excludeArmIds: ["A"],
      })
    ).toBe(false);
    expect(
      participantMatchesApplicability(armA, {
        excludeCohortIds: ["exp"],
      })
    ).toBe(true);
  });

  it("lets a collection override inherit visit-level applicability when omitted", () => {
    const visit = { includeArmIds: ["A"] };
    expect(inheritedCollectionApplicability(visit, undefined)).toEqual(visit);
    expect(
      inheritedCollectionApplicability(visit, { includeArmIds: ["B"] })
    ).toEqual({ includeArmIds: ["B"] });
  });
});

describe("Hamilton largest-remainder allocation", () => {
  it("splits 100 subjects 2:1 into 67 and 33", () => {
    expect(allocateByLargestRemainder(100, [2 / 3, 1 / 3])).toEqual([67, 33]);
  });

  it("gives leftover subjects to the largest remainder and breaks ties by index", () => {
    expect(allocateByLargestRemainder(10, [1 / 3, 1 / 3, 1 / 3])).toEqual([
      4, 3, 3,
    ]);
  });

  it("returns zeros for an empty proportion list when total is 0", () => {
    expect(allocateByLargestRemainder(0, [])).toEqual([]);
  });

  it("accepts proportions that sum to 1 within epsilon and rejects 1:1 silent equality", () => {
    expect(proportionsSumToOne([2 / 3, 1 / 3])).toBe(true);
    expect(proportionsSumToOne([0.5, 0.5])).toBe(true);
    expect(proportionsSumToOne([0.5, 0.4])).toBe(false);
  });
});

describe("v1 to in-memory v2 mapping", () => {
  it("maps AURORA-301 onto a single implicit arm with stable rule ids", () => {
    const parsed = asStudyPlanV1(parseStudy(fictionalStudy));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const v2 = mapStudyPlanV1ToV2(parsed.study);
    expect(v2.schemaVersion).toBe(2);
    expect(v2.studyCode).toBe("AURORA-301");
    expect(v2.populations.arms).toEqual([
      { id: V1_IMPLICIT_ARM_ID, name: "All participants" },
    ]);
    expect(v2.populations.cohorts).toEqual([]);
    expect(v2.populations.allocations).toEqual([
      {
        mode: "counts",
        armId: V1_IMPLICIT_ARM_ID,
        subjectCount: 48,
      },
    ]);
    expect(v2.unresolvedRules).toEqual([]);
    expect(v2.scheduleRules).toHaveLength(parsed.study.visits.length);

    const firstVisit = parsed.study.visits[0];
    const firstRule = v2.scheduleRules[0];
    expect(firstRule.ruleId).toBe(mapV1VisitRuleId(firstVisit.id));
    expect(firstRule.visitId).toBe(firstVisit.id);
    expect(firstRule.applicability).toBeUndefined();
    expect(firstRule.collections).toHaveLength(firstVisit.collections.length);
    expect(firstRule.collections[0].ruleId).toBe(
      mapV1CollectionRuleId(firstVisit.id, 0, firstVisit.collections[0].tubeCode)
    );
    expect(firstRule.collections[0].applicability).toBeUndefined();
    expect(firstRule.collections[0].routing).toEqual(
      firstVisit.collections[0].routing
    );
  });

  it("does not treat the in-memory v1 mapping as authored v2 JSON", () => {
    const parsed = asStudyPlanV1(parseStudy(fictionalStudy));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const mapped = mapStudyPlanV1ToV2(parsed.study);
    const authored = parseStudy(mapped);
    expect(authored.ok).toBe(false);
    if (!authored.ok) {
      expect(authored.errors.some((e) => e.message.includes("reserved"))).toBe(true);
    }
  });

  it("normalizes a parsed v1 study to the same in-memory v2 view", () => {
    const parsed = parseStudy(fictionalStudy);
    const normalized = normalizeParsedStudyToV2(parsed);
    const v1 = asStudyPlanV1(parsed);
    expect(normalized.ok).toBe(true);
    expect(v1.ok).toBe(true);
    if (!normalized.ok || !v1.ok) return;
    expect(normalized.study).toEqual(mapStudyPlanV1ToV2(v1.study));
  });
});
