import { useState } from "react";
import type { SimulationResult } from "../engine/simulation";
import type { StudyPlanV2 } from "../study/schemaV2";
import type { StudyPlan } from "../study/types";
import { formatInt, formatPct } from "./format";
import { seriesColorForIndex } from "./palette";

interface TubeCodeYieldProps {
  study: StudyPlan | StudyPlanV2;
  simulation: SimulationResult;
  totalWeeks: number;
}

export function TubeCodeYield({ study, simulation, totalWeeks }: TubeCodeYieldProps) {
  const [viewAsTable, setViewAsTable] = useState(false);
  const tubeMap = new Map(study.tubeTypes.map((tt, i) => [tt.code, { spec: tt, index: i }]));

  return (
    <section className="card" aria-labelledby="tube-yield-heading">
      <div className="card-header">
        <div>
          <h2 id="tube-yield-heading" className="card-title">
            Median usable yield by tube code
          </h2>
          <p className="card-subtitle">
            Whole study — all {formatInt(totalWeeks)} week{totalWeeks === 1 ? "" : "s"}. Median
            (P50) usable destination items for each tube code across{" "}
            {formatInt(simulation.iterations)} seeded Monte Carlo runs. Split aliquots keep the
            parent tube code. Loss rates remain fictional assumptions.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          aria-pressed={viewAsTable}
          onClick={() => setViewAsTable((prev) => !prev)}
        >
          {viewAsTable ? "Chart view" : "Table view"}
        </button>
      </div>

      {!viewAsTable ? (
        <ul className="yield-chart" aria-label="Median usable yield by tube code chart">
          {simulation.byTubeCode.map((row) => {
            const info = tubeMap.get(row.tubeCode);
            const color = seriesColorForIndex(info?.index ?? 0);
            const widthPct = Math.max(0, Math.min(100, row.yieldPctP50));
            return (
              <li key={row.tubeCode} className="yield-bar-row">
                <div className="yield-bar-label">
                  <span
                    className="legend-swatch"
                    style={{ backgroundColor: color }}
                    aria-hidden="true"
                  />
                  <span className="yield-bar-code" translate="no">
                    {row.tubeCode}
                  </span>
                  <span className="yield-bar-name">{info?.spec.label ?? row.tubeCode}</span>
                </div>
                <div className="yield-bar-track" aria-hidden="true">
                  <div
                    className="yield-bar-fill"
                    style={{ width: `${widthPct}%`, backgroundColor: color }}
                  />
                </div>
                <div className="yield-bar-value tabular-nums">
                  <strong>{formatPct(row.yieldPctP50)}</strong>
                  <span className="yield-bar-count">
                    {formatInt(row.usable.p50)} / {formatInt(row.plannedItems)}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <caption className="sr-only">
              Median usable yield by tube code, with planned items and P10 to P90 range
            </caption>
            <thead>
              <tr>
                <th scope="col">Tube code</th>
                <th scope="col" className="num-col">
                  Planned items
                </th>
                <th scope="col" className="num-col">
                  Median usable (P50)
                </th>
                <th scope="col" className="num-col">
                  P10–P90 range
                </th>
                <th scope="col" className="num-col">
                  Yield (P50)
                </th>
              </tr>
            </thead>
            <tbody>
              {simulation.byTubeCode.map((row) => {
                const info = tubeMap.get(row.tubeCode);
                const color = seriesColorForIndex(info?.index ?? 0);
                return (
                  <tr key={row.tubeCode}>
                    <td>
                      <div className="dest-cell">
                        <span
                          className="legend-swatch"
                          style={{ backgroundColor: color }}
                          aria-hidden="true"
                        />
                        <div>
                          <div className="dest-name" translate="no">
                            {row.tubeCode}
                          </div>
                          <div className="dest-role">{info?.spec.label ?? ""}</div>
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
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
