import { describe, expect, it } from "vitest";
import type { LossAssumptions } from "../../study/types";
import { pruneTubeLossOverrides, resolveTubeLossRate } from "../tubeLoss";

const assumptions: LossAssumptions = {
  seed: 1,
  iterations: 10,
  missedCollection: 0.025,
  improperStorage: 0.015,
  transitLoss: 0.012,
  destruction: 0.008,
  stabilityExpiry: 0,
  siteHoldHours: 6,
  inboundTransitHours: 18,
  processingHours: 6,
  outboundTransitHours: 18,
};

describe("resolveTubeLossRate", () => {
  it("falls back to the global rate when overrides are omitted", () => {
    expect(resolveTubeLossRate(assumptions, "EDTA-4ML", "missedCollection")).toBe(0.025);
    expect(resolveTubeLossRate(assumptions, "PAX-2.5ML", "destruction")).toBe(0.008);
  });

  it("uses a tube-code override for the matching stage only", () => {
    const withOverrides: LossAssumptions = {
      ...assumptions,
      tubeLossOverrides: {
        "PAX-2.5ML": { missedCollection: 0.09 },
      },
    };
    expect(resolveTubeLossRate(withOverrides, "PAX-2.5ML", "missedCollection")).toBe(0.09);
    expect(resolveTubeLossRate(withOverrides, "PAX-2.5ML", "improperStorage")).toBe(0.015);
    expect(resolveTubeLossRate(withOverrides, "EDTA-4ML", "missedCollection")).toBe(0.025);
  });
});

describe("pruneTubeLossOverrides", () => {
  it("drops empty override maps so omitted behavior stays unchanged", () => {
    expect(pruneTubeLossOverrides(undefined)).toBeUndefined();
    expect(pruneTubeLossOverrides({})).toBeUndefined();
    expect(pruneTubeLossOverrides({ "EDTA-4ML": {} })).toBeUndefined();
    expect(
      pruneTubeLossOverrides({
        "EDTA-4ML": { destruction: 0.02 },
      })
    ).toEqual({ "EDTA-4ML": { destruction: 0.02 } });
  });
});
