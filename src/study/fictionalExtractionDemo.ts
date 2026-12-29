import { normalizeExtractionPayload, type StudyExtractionResult } from "./extraction";
import type { EnrollmentParams } from "./types";

/**
 * Synthetic demo extraction payload representing a fictional Phase II Cardiology Lab Manual
 * ("HELIOS-204"). Used when testing the Review & Correct workflow locally without a live
 * Cloudflare Worker or Gemini API key.
 */
export function buildMockLabManualExtraction(
  enrollment: EnrollmentParams
): StudyExtractionResult {
  const payload = {
    study: {
      schemaVersion: 1,
      studyCode: "HELIOS-204",
      title: "Fictional Phase II Cardio-Metabolic Biomarker Lab Manual",
      isFictional: true,
      description:
        "Fictional study extracted from a synthetic demo lab manual to demonstrate page-cited review, flagged uncertain fields, and user approval before simulation.",
      centralLabName: "Central Accessioning Hub (Dallas)",
      destinations: [
        {
          id: "central-core",
          name: "Central Core Chemistry & Hematology Lab",
          shortName: "Central Core",
          role: "Lipid panel, hs-CRP, and safety chemistry",
          location: "Dallas, TX",
        },
        {
          id: "cardiac-biomarker",
          name: "Specialty Cardiac Proteomics Lab",
          shortName: "Cardiac Lab",
          role: "NT-proBNP and high-sensitivity troponin assays",
          location: "Boston, MA",
        },
        {
          id: "biobank",
          name: "Central Biobank Repository",
          shortName: "Biobank",
          role: "Long-term −80 °C exploratory plasma archive",
          location: "Memphis, TN",
        },
      ],
      tubeTypes: [
        {
          code: "EDTA-6ML",
          label: "K2-EDTA Lavender 6 mL",
          volumeMl: 6,
          matrix: "Plasma",
          defaultStorage: "refrigerated",
          defaultStabilityHours: 48,
        },
        {
          code: "SST-5ML",
          label: "Serum Separator Gold 5 mL",
          volumeMl: 5,
          matrix: "Serum",
          defaultStorage: "frozen_20",
          defaultStabilityHours: 168,
        },
      ],
      visits: [
        {
          id: "SCR",
          name: "Screening",
          dayOffset: -10,
          isScreening: true,
          collections: [
            {
              tubeCode: "EDTA-6ML",
              tubesPerVisit: 1,
              storageCondition: "refrigerated",
              stabilityHours: 48,
              routing: {
                mode: "direct",
                destinationId: "central-core",
              },
            },
          ],
        },
        {
          id: "W1D1",
          name: "Baseline (Week 1 Day 1)",
          dayOffset: 1,
          isScreening: false,
          collections: [
            {
              tubeCode: "EDTA-6ML",
              tubesPerVisit: 1,
              storageCondition: "refrigerated",
              stabilityHours: 48,
              routing: {
                mode: "split",
                aliquots: [
                  {
                    id: "core-edta",
                    label: "Safety hematology aliquot",
                    destinationId: "central-core",
                    volumeMl: 2.0,
                  },
                  {
                    id: "cardiac-edta",
                    label: "NT-proBNP plasma aliquot",
                    destinationId: "cardiac-biomarker",
                    volumeMl: 1.5,
                    storageOverride: "frozen_20",
                    stabilityHoursOverride: 168,
                  },
                  {
                    id: "biobank-edta",
                    label: "Exploratory archive aliquot",
                    destinationId: "biobank",
                    volumeMl: 1.5,
                    storageOverride: "ultra_low_80",
                    stabilityHoursOverride: 720,
                  },
                ],
              },
            },
            {
              tubeCode: "SST-5ML",
              tubesPerVisit: 1,
              storageCondition: "frozen_20",
              stabilityHours: 168,
              routing: {
                mode: "direct",
                destinationId: "central-core",
              },
            },
          ],
        },
        {
          id: "W12",
          name: "Week 12 Primary Endpoint",
          dayOffset: 85,
          isScreening: false,
          collections: [
            {
              tubeCode: "EDTA-6ML",
              tubesPerVisit: 1,
              storageCondition: "refrigerated",
              stabilityHours: 48,
              routing: {
                mode: "split",
                aliquots: [
                  {
                    id: "cardiac-w12",
                    label: "Week 12 troponin plasma",
                    destinationId: "cardiac-biomarker",
                    volumeMl: 2.0,
                    storageOverride: "frozen_20",
                  },
                  {
                    id: "biobank-w12",
                    label: "Week 12 retention aliquot",
                    destinationId: "biobank",
                    volumeMl: 1.5,
                    storageOverride: "ultra_low_80",
                  },
                ],
              },
            },
          ],
        },
      ],
      defaultEnrollment: { ...enrollment },
      defaultAssumptions: {
        seed: 20261227,
        iterations: 200,
        missedCollection: 0.025,
        improperStorage: 0.015,
        transitLoss: 0.012,
        destruction: 0.008,
        stabilityExpiry: 0,
        siteHoldHours: 6,
        inboundTransitHours: 18,
        processingHours: 6,
        outboundTransitHours: 18,
      },
    },
    citations: [
      {
        path: "visits[0]",
        page: 4,
        excerpt: "Section 3.1 Schedule of Assessments: Screening occurs at Day −10 with 1× 6 mL K2-EDTA tube shipped refrigerated direct to Central Core Lab.",
      },
      {
        path: "visits[1].collections[0].routing",
        page: 7,
        excerpt: "Section 4.2 Aliquot Matrix (Baseline W1D1): Split 6 mL EDTA plasma into 3 aliquots — Central Core (2.0 mL), Specialty Cardiac Lab (1.5 mL, −20 °C), Biobank (1.5 mL, −80 °C).",
      },
      {
        path: "visits[2]",
        page: 11,
        excerpt: "Section 5.1 Week 12 (Day 85): Collect 1× 6 mL K2-EDTA tube for troponin and biobank retention aliquots.",
      },
    ],
    uncertainFields: [
      {
        path: "visits[2].collections[0].routing.aliquots[0].stabilityHoursOverride",
        severity: "missing",
        reason:
          "The manual specifies −20 °C storage for Week 12 troponin plasma on p. 11 but omits an explicit stability hour limit; inherited 48 h from the parent tube.",
        suggestedAction: "Verify whether Week 12 frozen plasma should use 168 h stability instead of 48 h.",
      },
      {
        path: "visits[0].dayOffset",
        severity: "uncertain",
        reason:
          "Page 4 lists a screening window of Day −14 to Day −7; midpoint Day −10 was selected.",
        suggestedAction: "Confirm Day −10 or adjust to the site's typical screening offset.",
      },
      {
        path: "study.tubeTypes",
        severity: "uncertain",
        reason:
          "EDTA-6ML stability is listed as 48 h on p. 6 and 72 h in Appendix B; 48 h was selected.",
        suggestedAction: "Confirm the EDTA stability window or edit the tube type hours below.",
      },
    ],
    warnings: [
      "Demo mode: generated from a bundled fictional HELIOS-204 lab manual response (no external Gemini API call was made).",
    ],
  };

  return normalizeExtractionPayload(payload, "HELIOS-204_Fictional_Lab_Manual.pdf (demo)", true, 16);
}
