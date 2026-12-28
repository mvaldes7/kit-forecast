import { describe, expect, it } from "vitest";
import {
  TIMELINE_DESKTOP_MIN_SLOT,
  TIMELINE_MOBILE_MIN_SLOT,
  timelineBarLayout,
} from "../timelineLayout";

describe("timelineBarLayout", () => {
  it("keeps a 39-week desktop chart in the historical 10–13 px bar range", () => {
    const layout = timelineBarLayout(39, TIMELINE_DESKTOP_MIN_SLOT);
    expect(layout.barSlot).toBe(19);
    expect(layout.barW).toBe(13);
  });

  it("uses at least a 44 px week slot on a narrow viewport so bars stay tappable", () => {
    const layout = timelineBarLayout(39, TIMELINE_MOBILE_MIN_SLOT);
    expect(layout.barSlot).toBeGreaterThanOrEqual(44);
    expect(layout.barW).toBeGreaterThanOrEqual(38);
    expect(layout.svgW).toBeGreaterThan(360);
  });

  it("does not shrink a short study below the mobile minimum slot", () => {
    const layout = timelineBarLayout(5, TIMELINE_MOBILE_MIN_SLOT);
    expect(layout.barSlot).toBe(44);
  });
});
