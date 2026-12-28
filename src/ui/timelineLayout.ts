export const TIMELINE_PAD_LEFT = 42;
export const TIMELINE_PAD_RIGHT = 16;
export const TIMELINE_DESKTOP_FIT_WIDTH = 760;
export const TIMELINE_MAX_SLOT = 34;
export const TIMELINE_DESKTOP_MIN_SLOT = 18;
export const TIMELINE_MOBILE_MIN_SLOT = 44;
export const TIMELINE_NARROW_MQ = "(max-width: 760px)";

export function timelineBarLayout(
  weekCount: number,
  minSlot: number
): { barSlot: number; barW: number; svgW: number } {
  const n = Math.max(1, weekCount);
  const fitted = Math.floor(TIMELINE_DESKTOP_FIT_WIDTH / n);
  const denseSlot = Math.min(
    TIMELINE_MAX_SLOT,
    Math.max(TIMELINE_DESKTOP_MIN_SLOT, fitted)
  );
  const barSlot = Math.max(minSlot, denseSlot);
  const barW = Math.max(10, barSlot - 6);
  const svgW = Math.max(
    640,
    TIMELINE_PAD_LEFT + TIMELINE_PAD_RIGHT + n * barSlot
  );
  return { barSlot, barW, svgW };
}
