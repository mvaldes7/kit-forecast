import { describe, expect, it } from "vitest";
import { flagEditorTarget } from "../../study/flagHandling";

describe("review flag editor targets (M7-7)", () => {
  it("sends visit and tube flags to structured editors instead of JSON-only", () => {
    expect(flagEditorTarget("study.visits")).toBe("visits");
    expect(flagEditorTarget("visits[0].dayOffset")).toBe("visits");
    expect(flagEditorTarget("study.tubeTypes")).toBe("tubeTypes");
    expect(flagEditorTarget("citations")).toBe("json");
  });
});
