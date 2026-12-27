// Colorblind-safe Okabe-Ito-inspired series palette (WCAG-checked on light surfaces)
export const SERIES_COLORS = [
  "#0072B2", // deep blue
  "#009E73", // clinical teal-green
  "#D97706", // warm amber
  "#8E5EA2", // muted plum
  "#2B7A78", // slate cyan
  "#B45309", // ochre
] as const;

export const LOSS_COLOR = "#C2410C"; // vermilion-orange for losses
export const USABLE_COLOR = "#0F766E"; // deep teal for usable samples

export function seriesColorForIndex(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length];
}
