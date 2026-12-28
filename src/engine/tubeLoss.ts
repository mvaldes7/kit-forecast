import type { LossAssumptions, TubeLossOverrideStage } from "../study/types";

/**
 * Resolve an entity-level loss rate for a tube code.
 * Optional per-tube overrides replace the global default for that stage only.
 * Transit loss is never resolved here; it stays shipment-level and global.
 */
export function resolveTubeLossRate(
  assumptions: LossAssumptions,
  tubeCode: string,
  stage: TubeLossOverrideStage
): number {
  const override = assumptions.tubeLossOverrides?.[tubeCode]?.[stage];
  return typeof override === "number" && Number.isFinite(override)
    ? override
    : assumptions[stage];
}

export function pruneTubeLossOverrides(
  overrides: LossAssumptions["tubeLossOverrides"]
): LossAssumptions["tubeLossOverrides"] {
  if (!overrides) return undefined;
  const next: NonNullable<LossAssumptions["tubeLossOverrides"]> = {};
  for (const [tubeCode, entry] of Object.entries(overrides)) {
    const cleaned: NonNullable<LossAssumptions["tubeLossOverrides"]>[string] = {};
    if (typeof entry.missedCollection === "number") {
      cleaned.missedCollection = entry.missedCollection;
    }
    if (typeof entry.improperStorage === "number") {
      cleaned.improperStorage = entry.improperStorage;
    }
    if (typeof entry.destruction === "number") {
      cleaned.destruction = entry.destruction;
    }
    if (Object.keys(cleaned).length > 0) {
      next[tubeCode] = cleaned;
    }
  }
  return Object.keys(next).length > 0 ? next : undefined;
}
