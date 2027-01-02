import { describe, expect, it } from "vitest";
import { fieldElementIdFromPath, flagEditorTarget } from "../../study/flagHandling";

describe("review flag editor targets (M7-7 / M8-4)", () => {
  it("sends visit and tube flags to structured editors instead of JSON-only", () => {
    expect(flagEditorTarget("study.visits")).toBe("visits");
    expect(flagEditorTarget("visits[0].dayOffset")).toBe("visits");
    expect(flagEditorTarget("study.tubeTypes")).toBe("tubeTypes");
    expect(flagEditorTarget("citations")).toBe("json");
  });

  it("routes v2 population, scheduleRule, and unresolvedRule flags to their editors", () => {
    expect(flagEditorTarget("populations.allocations")).toBe("populations");
    expect(flagEditorTarget("populations.arms[0].name")).toBe("populations");
    expect(flagEditorTarget("scheduleRules[1].applicability")).toBe("visits");
    expect(flagEditorTarget("unresolvedRules[0]")).toBe("unresolved");

    expect(fieldElementIdFromPath("populations.arms[0].name")).toBe("review-arm-0-name");
    expect(fieldElementIdFromPath("scheduleRules[1].applicability")).toBe(
      "review-visit-1-applicability"
    );
    expect(fieldElementIdFromPath("scheduleRules[0].collections[1].applicability")).toBe(
      "review-col-0-1-applicability"
    );
    expect(fieldElementIdFromPath("unresolvedRules[0]")).toBe("review-unresolved-0");
  });
});
