import { describe, expect, it } from "vitest";
import { fieldElementIdFromPath, flagEditorTarget, resolveJumpTarget } from "../../study/flagHandling";

describe("review flag editor targets (M7-7 / M8-4 / REV-081)", () => {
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

  it("resolves current entity index on jump after add/remove and falls back when removed", () => {
    const orig = {
      tubeTypes: [
        { code: "EDTA", label: "EDTA" },
        { code: "SST", label: "SST" },
      ],
      visits: [
        { id: "SCR", name: "Screening", dayOffset: -7, collections: [] },
        { id: "D1", name: "Day 1", dayOffset: 0, collections: [] },
      ],
    };
    const afterRemovingFirst = {
      tubeTypes: [{ code: "SST", label: "SST" }],
      visits: [{ id: "D1", name: "Day 1", dayOffset: 0, collections: [] }],
    };

    const shiftedVisit = resolveJumpTarget("visits[1].dayOffset", orig, afterRemovingFirst);
    expect(shiftedVisit.elementId).toBe("review-visit-0-day");
    expect(shiftedVisit.highlightVisitIndex).toBe(0);

    const removedVisit = resolveJumpTarget("visits[0].dayOffset", orig, afterRemovingFirst);
    expect(removedVisit.elementId).toBe("review-visits");
    expect(removedVisit.highlightVisitIndex).toBeNull();

    const shiftedTube = resolveJumpTarget("tubeTypes[1].label", orig, afterRemovingFirst);
    expect(shiftedTube.elementId).toBe("review-tube-0-label");
    expect(shiftedTube.highlightTubeIndex).toBe(0);

    const removedTube = resolveJumpTarget("tubeTypes[0].label", orig, afterRemovingFirst);
    expect(removedTube.elementId).toBe("review-tube-types");
    expect(removedTube.highlightTubeIndex).toBeNull();
  });
});
