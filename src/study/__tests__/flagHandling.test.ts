import { describe, expect, it } from "vitest";
import { isPathEdited } from "../diffStudy";
import { buildMockLabManualExtraction } from "../fictionalExtractionDemo";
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
import { addVisit, applyDraftUpdate, parseDraftRecord, removeVisit } from "../reviewDraft";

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

  it("treats filling or clearing a missing optional leaf as a correction", () => {
    const original = {
      visits: [
        {
          id: "W12",
          collections: [
            {
              tubeCode: "EDTA-6ML",
              routing: {
                aliquots: [{ id: "cardiac-w12", volumeMl: 2 }],
              },
            },
          ],
        },
      ],
    };
    const filled = {
      visits: [
        {
          id: "W12",
          collections: [
            {
              tubeCode: "EDTA-6ML",
              routing: {
                aliquots: [{ id: "cardiac-w12", volumeMl: 2, stabilityHoursOverride: 168 }],
              },
            },
          ],
        },
      ],
    };
    expect(
      isFlagCorrected(
        "visits[0].collections[0].routing.aliquots[0].stabilityHoursOverride",
        ["visits[0].collections[0].routing.aliquots[0].stabilityHoursOverride"],
        original,
        filled
      )
    ).toBe(true);
    expect(
      isFlagCorrected(
        "visits[0].collections[0].routing.aliquots[0].stabilityHoursOverride",
        [],
        original,
        original
      )
    ).toBe(false);
    expect(
      isFlagCorrected(
        "visits[0].collections[0].routing.aliquots[0].stabilityHoursOverride",
        ["visits[0].collections[0].routing.aliquots[0].stabilityHoursOverride"],
        filled,
        original
      )
    ).toBe(true);
  });

  it("still matches a visit after its id is renamed when length is unchanged", () => {
    const original = {
      visits: [
        { id: "SCR", dayOffset: -10 },
        { id: "W1D1", dayOffset: 1 },
      ],
    };
    const renamed = {
      visits: [
        { id: "SCREEN", dayOffset: -10 },
        { id: "W1D1", dayOffset: 1 },
      ],
    };
    expect(isFlagCorrected("visits[0].id", ["visits[0].id"], original, renamed)).toBe(true);
    expect(
      isFlagCorrected("visits[0].dayOffset", ["visits[0].id"], original, renamed)
    ).toBe(false);
    const renamedAndEdited = {
      visits: [
        { id: "SCREEN", dayOffset: 0 },
        { id: "W1D1", dayOffset: 1 },
      ],
    };
    expect(
      isFlagCorrected("visits[0].dayOffset", ["visits[0].dayOffset"], original, renamedAndEdited)
    ).toBe(true);
  });

  it("does not treat removing a flagged visit and adding another as correcting that flag", () => {
    const extraction = buildMockLabManualExtraction({
      subjectCount: 40,
      siteCount: 4,
      startDate: "2027-03-01",
      enrollmentWeeks: 12,
      screeningFailureRate: 0.1,
      dropoutRate: 0.1,
    });
    const original = extraction.studyDraft;
    const nextText = applyDraftUpdate(JSON.stringify(original), (draft) => {
      removeVisit(draft, 0);
      addVisit(draft);
    });
    expect(nextText).not.toBeNull();
    const current = parseDraftRecord(nextText as string);
    expect(current).not.toBeNull();
    const visits = (current as { visits: Array<{ id: string; dayOffset: number }> }).visits;
    expect(visits.map((visit) => visit.id)).toEqual(["W1D1", "W12", "V3"]);
    expect(visits[0].dayOffset).toBe(1);
    expect(isFlagCorrected("visits[0].dayOffset", [], original, current)).toBe(false);
    expect(isFlagCorrected("visits[0].id", [], original, current)).toBe(false);
    expect(
      isFlagCorrected(
        "visits[2].collections[0].routing.aliquots[0].stabilityHoursOverride",
        [],
        original,
        current
      )
    ).toBe(false);
  });

  it("keeps a collection flag on the original tubeCode across add/remove of other collections", () => {
    const original = {
      visits: [
        {
          id: "W1D1",
          collections: [
            { tubeCode: "EDTA-6ML", stabilityHours: 48 },
            { tubeCode: "SST-5ML", stabilityHours: 168 },
          ],
        },
      ],
    };
    const editedAndAdded = {
      visits: [
        {
          id: "W1D1",
          collections: [
            { tubeCode: "EDTA-6ML", stabilityHours: 72 },
            { tubeCode: "SST-5ML", stabilityHours: 168 },
            { tubeCode: "RNA-4ML", stabilityHours: 24 },
          ],
        },
      ],
    };
    expect(
      isFlagCorrected(
        "visits[0].collections[0].stabilityHours",
        ["visits[0].collections[0].stabilityHours"],
        original,
        editedAndAdded
      )
    ).toBe(true);
    const originalRemoved = {
      visits: [
        {
          id: "W1D1",
          collections: [{ tubeCode: "SST-5ML", stabilityHours: 168 }],
        },
      ],
    };
    expect(
      isFlagCorrected(
        "visits[0].collections[0].stabilityHours",
        ["visits[0].collections[0].stabilityHours"],
        original,
        originalRemoved
      )
    ).toBe(false);
  });

  it("still corrects a collection edit after adding another collection with the same tube", () => {
    const original = {
      visits: [
        {
          id: "W1D1",
          collections: [{ tubeCode: "EDTA-6ML", stabilityHours: 48 }],
        },
      ],
    };
    const addedThenEdited = {
      visits: [
        {
          id: "W1D1",
          collections: [
            { tubeCode: "EDTA-6ML", stabilityHours: 72 },
            { tubeCode: "EDTA-6ML", stabilityHours: 48 },
          ],
        },
      ],
    };
    expect(
      isFlagCorrected(
        "visits[0].collections[0].stabilityHours",
        ["visits[0].collections[0].stabilityHours"],
        original,
        addedThenEdited
      )
    ).toBe(true);
  });

  it("corrects a collection tubeCode edit at the same index", () => {
    const original = {
      visits: [
        {
          id: "W1D1",
          collections: [{ tubeCode: "EDTA-6ML", stabilityHours: 48 }],
        },
      ],
    };
    const retargeted = {
      visits: [
        {
          id: "W1D1",
          collections: [{ tubeCode: "SST-5ML", stabilityHours: 48 }],
        },
      ],
    };
    expect(
      isFlagCorrected(
        "visits[0].collections[0].tubeCode",
        ["visits[0].collections[0].tubeCode"],
        original,
        retargeted
      )
    ).toBe(true);
    expect(
      isFlagCorrected(
        "visits[0].collections[0].stabilityHours",
        ["visits[0].collections[0].tubeCode"],
        original,
        retargeted
      )
    ).toBe(false);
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
