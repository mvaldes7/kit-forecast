import type { SimulationResult } from "../engine/simulation";
import type { StudyPlanV2 } from "../study/schemaV2";
import type { StudyPlan } from "../study/types";
import { formatInt, formatPct } from "./format";
import { seriesColorForIndex } from "./palette";

interface DestinationTableProps {
  study: StudyPlan | StudyPlanV2;
  simulation: SimulationResult;
  totalWeeks: number;
}

export function DestinationTable({ study, simulation, totalWeeks }: DestinationTableProps) {
  const destMap = new Map(study.destinations.map((d, i) => [d.id, { spec: d, index: i }]));

  return (
    <section className="card" aria-labelledby="dest-table-heading">
      <div className="card-header">
        <div>
          <h2 id="dest-table-heading" className="card-title">
            Destination lab outcomes (whole study)
          </h2>
          <p className="card-subtitle">
            Whole study — all {formatInt(totalWeeks)} week{totalWeeks === 1 ? "" : "s"}. Median
            (P50) and 10th–90th percentile range across {formatInt(simulation.iterations)} seeded
            Monte Carlo runs. Percentiles are computed independently per metric.
          </p>
        </div>
      </div>

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Destination lab</th>
              <th scope="col" className="num-col">Planned items</th>
              <th scope="col" className="num-col">Median usable (P50)</th>
              <th scope="col" className="num-col">P10–P90 range</th>
              <th scope="col" className="num-col">Yield (P50)</th>
              <th scope="col" className="num-col">Pre-split &amp; direct loss</th>
              <th scope="col" className="num-col">Post-split loss</th>
            </tr>
          </thead>
          <tbody>
            {simulation.byDestination.map((row) => {
              const info = destMap.get(row.destinationId);
              const color = seriesColorForIndex(info?.index ?? 0);
              return (
                <tr key={row.destinationId}>
                  <td>
                    <div className="dest-cell">
                      <span
                        className="legend-swatch"
                        style={{ backgroundColor: color }}
                        aria-hidden="true"
                      />
                      <div>
                        <div className="dest-name">{info?.spec.name ?? row.destinationId}</div>
                        <div className="dest-role">{info?.spec.location ?? ""}</div>
                      </div>
                    </div>
                  </td>
                  <td className="num-col tabular-nums">{formatInt(row.plannedItems)}</td>
                  <td className="num-col tabular-nums">
                    <strong>{formatInt(row.usable.p50)}</strong>
                  </td>
                  <td className="num-col tabular-nums">
                    {formatInt(row.usable.p10)}–{formatInt(row.usable.p90)}
                  </td>
                  <td className="num-col tabular-nums">{formatPct(row.yieldPctP50)}</td>
                  <td className="num-col tabular-nums">{formatInt(row.preSplitCascadeLost.p50)}</td>
                  <td className="num-col tabular-nums">{formatInt(row.postSplitLost.p50)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="failure-strip" aria-label="Median destination items lost by cause">
        <div className="failure-strip-title">
          Whole-study median destination items lost by cause (P50 across runs)
        </div>
        <div className="failure-pills tabular-nums">
          <span>Missed collection: <strong>{formatInt(simulation.failureBreakdown.missedCollection.p50)}</strong></span>
          <span>Improper storage: <strong>{formatInt(simulation.failureBreakdown.improperStorage.p50)}</strong></span>
          <span>Transit loss: <strong>{formatInt(simulation.failureBreakdown.transitLoss.p50)}</strong></span>
          <span>Destroyed: <strong>{formatInt(simulation.failureBreakdown.destruction.p50)}</strong></span>
          <span>Stability expiry: <strong>{formatInt(simulation.failureBreakdown.stabilityExpiry.p50)}</strong></span>
        </div>
      </div>
    </section>
  );
}
