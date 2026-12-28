import { describe, expect, it } from "vitest";
import {
  COLLAPSE_VIEW_STATUS,
  EXIT_EXPAND_VIEW_HINT,
  EXIT_EXPAND_VIEW_LABEL,
  EXPAND_VIEW_HINT,
  EXPAND_VIEW_LABEL,
  EXPAND_VIEW_STATUS,
  TIME_LAPSE_STAGE_ID,
  appShellClassName,
  timeLapseStageClassName,
} from "../timeLapseExpand";

describe("time lapse expand view copy (M7-5)", () => {
  it("uses sentence-case button labels", () => {
    expect(EXPAND_VIEW_LABEL).toBe("Expand view");
    expect(EXIT_EXPAND_VIEW_LABEL).toBe("Exit expand view");
  });

  it("explains that expand makes the time lapse primary and how to leave", () => {
    expect(EXPAND_VIEW_HINT.toLowerCase()).toContain("primary");
    expect(EXIT_EXPAND_VIEW_HINT).toContain("Escape");
    expect(EXPAND_VIEW_STATUS).toContain("Escape");
    expect(COLLAPSE_VIEW_STATUS.toLowerCase()).toContain("default layout");
  });

  it("toggles layout class names without introducing extra tokens", () => {
    expect(TIME_LAPSE_STAGE_ID).toBe("time-lapse-stage");
    expect(appShellClassName(false)).toBe("app-shell");
    expect(appShellClassName(true)).toBe("app-shell is-time-lapse-expanded");
    expect(timeLapseStageClassName(false)).toBe("time-lapse-stage");
    expect(timeLapseStageClassName(true)).toBe("time-lapse-stage is-expanded");
  });
});
