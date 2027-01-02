import type { ForecastResult } from "../engine/forecast";
import type { SimulationResult } from "../engine/simulation";
import { formatInt, formatPct } from "./format";
import {
  isMultiPopulationForecast,
  scopeSummaryLabel,
  type PopulationScope,
  type PopulationScopeMode,
} from "./populationFilter";

interface PopulationBreakdownProps {
  forecast: ForecastResult;
  simulation: SimulationResult;
  scope: PopulationScope;
  onChangeScope: (next: PopulationScope) => void;
}

export function PopulationBreakdown({
  forecast,
  simulation,
  scope,
  onChangeScope,
}: PopulationBreakdownProps) {
  if (!isMultiPopulationForecast(forecast)) {
    return null;
  }

  const setMode = (mode: PopulationScopeMode) => {
    if (mode === "combined") {
      onChangeScope({ mode: "combined", armId: "all", cohortId: "all" });
      return;
    }
    if (mode === "arm") {
      onChangeScope({
        mode: "arm",
        armId: scope.armId !== "all" ? scope.armId : forecast.arms[0]?.id ?? "all",
        cohortId: "all",
      });
      return;
    }
    if (mode === "cohort") {
      onChangeScope({
        mode: "cohort",
        armId: "all",
        cohortId: scope.cohortId !== "all" ? scope.cohortId : forecast.cohorts[0]?.id ?? "all",
      });
      return;
    }
    onChangeScope({
      mode: "arm_cohort",
      armId: scope.armId !== "all" ? scope.armId : forecast.arms[0]?.id ?? "all",
      cohortId: scope.cohortId !== "all" ? scope.cohortId : forecast.cohorts[0]?.id ?? "all",
    });
  };

  return (
    <section className="card" aria-labelledby="population-breakdown-heading">
      <div className="card-header timeline-header">
        <div>
          <h2 id="population-breakdown-heading" className="card-title">
            Population forecast &amp; subgroup outcomes
          </h2>
          <p className="card-subtitle">
            Active filter: <strong>{scopeSummaryLabel(forecast, scope)}</strong>. Combined P10/P50/P90
            are computed per simulation run, not summed from arm percentiles.
          </p>
        </div>

        <div className="timeline-controls">
          <div className="segmented-control" role="group" aria-label="Population scope">
            <button
              type="button"
              className={`seg-btn ${scope.mode === "combined" ? "is-active" : ""}`}
              aria-pressed={scope.mode === "combined"}
              onClick={() => setMode("combined")}
            >
              Combined
            </button>
            <button
              type="button"
              className={`seg-btn ${scope.mode === "arm" ? "is-active" : ""}`}
              aria-pressed={scope.mode === "arm"}
              onClick={() => setMode("arm")}
            >
              By arm
            </button>
            {forecast.cohorts.length > 0 ? (
              <>
                <button
                  type="button"
                  className={`seg-btn ${scope.mode === "cohort" ? "is-active" : ""}`}
                  aria-pressed={scope.mode === "cohort"}
                  onClick={() => setMode("cohort")}
                >
                  By cohort
                </button>
                <button
                  type="button"
                  className={`seg-btn ${scope.mode === "arm_cohort" ? "is-active" : ""}`}
                  aria-pressed={scope.mode === "arm_cohort"}
                  onClick={() => setMode("arm_cohort")}
                >
                  Arm × cohort
                </button>
              </>
            ) : null}
          </div>

          {scope.mode === "arm" || scope.mode === "arm_cohort" ? (
            <label className="site-filter-label">
              <span className="sr-only">Select arm</span>
              <select
                className="select-input"
                value={scope.armId}
                aria-label="Filter forecast by arm"
                onChange={(e) => onChangeScope({ ...scope, armId: e.target.value })}
              >
                <option value="all">All arms ({forecast.arms.length})</option>
                {forecast.arms.map((arm) => (
                  <option key={arm.id} value={arm.id}>
                    {arm.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {forecast.cohorts.length > 0 &&
          (scope.mode === "cohort" || scope.mode === "arm_cohort") ? (
            <label className="site-filter-label">
              <span className="sr-only">Select cohort</span>
              <select
                className="select-input"
                value={scope.cohortId}
                aria-label="Filter forecast by cohort"
                onChange={(e) => onChangeScope({ ...scope, cohortId: e.target.value })}
              >
                <option value="all">All cohorts ({forecast.cohorts.length})</option>
                {forecast.cohorts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      </div>

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Population (arm / cohort)</th>
              <th scope="col" className="num-col">
                Planned items
              </th>
              <th scope="col" className="num-col">
                Usable P50 (P10–P90)
              </th>
              <th scope="col" className="num-col">
                Pre-split lost (P50)
              </th>
              <th scope="col" className="num-col">
                Post-split lost (P50)
              </th>
              <th scope="col" className="num-col">
                Yield (P50)
              </th>
            </tr>
          </thead>
          <tbody>
            <tr className={scope.mode === "combined" ? "row-selected" : undefined}>
              <td>
                <strong>Combined total</strong>
              </td>
              <td className="num-col tabular-nums">
                <strong>{formatInt(simulation.plannedDestinationItems)}</strong>
              </td>
              <td className="num-col tabular-nums">
                <strong>{formatInt(simulation.usableDestinationItems.p50)}</strong>{" "}
                <span className="table-sub">
                  ({formatInt(simulation.usableDestinationItems.p10)}–
                  {formatInt(simulation.usableDestinationItems.p90)})
                </span>
              </td>
              <td className="num-col tabular-nums">
                {formatInt(simulation.preSplitCascadeLostItems.p50)}
              </td>
              <td className="num-col tabular-nums">
                {formatInt(simulation.postSplitLostItems.p50)}
              </td>
              <td className="num-col tabular-nums">
                <strong>{formatPct(simulation.overallYieldPctP50)}</strong>
              </td>
            </tr>
            {simulation.byArm.map((arm) => (
              <tr
                key={`arm-${arm.id}`}
                className={
                  scope.mode !== "combined" && scope.armId === arm.id ? "row-selected" : undefined
                }
              >
                <td>
                  Arm: {arm.name}{" "}
                  <span className="mono-id" translate="no">
                    ({arm.id})
                  </span>
                </td>
                <td className="num-col tabular-nums">{formatInt(arm.plannedItems)}</td>
                <td className="num-col tabular-nums">
                  {formatInt(arm.usable.p50)}{" "}
                  <span className="table-sub">
                    ({formatInt(arm.usable.p10)}–{formatInt(arm.usable.p90)})
                  </span>
                </td>
                <td className="num-col tabular-nums">{formatInt(arm.preSplitCascadeLost.p50)}</td>
                <td className="num-col tabular-nums">{formatInt(arm.postSplitLost.p50)}</td>
                <td className="num-col tabular-nums">{formatPct(arm.yieldPctP50)}</td>
              </tr>
            ))}
            {simulation.byCohort.map((cohort) => (
              <tr
                key={`cohort-${cohort.id}`}
                className={
                  scope.mode !== "combined" && scope.cohortId === cohort.id
                    ? "row-selected"
                    : undefined
                }
              >
                <td>
                  Cohort (non-additive): {cohort.name}{" "}
                  <span className="mono-id" translate="no">
                    ({cohort.id})
                  </span>
                </td>
                <td className="num-col tabular-nums">{formatInt(cohort.plannedItems)}</td>
                <td className="num-col tabular-nums">
                  {formatInt(cohort.usable.p50)}{" "}
                  <span className="table-sub">
                    ({formatInt(cohort.usable.p10)}–{formatInt(cohort.usable.p90)})
                  </span>
                </td>
                <td className="num-col tabular-nums">
                  {formatInt(cohort.preSplitCascadeLost.p50)}
                </td>
                <td className="num-col tabular-nums">{formatInt(cohort.postSplitLost.p50)}</td>
                <td className="num-col tabular-nums">{formatPct(cohort.yieldPctP50)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
