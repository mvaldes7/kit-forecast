import { describe, expect, it } from "vitest";
import { buildMockLabManualExtraction } from "../fictionalExtractionDemo";
import { asStudyPlanV1, parseStudy } from "../parseStudy";
import {
  addVisit,
  applyDraftUpdate,
  parseDraftRecord,
  removeVisit,
  setCollectionField,
  setCollectionRoutingMode,
  setTubeTypeField,
  setVisitField,
} from "../reviewDraft";

const enrollment = {
  subjectCount: 40,
  siteCount: 4,
  startDate: "2027-03-01",
  enrollmentWeeks: 12,
  screeningFailureRate: 0.1,
  dropoutRate: 0.1,
};

describe("reviewDraft visit and tube edits", () => {
  it("patches visit day offset and still passes parseStudy", () => {
    const extraction = buildMockLabManualExtraction(enrollment);
    const text = JSON.stringify(extraction.studyDraft, null, 2);
    const next = applyDraftUpdate(text, (draft) => {
      setVisitField(draft, 0, "dayOffset", -14);
      setVisitField(draft, 0, "name", "Screening (revised)");
    });
    expect(next).not.toBeNull();
    const parsed = asStudyPlanV1(parseStudy(JSON.parse(next as string)));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.study.visits[0].dayOffset).toBe(-14);
      expect(parsed.study.visits[0].name).toBe("Screening (revised)");
    }
  });

  it("adds and removes visits without dropping below one visit", () => {
    const extraction = buildMockLabManualExtraction(enrollment);
    const text = JSON.stringify(extraction.studyDraft, null, 2);
    const added = applyDraftUpdate(text, (draft) => addVisit(draft));
    expect(added).not.toBeNull();
    const addedParsed = asStudyPlanV1(parseStudy(JSON.parse(added as string)));
    expect(addedParsed.ok).toBe(true);
    if (addedParsed.ok) {
      expect(addedParsed.study.visits.length).toBe(4);
    }

    const removed = applyDraftUpdate(added as string, (draft) => {
      removeVisit(draft, 3);
      removeVisit(draft, 0);
      removeVisit(draft, 0);
      removeVisit(draft, 0);
    });
    const removedParsed = asStudyPlanV1(parseStudy(JSON.parse(removed as string)));
    expect(removedParsed.ok).toBe(true);
    if (removedParsed.ok) {
      expect(removedParsed.study.visits.length).toBe(1);
    }
  });

  it("updates collection stability and converts routing to split", () => {
    const extraction = buildMockLabManualExtraction(enrollment);
    const text = JSON.stringify(extraction.studyDraft, null, 2);
    const next = applyDraftUpdate(text, (draft) => {
      setCollectionField(draft, 0, 0, "stabilityHours", 72);
      setCollectionRoutingMode(draft, 0, 0, "split");
    });
    const parsed = asStudyPlanV1(parseStudy(JSON.parse(next as string)));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.study.visits[0].collections[0].stabilityHours).toBe(72);
      expect(parsed.study.visits[0].collections[0].routing.mode).toBe("split");
    }
  });

  it("renames a tube code in collections and optional loss overrides", () => {
    const extraction = buildMockLabManualExtraction(enrollment);
    const draft = parseDraftRecord(JSON.stringify(extraction.studyDraft));
    expect(draft).not.toBeNull();
    if (!draft) return;
    draft.defaultAssumptions = {
      ...(draft.defaultAssumptions as Record<string, unknown>),
      tubeLossOverrides: {
        "EDTA-6ML": { missedCollection: 0.04 },
      },
    };
    const text = JSON.stringify(draft, null, 2);
    const next = applyDraftUpdate(text, (nextDraft) => {
      setTubeTypeField(nextDraft, 0, "defaultStabilityHours", 72);
      setTubeTypeField(nextDraft, 0, "code", "K2-PL-B");
    });
    const parsed = asStudyPlanV1(parseStudy(JSON.parse(next as string)));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.study.tubeTypes[0].code).toBe("K2-PL-B");
      expect(parsed.study.tubeTypes[0].defaultStabilityHours).toBe(72);
      expect(parsed.study.visits[0].collections[0].tubeCode).toBe("K2-PL-B");
      expect(parsed.study.defaultAssumptions.tubeLossOverrides?.["K2-PL-B"]?.missedCollection).toBe(
        0.04
      );
    }
  });

  it("leaves other tubes' collections alone when renaming a committed code", () => {
    const extraction = buildMockLabManualExtraction(enrollment);
    const text = JSON.stringify(extraction.studyDraft, null, 2);
    const next = applyDraftUpdate(text, (draft) => {
      setTubeTypeField(draft, 0, "code", "K2-PL-B");
    });
    const parsed = asStudyPlanV1(parseStudy(JSON.parse(next as string)));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.study.visits[1].collections[1].tubeCode).toBe("SST-5ML");
    }
  });

  it("does not rename collections when the new tube code is empty", () => {
    const extraction = buildMockLabManualExtraction(enrollment);
    const text = JSON.stringify(extraction.studyDraft, null, 2);
    const next = applyDraftUpdate(text, (draft) => {
      setTubeTypeField(draft, 0, "code", "");
      setTubeTypeField(draft, 0, "code", "K2-PL-B");
    });
    const parsed = asStudyPlanV1(parseStudy(JSON.parse(next as string)));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.study.tubeTypes[0].code).toBe("K2-PL-B");
      expect(parsed.study.visits[0].collections[0].tubeCode).toBe("K2-PL-B");
    }
  });

  it("drops a stale loss override when the destination code already has one", () => {
    const extraction = buildMockLabManualExtraction(enrollment);
    const draft = parseDraftRecord(JSON.stringify(extraction.studyDraft));
    expect(draft).not.toBeNull();
    if (!draft) return;
    draft.defaultAssumptions = {
      ...(draft.defaultAssumptions as Record<string, unknown>),
      tubeLossOverrides: {
        "EDTA-6ML": { missedCollection: 0.04 },
        "SST-5ML": { missedCollection: 0.09 },
      },
    };
    const text = JSON.stringify(draft, null, 2);
    const next = applyDraftUpdate(text, (nextDraft) => {
      setTubeTypeField(nextDraft, 0, "code", "SST-5ML");
    });
    const parsedDraft = parseDraftRecord(next as string);
    expect(parsedDraft).not.toBeNull();
    if (!parsedDraft) return;
    const assumptions = parsedDraft.defaultAssumptions as Record<string, unknown>;
    const overrides = assumptions.tubeLossOverrides as Record<string, unknown>;
    expect(overrides["EDTA-6ML"]).toBeUndefined();
    expect(overrides["SST-5ML"]).toEqual({ missedCollection: 0.09 });
  });
});
