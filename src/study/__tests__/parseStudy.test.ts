import { diffStudyValues, isPathEdited } from "../diffStudy";
import { describe, expect, it } from "vitest";
import fictionalStudy from "../fictionalStudy.json";
import { asStudyPlanV1, parseStudy, parseStudyJsonText } from "../parseStudy";
import { MAX_STUDY_UPLOAD_BYTES } from "../types";

describe("parseStudy", () => {
  it("validates the bundled fictional AURORA-301 study cleanly", () => {
    const result = asStudyPlanV1(parseStudy(fictionalStudy));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.study.studyCode).toBe("AURORA-301");
      expect(result.study.isFictional).toBe(true);
      expect(result.study.visits.length).toBeGreaterThanOrEqual(5);
    }
  });

  it("reports field-path errors for unknown tube codes, duplicate IDs, and unknown fields", () => {
    const bad = structuredClone(fictionalStudy) as Record<string, unknown>;
    bad.unexpectedField = "nope";
    const visits = bad.visits as Array<{ collections: Array<{ tubeCode: string }> }>;
    visits[0].collections[0].tubeCode = "MISSING-TUBE";
    const dests = bad.destinations as Array<{ id: string }>;
    dests[1].id = dests[0].id;

    const result = parseStudy(bad);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.errors.map((e) => e.path);
      expect(paths).toContain("unexpectedField");
      expect(paths).toContain("visits[0].collections[0].tubeCode");
      expect(paths).toContain("destinations[1].id");
    }
  });

  it("fills default dwell hours when they are omitted from JSON", () => {
    const copy = structuredClone(fictionalStudy) as {
      defaultAssumptions: Record<string, unknown>;
    };
    delete copy.defaultAssumptions.siteHoldHours;
    delete copy.defaultAssumptions.inboundTransitHours;
    delete copy.defaultAssumptions.processingHours;
    delete copy.defaultAssumptions.outboundTransitHours;
    const result = asStudyPlanV1(parseStudy(copy));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.study.defaultAssumptions.siteHoldHours).toBe(6);
      expect(result.study.defaultAssumptions.inboundTransitHours).toBe(18);
    }
  });

  it("rejects dwell hours above the 336 hour cap", () => {
    const copy = structuredClone(fictionalStudy);
    copy.defaultAssumptions.inboundTransitHours = 400;
    const result = parseStudy(copy);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.path)).toContain("defaultAssumptions.inboundTransitHours");
    }
  });

  it("rejects probabilities outside [0, 1] and invalid dates", () => {
    const bad = structuredClone(fictionalStudy);
    bad.defaultAssumptions.transitLoss = 1.5;
    bad.defaultEnrollment.startDate = "2027-02-30";

    const result = parseStudy(bad);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.errors.map((e) => e.path);
      expect(paths).toContain("defaultAssumptions.transitLoss");
      expect(paths).toContain("defaultEnrollment.startDate");
    }
  });

  it("rejects reserved prototype-polluting identifiers such as __proto__", () => {
    const raw = JSON.stringify(fictionalStudy).replace(
      '"central-safety"',
      '"__proto__"'
    );
    const result = parseStudyJsonText(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.path === "destinations[0].id")).toBe(true);
    }
  });

  it("accepts omitted tube-code overrides and keeps bundled assumptions unchanged", () => {
    const result = asStudyPlanV1(parseStudy(fictionalStudy));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.study.defaultAssumptions.tubeLossOverrides).toBeUndefined();
      expect(result.study.defaultAssumptions.missedCollection).toBe(0.025);
    }
  });

  it("parses optional per-tube missed, storage, and destruction overrides", () => {
    const copy = structuredClone(fictionalStudy) as {
      defaultAssumptions: Record<string, unknown>;
    };
    copy.defaultAssumptions.tubeLossOverrides = {
      "PAX-2.5ML": { missedCollection: 0.04, destruction: 0.02 },
      "EDTA-4ML": { improperStorage: 0.03 },
    };
    const result = asStudyPlanV1(parseStudy(copy));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.study.defaultAssumptions.tubeLossOverrides).toEqual({
        "PAX-2.5ML": { missedCollection: 0.04, destruction: 0.02 },
        "EDTA-4ML": { improperStorage: 0.03 },
      });
    }
  });

  it("rejects unknown tube codes, transit overrides, and out-of-range tube rates", () => {
    const copy = structuredClone(fictionalStudy) as {
      defaultAssumptions: Record<string, unknown>;
    };
    copy.defaultAssumptions.tubeLossOverrides = {
      "MISSING-TUBE": { missedCollection: 0.03 },
      "EDTA-4ML": { transitLoss: 0.2, destruction: 1.4 },
    };
    const result = parseStudy(copy);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.errors.map((e) => e.path);
      expect(paths).toContain("defaultAssumptions.tubeLossOverrides.MISSING-TUBE");
      expect(paths).toContain("defaultAssumptions.tubeLossOverrides.EDTA-4ML.transitLoss");
      expect(paths).toContain("defaultAssumptions.tubeLossOverrides.EDTA-4ML.destruction");
    }
  });

  it("rejects oversized JSON uploads over the 512 KB cap", () => {
    const huge = " ".repeat(MAX_STUDY_UPLOAD_BYTES + 10);
    const result = parseStudyJsonText(huge);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0].message).toContain("size limit");
    }
  });
});

describe("parseStudy date range & friendly JSON errors", () => {
  it("rejects out-of-range startDate years like 0002-01-01", () => {
    const copy = structuredClone(fictionalStudy);
    copy.defaultEnrollment.startDate = "0002-01-01";
    const res = parseStudy(copy);
    expect(res.ok).toBe(false);
  });

  it("returns a friendly non-technical message on malformed JSON", () => {
    const res = parseStudyJsonText("{ bad json");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors[0].message).toContain("could not be parsed");
    }
  });
});

describe("diffStudyValues semantic diff", () => {
  it("ignores formatting-only JSON changes and reports exact changed field paths", () => {
    const a = structuredClone(fictionalStudy);
    const b = JSON.parse(JSON.stringify(a));
    expect(diffStudyValues(a, b)).toEqual([]);

    b.title = "Updated Title";
    b.visits[0].dayOffset = -7;
    const edited = diffStudyValues(a, b);
    expect(edited).toEqual(["title", "visits[0].dayOffset"]);
    expect(isPathEdited("visits[0]", edited)).toBe(true);
    expect(isPathEdited("study.visits", edited)).toBe(true);
    expect(isPathEdited("visits[1]", edited)).toBe(false);
  });
});
