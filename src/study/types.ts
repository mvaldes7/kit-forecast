import type { StudyPlanV2 } from "./schemaV2.js";

export type StorageCondition =
  | "ambient"
  | "refrigerated"
  | "frozen_20"
  | "ultra_low_80";

export interface DestinationSpec {
  id: string;
  name: string;
  shortName: string;
  role: string;
  location: string;
}

export interface TubeTypeSpec {
  code: string;
  label: string;
  volumeMl: number;
  matrix: string;
  defaultStorage: StorageCondition;
  defaultStabilityHours: number;
}

export interface AliquotSpec {
  id: string;
  label: string;
  destinationId: string;
  volumeMl?: number;
  storageOverride?: StorageCondition;
  stabilityHoursOverride?: number;
}

export type TubeRouting =
  | {
      mode: "direct";
      destinationId: string;
    }
  | {
      mode: "split";
      aliquots: AliquotSpec[];
    };

export interface VisitCollectionSpec {
  tubeCode: string;
  tubesPerVisit: number;
  storageCondition: StorageCondition;
  stabilityHours: number;
  routing: TubeRouting;
}

export interface VisitSpec {
  id: string;
  name: string;
  dayOffset: number;
  isScreening?: boolean;
  collections: VisitCollectionSpec[];
}

export interface EnrollmentParams {
  subjectCount: number;
  siteCount: number;
  startDate: string; // YYYY-MM-DD (UTC)
  enrollmentWeeks: number;
  screeningFailureRate: number; // 0..0.9
  dropoutRate: number; // 0..0.9
}

export const DEFAULT_SITE_HOLD_HOURS = 6;
export const DEFAULT_INBOUND_TRANSIT_HOURS = 18;
export const DEFAULT_PROCESSING_HOURS = 6;
export const DEFAULT_OUTBOUND_TRANSIT_HOURS = 18;
export const MAX_DWELL_HOURS = 336;

export const TUBE_LOSS_OVERRIDE_STAGES = [
  "missedCollection",
  "improperStorage",
  "destruction",
] as const;

export type TubeLossOverrideStage = (typeof TUBE_LOSS_OVERRIDE_STAGES)[number];

/**
 * Optional per-tubeCode replacements for entity-level loss rates.
 * Omitted stages fall back to the matching global LossAssumptions rate.
 * Transit loss is not overridable; it stays shipment-level.
 */
export interface TubeLossOverride {
  missedCollection?: number; // 0..1
  improperStorage?: number; // 0..1
  destruction?: number; // 0..1
}

export interface LossAssumptions {
  seed: number;
  iterations: number;
  missedCollection: number; // 0..1
  improperStorage: number; // 0..1
  transitLoss: number; // 0..1 (per shipment)
  destruction: number; // 0..1
  /**
   * Retained for schemaVersion 1 JSON compatibility. Stability expiry is
   * modeled from dwell hours vs study stability windows, not this probability.
   */
  stabilityExpiry: number; // 0..1
  siteHoldHours: number;
  inboundTransitHours: number;
  processingHours: number;
  outboundTransitHours: number;
  /**
   * Optional per-tubeCode overrides for missed collection, improper storage,
   * and destruction. Omitted entirely when unused so existing studies keep
   * identical behavior.
   */
  tubeLossOverrides?: Record<string, TubeLossOverride>;
}

/**
 * Runtime study plan consumed by the forecast engine and Review gate.
 * schemaVersion stays 1. Authored schemaVersion 2 is validated by parseStudy()
 * (M8-2) as StudyPlanV2 in schemaV2.ts. Extraction may return v2 drafts.
 */
export interface StudyPlan {
  schemaVersion: 1;
  studyCode: string;
  title: string;
  isFictional: boolean;
  description: string;
  centralLabName: string;
  destinations: DestinationSpec[];
  tubeTypes: TubeTypeSpec[];
  visits: VisitSpec[];
  defaultEnrollment: EnrollmentParams;
  defaultAssumptions: LossAssumptions;
}

export interface StudyValidationError {
  path: string;
  message: string;
}

export type ParseStudyResult =
  | { ok: true; schemaVersion: 1; study: StudyPlan }
  | { ok: true; schemaVersion: 2; study: StudyPlanV2 }
  | { ok: false; errors: StudyValidationError[] };

export const STORAGE_LABELS: Record<StorageCondition, string> = {
  ambient: "Ambient (15–25 °C)",
  refrigerated: "Refrigerated (2–8 °C)",
  frozen_20: "Frozen (−20 °C)",
  ultra_low_80: "Ultra-low (−80 °C)",
};

export const MAX_STUDY_UPLOAD_BYTES = 512 * 1024; // 512 KB cap
export const MAX_GENERATED_PRIMARY_TUBES = 50_000;
