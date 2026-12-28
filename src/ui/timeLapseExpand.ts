export const TIME_LAPSE_STAGE_ID = "time-lapse-stage";

export const EXPAND_VIEW_LABEL = "Expand view";
export const EXIT_EXPAND_VIEW_LABEL = "Exit expand view";

export const EXPAND_VIEW_HINT =
  "Makes the time lapse the primary element on the screen.";
export const EXIT_EXPAND_VIEW_HINT = "Press Escape to return to the default layout.";

export const EXPAND_VIEW_STATUS =
  "Time lapse expanded. Press Escape to exit expand view.";
export const COLLAPSE_VIEW_STATUS = "Time lapse restored to the default layout.";

export function timeLapseStageClassName(expanded: boolean): string {
  return expanded ? "time-lapse-stage is-expanded" : "time-lapse-stage";
}

export function appShellClassName(expanded: boolean): string {
  return expanded ? "app-shell is-time-lapse-expanded" : "app-shell";
}
