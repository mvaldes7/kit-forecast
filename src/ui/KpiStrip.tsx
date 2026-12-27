import type { ForecastResult } from "../engine/forecast";
import type { SimulationResult } from "../engine/simulation";
import { formatInt, formatPct } from "./format";

interface KpiStripProps {
  forecast: ForecastResult;
  simulation: SimulationResult;
}

export function KpiStrip({ forecast, simulation }: KpiStripProps) {
  return (
    <section aria-labelledby="summary-heading" className="summary-section">
      <div className="summary-banner">
        <h2 id="summary-heading" className="summary-heading">
          Whole study — all {formatInt(forecast.totalWeeks)} week
          {forecast.totalWeeks === 1 ? "" : "s"}, median (P50) across{" "}
          {formatInt(simulation.iterations)} runs
        </h2>
        <span className="summary-note">
          Totals stay fixed while scrubbing the single representative run below.
        </span>
      </div>

      <div className="kpi-grid">
        <article className="kpi-card">
          <div className="kpi-label">Original tubes collected</div>
          <div className="kpi-value tabular-nums">
            {formatInt(simulation.tubesCollected.p50)}
            <span className="kpi-unit">
              {" "}
              / {formatInt(forecast.totalPrimaryTubes)} planned
            </span>
          </div>
          <div className="kpi-range tabular-nums">
            P10–P90 across {formatInt(simulation.iterations)} runs:{" "}
            <strong>
              {formatInt(simulation.tubesCollected.p10)}–{formatInt(simulation.tubesCollected.p90)}
            </strong>
          </div>
        </article>

        <article className="kpi-card">
          <div className="kpi-label">Shipments dispatched</div>
          <div className="kpi-value tabular-nums">
            {formatInt(simulation.shipmentsDispatched.p50)}
            <span className="kpi-unit"> weekly batches</span>
          </div>
          <div className="kpi-range tabular-nums">
            P10–P90 across runs:{" "}
            <strong>
              {formatInt(simulation.shipmentsDispatched.p10)}–
              {formatInt(simulation.shipmentsDispatched.p90)}
            </strong>
          </div>
        </article>

        <article className="kpi-card">
          <div className="kpi-label">Usable destination items</div>
          <div className="kpi-value tabular-nums kpi-value-usable">
            {formatInt(simulation.usableDestinationItems.p50)}
            <span className="kpi-unit">
              {" "}
              / {formatInt(forecast.totalDestinationItems)} planned
            </span>
          </div>
          <div className="kpi-range tabular-nums">
            P10–P90 across runs:{" "}
            <strong>
              {formatInt(simulation.usableDestinationItems.p10)}–
              {formatInt(simulation.usableDestinationItems.p90)}
            </strong>
          </div>
        </article>

        <article className="kpi-card">
          <div className="kpi-label">Expected destination yield</div>
          <div className="kpi-value tabular-nums">
            {formatPct(simulation.overallYieldPctP50)}
          </div>
          <div className="kpi-range tabular-nums">
            Pre-split &amp; direct:{" "}
            <strong>{formatInt(simulation.preSplitCascadeLostItems.p50)}</strong> · Post-split:{" "}
            <strong>{formatInt(simulation.postSplitLostItems.p50)}</strong>
          </div>
        </article>
      </div>
    </section>
  );
}
