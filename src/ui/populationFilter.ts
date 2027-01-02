import type { ForecastResult } from "../engine/forecast";
import { seriesColorForIndex } from "./palette";

export type PopulationScopeMode = "combined" | "arm" | "cohort" | "arm_cohort";

export interface PopulationScope {
  mode: PopulationScopeMode;
  armId: string;
  cohortId: string;
}

export const DEFAULT_POPULATION_SCOPE: PopulationScope = {
  mode: "combined",
  armId: "all",
  cohortId: "all",
};

export type TimelineGroupMode = "tube" | "destination" | "arm";

export interface TimelineSeriesItem {
  id: string;
  label: string;
  sublabel: string;
  color: string;
}

export interface TimelineWeekRow {
  weekIndex: number;
  weekNumber: number;
  weekStartDate: string;
  counts: Record<string, number>;
  total: number;
}

export function isMultiPopulationForecast(forecast: ForecastResult): boolean {
  return forecast.arms.length > 1 || forecast.cohorts.length > 0;
}

export function matchesPopulationScope(
  item: { armId: string; cohortId?: string },
  scope: PopulationScope
): boolean {
  if (scope.mode === "combined") return true;
  if (scope.mode === "arm") {
    return scope.armId === "all" || item.armId === scope.armId;
  }
  if (scope.mode === "cohort") {
    return scope.cohortId === "all" || item.cohortId === scope.cohortId;
  }
  const armOk = scope.armId === "all" || item.armId === scope.armId;
  const cohortOk = scope.cohortId === "all" || item.cohortId === scope.cohortId;
  return armOk && cohortOk;
}

export function scopeSummaryLabel(
  forecast: ForecastResult,
  scope: PopulationScope
): string {
  if (scope.mode === "combined") {
    return forecast.arms.length > 1
      ? `Combined (${forecast.arms.length} arms)`
      : "Combined (all participants)";
  }
  const armName =
    scope.armId === "all"
      ? "All arms"
      : forecast.arms.find((a) => a.id === scope.armId)?.name ?? scope.armId;
  const cohortName =
    scope.cohortId === "all"
      ? "All cohorts"
      : forecast.cohorts.find((c) => c.id === scope.cohortId)?.name ?? scope.cohortId;

  if (scope.mode === "arm") return `Arm: ${armName}`;
  if (scope.mode === "cohort") return `Cohort: ${cohortName}`;
  return `Arm × cohort: ${armName} · ${cohortName}`;
}

export function buildWeeklyTimelineRows(
  forecast: ForecastResult,
  series: TimelineSeriesItem[],
  groupMode: TimelineGroupMode,
  selectedSite: string,
  scope: PopulationScope
): TimelineWeekRow[] {
  const rows: TimelineWeekRow[] = forecast.weekly.map((w) => {
    const counts: Record<string, number> = {};
    for (const s of series) counts[s.id] = 0;
    return {
      weekIndex: w.weekIndex,
      weekNumber: w.weekNumber,
      weekStartDate: w.weekStartDate,
      counts,
      total: 0,
    };
  });

  if (scope.mode === "combined" && groupMode !== "arm") {
    for (const w of forecast.weekly) {
      const row = rows[w.weekIndex];
      let total = 0;
      for (const s of series) {
        const val =
          selectedSite === "all"
            ? groupMode === "tube"
              ? w.byTubeCode[s.id] ?? 0
              : w.byDestination[s.id] ?? 0
            : groupMode === "tube"
              ? w.bySiteTubeCode[selectedSite]?.[s.id] ?? 0
              : w.bySiteDestination[selectedSite]?.[s.id] ?? 0;
        row.counts[s.id] = val;
        total += val;
      }
      row.total = total;
    }
    return rows;
  }

  if (groupMode === "destination") {
    for (const item of forecast.destinationItems) {
      if (selectedSite !== "all" && item.siteId !== selectedSite) continue;
      if (!matchesPopulationScope(item, scope)) continue;
      const row = rows[item.weekIndex];
      if (!row) continue;
      row.counts[item.destinationId] = (row.counts[item.destinationId] ?? 0) + 1;
      row.total += 1;
    }
    return rows;
  }

  for (const tube of forecast.primaryTubes) {
    if (selectedSite !== "all" && tube.siteId !== selectedSite) continue;
    if (!matchesPopulationScope(tube, scope)) continue;
    const row = rows[tube.weekIndex];
    if (!row) continue;
    const key = groupMode === "arm" ? tube.armId : tube.tubeCode;
    row.counts[key] = (row.counts[key] ?? 0) + 1;
    row.total += 1;
  }

  return rows;
}

export interface ArmOverlaySeries {
  armId: string;
  label: string;
  color: string;
  weeklyCounts: number[];
  total: number;
}

export function buildArmOverlaySeries(
  forecast: ForecastResult,
  selectedSite: string,
  scope: PopulationScope
): ArmOverlaySeries[] {
  const seriesMap = new Map<string, ArmOverlaySeries>();
  const out: ArmOverlaySeries[] = forecast.arms.map((arm, idx) => {
    const entry: ArmOverlaySeries = {
      armId: arm.id,
      label: arm.name,
      color: seriesColorForIndex(idx),
      weeklyCounts: new Array(forecast.weekly.length).fill(0),
      total: 0,
    };
    seriesMap.set(arm.id, entry);
    return entry;
  });

  for (const tube of forecast.primaryTubes) {
    if (selectedSite !== "all" && tube.siteId !== selectedSite) continue;
    if (!matchesPopulationScope(tube, scope)) continue;
    const entry = seriesMap.get(tube.armId);
    if (!entry || tube.weekIndex < 0 || tube.weekIndex >= entry.weeklyCounts.length) continue;
    entry.weeklyCounts[tube.weekIndex] += 1;
    entry.total += 1;
  }

  return out;
}
