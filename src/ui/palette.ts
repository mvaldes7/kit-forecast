// Colorblind-safe Okabe-Ito-inspired series palette.
// All colors meet >= 4.5:1 WCAG AA normal-text contrast on #ffffff and light surface backgrounds (#f5f7f8, #eef6fb).
export const SERIES_COLORS = [
  "#0072B2", // deep blue (5.19:1 on white)
  "#007A59", // deep clinical teal-green (5.35:1 on white)
  "#9A5B04", // deep warm amber (5.42:1 on white)
  "#8E5EA2", // muted plum (4.91:1 on white)
  "#2B7A78", // slate cyan (5.05:1 on white)
  "#B45309", // ochre (5.02:1 on white)
] as const;

export const LOSS_COLOR = "#C2410C"; // vermilion-orange for losses
export const USABLE_COLOR = "#0F766E"; // deep teal for usable samples

export function seriesColorForIndex(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length];
}
