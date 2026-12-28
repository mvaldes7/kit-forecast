import type { LossAssumptions } from "../study/types";
import { hashDraw } from "./prng";

/** Each run samples dwell between 0.5× and 1.5× the typical hours. */
export const DWELL_FACTOR_MIN = 0.5;
export const DWELL_FACTOR_MAX = 1.5;

export function typicalInboundDwellHours(assumptions: LossAssumptions): number {
  return assumptions.siteHoldHours + assumptions.inboundTransitHours;
}

export function typicalOutboundDwellHours(assumptions: LossAssumptions): number {
  return assumptions.processingHours + assumptions.outboundTransitHours;
}

/**
 * Deterministic realized dwell for one entity and stage.
 * Typical hours of 0 stay 0 so a zero-dwell assumption delivers every in-window sample.
 */
export function sampleDwellHours(
  typicalHours: number,
  seed: number,
  iteration: number,
  entityId: string,
  event: string
): number {
  if (typicalHours <= 0) return 0;
  const u = hashDraw(seed, iteration, entityId, event);
  const factor = DWELL_FACTOR_MIN + u * (DWELL_FACTOR_MAX - DWELL_FACTOR_MIN);
  return typicalHours * factor;
}

export function isStabilityExpired(dwellHours: number, stabilityHours: number): boolean {
  return dwellHours > stabilityHours;
}
