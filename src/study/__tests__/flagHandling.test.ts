import { describe, expect, it } from "vitest";
import { isPathEdited } from "../diffStudy";
import {
  countOpenFlags,
  fieldElementIdFromPath,
  flagEditorTarget,
  flagKey,
  isFlagCorrected,
  normalizeStudyPath,
  resolveFlagStatus,
  tubeTypeIndexFromPath,
  visitIndexFromPath,
} from "../flagHandling";
import type { UncertainField } from "../extraction";

const visitFlag: UncertainField = {
  path: "study.visits",
  severity: "uncertain",
  reason: "Conditional schedules were merged.",
  suggestedAction: "Review visits.",
};

const dayFlag: UncertainField = {
  path: "visits[0].dayOffset",
  severity: "uncertain",
  reason: "Screening window midpoint.",
  suggestedAction: "Confirm the day offset.",
};

describe("flagHandling", () => {
  it("strips an optional study. prefix so flags match JSON diffs", () => {
    expect(normalizeStudyPath("study.visits")).toBe("visits");
    expect(normalizeStudyPath("visits[0].dayOffset")).toBe("visits[0].dayOffset");
    expect(isPathEdited("study.visits", ["visits[0].dayOffset"])).toBe(true);
    expect(isPathEdited("study.title", ["title"])).toBe(true);
    expect(isPathEdited("study.destinations", ["title"])).toBe(false);
  });

  it("treats a descendant edit as correcting that flag", () => {
    expect(isFlagCorrected("study.tubeTypes", ["tubeTypes[0].defaultStabilityHours"])).toBe(true);
    expect(isFlagCorrected("visits[0].dayOffset", ["visits[0].dayOffset"])).toBe(true);
    expect(isFlagCorrected("visits[0].dayOffset", ["visits[1].dayOffset"])).toBe(false);
  });

  it("does not treat array-slot splices as correcting a later indexed flag", () => {
    expect(
      isFlagCorrected("visits[2].collections[0].routing.aliquots[0].stabilityHoursOverride", [
        "visits[2]",
      ])
    ).toBe(false);
    expect(isFlagCorrected("visits[0].dayOffset", ["visits[0]"])).toBe(false);
    expect(isFlagCorrected("study.visits", ["visits[2]"])).toBe(true);
    expect(
      isFlagCorrected("visits[2].collections[0].routing.aliquots[0].stabilityHoursOverride", [
        "visits[2].collections[0].routing.aliquots[0].stabilityHoursOverride",
      ])
    ).toBe(true);
  });

  it("does not auto-correct an indexed flag when a different visit occupies that index", () => {
    const original = {
      visits: [
        { id: "SCR", dayOffset: -10 },
        { id: "W1D1", dayOffset: 1 },
        { id: "W12", dayOffset: 85 },
      ],
    };
    const afterRemovingScreening = {
      visits: [
        { id: "W1D1", dayOffset: 1 },
        { id: "W12", dayOffset: 85 },
      ],
    };
    expect(
      isFlagCorrected(
        "visits[0].dayOffset",
        ["visits[0].dayOffset"],
        original,
        afterRemovingScreening
      )
    ).toBe(false);
    expect(
      isFlagCorrected("visits[0].dayOffset", ["visits[0].dayOffset"], original, {
        visits: [
          { id: "SCR", dayOffset: 0 },
          { id: "W1D1", dayOffset: 1 },
          { id: "W12", dayOffset: 85 },
        ],
      })
    ).toBe(true);
    expect(
      isFlagCorrected("study.visits", ["visits[0]"], original, afterRemovingScreening)
    ).toBe(true);
  });

  it("routes flags to the visit editor, tube editor, or JSON", () => {
    expect(flagEditorTarget("study.visits")).toBe("visits");
    expect(flagEditorTarget("visits[2].collections[0].routing")).toBe("visits");
    expect(flagEditorTarget("study.tubeTypes")).toBe("tubeTypes");
    expect(flagEditorTarget("citations.page")).toBe("json");
    expect(visitIndexFromPath("visits[2].name")).toBe(2);
    expect(tubeTypeIndexFromPath("tubeTypes[1].defaultStabilityHours")).toBe(1);
    expect(fieldElementIdFromPath("visits[0].dayOffset")).toBe("review-visit-0-day");
    expect(
      fieldElementIdFromPath("visits[2].collections[0].routing.aliquots[0].stabilityHoursOverride")
    ).toBe("review-aq-2-0-0-stab");
    expect(fieldElementIdFromPath("study.tubeTypes")).toBeNull();
  });

  it("counts a flag as open until it is accepted or corrected", () => {
    expect(resolveFlagStatus(dayFlag, [], new Set())).toBe("open");
    expect(resolveFlagStatus(dayFlag, ["visits[0].dayOffset"], new Set())).toBe("corrected");
    expect(resolveFlagStatus(visitFlag, [], new Set([flagKey(visitFlag)]))).toBe("accepted");
    expect(countOpenFlags([visitFlag, dayFlag], [], new Set())).toBe(2);
    expect(countOpenFlags([visitFlag, dayFlag], ["visits[0].dayOffset"], new Set([flagKey(visitFlag)]))).toBe(
      0
    );
  });
});
