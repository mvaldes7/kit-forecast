import { describe, expect, it } from "vitest";
import { normalizeExtractionPayload } from "../extraction";
import {
  UNRESOLVED_APPLICABILITY_WARNING,
  V2_EXTRACTION_RUNTIME_WARNING,
} from "../extractionPopulations";
import { buildMockLabManualExtraction } from "../fictionalExtractionDemo";
import fictionalStudy from "../fictionalStudy.json";
import { RUNTIME_V1_ONLY_MESSAGE } from "../parseStudy";

function sharedEnvelope(): Record<string, unknown> {
  return {
    schemaVersion: 2,
    studyCode: "NOVA-201",
    title: "Fictional two-arm oncology example",
    isFictional: true,
    description: "Synthetic two-arm schedule used to test extraction normalization.",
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

function twoArmPayload(
  study: Record<string, unknown>,
  extras: {
    citations?: unknown[];
    uncertainFields?: unknown[];
    warnings?: string[];
  } = {}
) {
  return {
    study,
    citations: extras.citations ?? [
      {
        path: "populations.arms[0]",
        page: 3,
        excerpt: "Subjects are randomized 2:1 to Active or Placebo.",
      },
      {
        path: "populations.allocations[0]",
        page: 3,
        excerpt: "Randomized 2:1 Active:Placebo (n=90).",
      },
      {
        path: "scheduleRules[1].collections[1].applicability",
        page: 8,
        excerpt: "PAXgene RNA is collected at Baseline for the Active arm only.",
      },
    ],
    uncertainFields: extras.uncertainFields ?? [],
    warnings: extras.warnings ?? [],
  };
}

describe("normalizeExtractionPayload population extraction (M8-3)", () => {
  it("keeps schemaVersion 1 extractions runnable with validStudy", () => {
    const result = normalizeExtractionPayload(
      {
        study: fictionalStudy,
        citations: [{ path: "visits[0]", page: 1, excerpt: "Screening visit." }],
        uncertainFields: [],
        warnings: [],
      },
      "aurora.pdf",
      false,
      12
    );
    expect(result.validStudy?.schemaVersion).toBe(1);
    expect(result.validStudy?.studyCode).toBe("AURORA-301");
    expect(result.validationErrors).toEqual([]);
    expect(result.warnings.some((w) => w.includes("schemaVersion 2"))).toBe(false);
  });

  it("keeps the HELIOS-204 demo on schemaVersion 1", () => {
    const demo = buildMockLabManualExtraction({
      subjectCount: 48,
      siteCount: 6,
      startDate: "2027-01-04",
      enrollmentWeeks: 12,
      screeningFailureRate: 0.15,
      dropoutRate: 0.12,
    });
    expect(demo.validStudy?.schemaVersion).toBe(1);
    expect(demo.validStudy?.studyCode).toBe("HELIOS-204");
  });

  it("preserves a two-arm v2 draft, blocks validStudy, and keeps applicability citations", () => {
    const study = validTwoArmStudy();
    const result = normalizeExtractionPayload(twoArmPayload(study), "nova.pdf", false, 20);
    expect(result.validStudy).toBeNull();
    expect(result.validationErrors.map((e) => e.message)).toContain(RUNTIME_V1_ONLY_MESSAGE);
    expect(result.studyDraft).toEqual(study);
    expect(result.warnings).toContain(V2_EXTRACTION_RUNTIME_WARNING);
    expect(
      result.citations.some(
        (c) =>
          c.path === "scheduleRules[1].collections[1].applicability" &&
          c.excerpt.includes("Active arm only")
      )
    ).toBe(true);
    const draft = result.studyDraft as {
      scheduleRules: Array<{ collections: Array<{ applicability?: unknown }> }>;
    };
    expect(draft.scheduleRules[1].collections[1].applicability).toEqual({
      includeArmIds: ["active"],
    });
  });

  it("records empty include lists as unresolved rather than shared", () => {
    const study = validTwoArmStudy();
    const rules = study.scheduleRules as Array<{ collections: Array<Record<string, unknown>> }>;
    rules[1].collections[1].applicability = { includeArmIds: [] };
    const result = normalizeExtractionPayload(twoArmPayload(study), "nova.pdf", false, 20);
    expect(result.validStudy).toBeNull();
    expect(result.warnings).toContain(UNRESOLVED_APPLICABILITY_WARNING);
    expect(
      result.uncertainFields.some(
        (f) =>
          f.path === "scheduleRules[1].collections[1].applicability" &&
          f.reason.includes("Empty include")
      )
    ).toBe(true);
    const draft = result.studyDraft as {
      scheduleRules: Array<{ collections: Array<{ applicability?: unknown }> }>;
    };
    expect(draft.scheduleRules[1].collections[1].applicability).toEqual({ includeArmIds: [] });
  });

  it("surfaces unknown predicates, conflicts, crossover, and missing allocation with citations", () => {
    const unknown = validTwoArmStudy();
    unknown.unresolvedRules = [
      {
        ruleId: "visit:w0:pax-active",
        reason: "unknown_predicate",
        message: "PK draw if investigator judges clinical need is not a supported applicability expression.",
        citation: {
          page: 9,
          excerpt: "Collect PK if clinically indicated after dosing.",
        },
      },
    ];
    const unknownResult = normalizeExtractionPayload(
      twoArmPayload(unknown),
      "nova.pdf",
      false,
      20
    );
    expect(
      unknownResult.uncertainFields.some(
        (f) => f.reason.includes("clinical need") && f.severity === "uncertain"
      )
    ).toBe(true);
    expect(
      unknownResult.citations.some(
        (c) =>
          c.path === "scheduleRules[1].collections[1].applicability" &&
          c.excerpt.includes("clinically indicated") &&
          c.page === 9
      )
    ).toBe(true);

    const conflict = validTwoArmStudy();
    const conflictRules = conflict.scheduleRules as Array<{
      collections: Array<Record<string, unknown>>;
    }>;
    conflictRules[1].collections[1].applicability = {
      includeArmIds: ["active"],
      excludeArmIds: ["active"],
    };
    const conflictResult = normalizeExtractionPayload(
      twoArmPayload(conflict),
      "nova.pdf",
      false,
      20
    );
    expect(
      conflictResult.uncertainFields.some((f) => f.reason.includes("Include and exclude"))
    ).toBe(true);

    const crossover = validTwoArmStudy();
    crossover.unresolvedRules = [
      {
        ruleId: "visit:w0",
        reason: "crossover_or_adaptive",
        message: "Protocol mentions optional crossover after progression.",
        citation: { page: 12, excerpt: "Subjects may cross over after progression." },
      },
    ];
    const crossoverResult = normalizeExtractionPayload(
      twoArmPayload(crossover),
      "nova.pdf",
      false,
      20
    );
    expect(
      crossoverResult.uncertainFields.some((f) => f.reason.includes("crossover"))
    ).toBe(true);
    expect(
      crossoverResult.citations.some((c) => c.excerpt.includes("cross over") && c.page === 12)
    ).toBe(true);

    const missingAlloc = validTwoArmStudy();
    (missingAlloc.populations as { allocations: unknown }).allocations = [];
    missingAlloc.unresolvedRules = [
      {
        ruleId: "populations.allocations",
        reason: "missing_allocation",
        message: "The manual names two arms but does not state the randomization ratio.",
      },
    ];
    const missingResult = normalizeExtractionPayload(
      twoArmPayload(missingAlloc),
      "nova.pdf",
      false,
      20
    );
    expect(missingResult.validStudy).toBeNull();
    expect(missingResult.validationErrors.some((e) => e.path.includes("allocations"))).toBe(
      true
    );
    expect(
      missingResult.uncertainFields.some(
        (f) =>
          f.severity === "missing" &&
          (f.reason.includes("randomization ratio") || f.reason.includes("1:1"))
      )
    ).toBe(true);
  });

  it("flags missing population and applicability citations on a scoped v2 draft", () => {
    const study = validTwoArmStudy();
    const result = normalizeExtractionPayload(
      twoArmPayload(study, { citations: [] }),
      "nova.pdf",
      false,
      20
    );
    expect(result.uncertainFields.some((f) => f.path === "citations")).toBe(true);
    expect(result.uncertainFields.some((f) => f.path === "populations")).toBe(true);
    expect(result.uncertainFields.some((f) => f.path === "scheduleRules")).toBe(true);
  });

  it("is idempotent when re-normalizing a v2 extraction result", () => {
    const first = normalizeExtractionPayload(
      twoArmPayload(validTwoArmStudy()),
      "nova.pdf",
      false,
      20
    );
    const second = normalizeExtractionPayload(first, "nova.pdf", false, 20);
    expect(second.warnings).toEqual(first.warnings);
    expect(second.uncertainFields).toEqual(first.uncertainFields);
    expect(second.citations).toEqual(first.citations);
    expect(second.validStudy).toBeNull();
  });

  it("does not duplicate long unresolved flags or citations on re-normalization", () => {
    const study = validTwoArmStudy();
    const longMessage = `Unsupported free-text condition. ${"x".repeat(340)}`;
    const longExcerpt = `Collect PK if clinically indicated. ${"y".repeat(340)}`;
    study.unresolvedRules = [
      {
        ruleId: "visit:w0:pax-active",
        reason: "unknown_predicate",
        message: longMessage,
        citation: { page: 9, excerpt: longExcerpt },
      },
    ];
    const first = normalizeExtractionPayload(twoArmPayload(study), "nova.pdf", false, 20);
    const second = normalizeExtractionPayload(first, "nova.pdf", false, 20);
    const predicateFlags = first.uncertainFields.filter((f) =>
      f.reason.includes("Unsupported free-text condition")
    );
    expect(predicateFlags).toHaveLength(1);
    expect(predicateFlags[0].reason.length).toBeLessThanOrEqual(300);
    expect(second.uncertainFields).toEqual(first.uncertainFields);
    const unresolvedCitations = first.citations.filter((c) =>
      c.excerpt.includes("clinically indicated")
    );
    expect(unresolvedCitations).toHaveLength(1);
    expect(unresolvedCitations[0].excerpt.length).toBeLessThanOrEqual(300);
    expect(second.citations).toEqual(first.citations);
  });

  it("does not treat a shared scheduleRules citation as applicability coverage", () => {
    const study = validTwoArmStudy();
    const result = normalizeExtractionPayload(
      twoArmPayload(study, {
        citations: [
          {
            path: "populations.arms[0]",
            page: 3,
            excerpt: "Subjects are randomized 2:1 to Active or Placebo.",
          },
          {
            path: "populations.allocations[0]",
            page: 3,
            excerpt: "Randomized 2:1 Active:Placebo (n=90).",
          },
          {
            path: "scheduleRules[0]",
            page: 6,
            excerpt: "All subjects attend screening.",
          },
        ],
      }),
      "nova.pdf",
      false,
      20
    );
    expect(result.uncertainFields.some((f) => f.path === "scheduleRules")).toBe(true);
  });

  it("keeps Word unresolved citations without page and still flags them", () => {
    const study = validTwoArmStudy();
    study.unresolvedRules = [
      {
        ruleId: "visit:w0:pax-active",
        reason: "unknown_predicate",
        message: "PK if clinically indicated is not a supported applicability expression.",
        citation: { excerpt: "Collect PK if clinically indicated after dosing." },
      },
    ];
    const result = normalizeExtractionPayload(
      twoArmPayload(study),
      "nova.docx",
      false,
      null,
      "docx"
    );
    expect(result.validationErrors.map((e) => e.message)).toContain(RUNTIME_V1_ONLY_MESSAGE);
    expect(
      result.uncertainFields.some((f) => f.reason.includes("clinically indicated"))
    ).toBe(true);
    expect(
      result.citations.some(
        (c) => c.excerpt.includes("clinically indicated") && c.page === null
      )
    ).toBe(true);
  });

  it("still flags parser-detected empty includes when v2 allocation parse fails", () => {
    const study = validTwoArmStudy();
    (study.populations as { allocations: unknown }).allocations = [];
    const rules = study.scheduleRules as Array<{ collections: Array<Record<string, unknown>> }>;
    rules[1].collections[1].applicability = { includeArmIds: [] };
    const result = normalizeExtractionPayload(twoArmPayload(study), "nova.pdf", false, 20);
    expect(result.validStudy).toBeNull();
    expect(result.validationErrors.some((e) => e.path.includes("allocations"))).toBe(true);
    expect(
      result.uncertainFields.some(
        (f) =>
          f.path === "scheduleRules[1].collections[1].applicability" &&
          f.reason.includes("Empty include")
      )
    ).toBe(true);
  });

  it("keeps a short model flag and the longer system flag on the same path", () => {
    const study = validTwoArmStudy();
    const rules = study.scheduleRules as Array<{ collections: Array<Record<string, unknown>> }>;
    rules[1].collections[1].applicability = { includeArmIds: [] };
    const result = normalizeExtractionPayload(
      twoArmPayload(study, {
        uncertainFields: [
          {
            path: "scheduleRules[1].collections[1].applicability",
            severity: "uncertain",
            reason: "Empty include",
            suggestedAction: "Check the list.",
          },
        ],
      }),
      "nova.pdf",
      false,
      20
    );
    const pathFlags = result.uncertainFields.filter(
      (f) => f.path === "scheduleRules[1].collections[1].applicability"
    );
    expect(pathFlags.some((f) => f.reason === "Empty include")).toBe(true);
    expect(
      pathFlags.some((f) =>
        f.reason.includes("Empty includeArmIds or includeCohortIds is unresolved")
      )
    ).toBe(true);
    expect(pathFlags.filter((f) => f.severity === "uncertain")).toHaveLength(2);
  });

  it("does not treat defined applicability ids as unknown when the arm catalog is rejected", () => {
    const study = validTwoArmStudy();
    (study.populations as { arms: unknown }).arms = [];
    const result = normalizeExtractionPayload(twoArmPayload(study), "nova.pdf", false, 20);
    expect(result.validationErrors.some((e) => e.path === "populations.arms")).toBe(true);
    expect(
      result.uncertainFields.some(
        (f) => f.reason.includes("Unknown arm id") || f.reason.includes("unknown_population_id")
      )
    ).toBe(false);
  });

  it("does not treat defined applicability ids as unknown when the cohort catalog is rejected", () => {
    const study = validTwoArmStudy();
    (study.populations as { cohorts: unknown }).cohorts = "not-an-array";
    const rules = study.scheduleRules as Array<{ collections: Array<Record<string, unknown>> }>;
    rules[1].collections[1].applicability = { includeCohortIds: ["expansion"] };
    const result = normalizeExtractionPayload(twoArmPayload(study), "nova.pdf", false, 20);
    expect(result.validationErrors.some((e) => e.path === "populations.cohorts")).toBe(true);
    expect(
      result.uncertainFields.some(
        (f) =>
          f.reason.includes("Unknown cohort id") || f.reason.includes('Unknown arm id "expansion"')
      )
    ).toBe(false);
  });
});
