import { describe, expect, it } from "vitest";
import type { LossAssumptions } from "../../study/types";
import {
  isStabilityExpired,
  sampleDwellHours,
  typicalInboundDwellHours,
  typicalOutboundDwellHours,
} from "../stability";

const assumptions: LossAssumptions = {
  seed: 1,
  iterations: 10,
  missedCollection: 0,
  improperStorage: 0,
  transitLoss: 0,
  destruction: 0,
  stabilityExpiry: 0,
  siteHoldHours: 6,
  inboundTransitHours: 18,
  processingHours: 6,
  outboundTransitHours: 18,
};

describe("stability dwell helpers", () => {
  it("sums typical inbound and outbound handling hours", () => {
    expect(typicalInboundDwellHours(assumptions)).toBe(24);
    expect(typicalOutboundDwellHours(assumptions)).toBe(24);
  });

  it("keeps zero typical hours at zero and samples 0.5× to 1.5× otherwise", () => {
    expect(sampleDwellHours(0, 1, 0, "tube-1", "dwell_inbound")).toBe(0);
    const realized = sampleDwellHours(24, 1, 0, "tube-1", "dwell_inbound");
    expect(realized).toBeGreaterThanOrEqual(12);
    expect(realized).toBeLessThan(36);
    expect(sampleDwellHours(24, 1, 0, "tube-1", "dwell_inbound")).toBe(realized);
  });

  it("expires only when dwell is strictly beyond the stability window", () => {
    expect(isStabilityExpired(48, 48)).toBe(false);
    expect(isStabilityExpired(48.1, 48)).toBe(true);
  });
});
