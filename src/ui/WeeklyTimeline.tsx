import { useEffect, useMemo, useState } from "react";
import type { ForecastResult } from "../engine/forecast";
import type { StudyPlanV2 } from "../study/schemaV2";
import type { StudyPlan } from "../study/types";
import { formatInt, formatShortUtcDate } from "./format";
import { seriesColorForIndex } from "./palette";
import {
  buildArmOverlaySeries,
  buildWeeklyTimelineRows,
  DEFAULT_POPULATION_SCOPE,
  isMultiPopulationForecast,
  scopeSummaryLabel,
  type PopulationScope,
  type TimelineGroupMode,
} from "./populationFilter";
import {
  TIMELINE_DESKTOP_MIN_SLOT,
  TIMELINE_MOBILE_MIN_SLOT,
  TIMELINE_NARROW_MQ,
  TIMELINE_PAD_LEFT,
  TIMELINE_PAD_RIGHT,
  timelineBarLayout,
} from "./timelineLayout";

export type { TimelineGroupMode };

interface WeeklyTimelineProps {
  study: StudyPlan | StudyPlanV2;
  forecast: ForecastResult;
  groupMode: TimelineGroupMode;
  selectedSite: string;
  populationScope?: PopulationScope;
  currentWeekIndex: number;
  onChangeGroupMode: (mode: TimelineGroupMode) => void;
  onChangeSite: (site: string) => void;
  onSelectWeek: (weekIndex: number) => void;
}

export function WeeklyTimeline({
  study,
  forecast,
  groupMode,
  selectedSite,
  populationScope = DEFAULT_POPULATION_SCOPE,
  currentWeekIndex,
  onChangeGroupMode,
  onChangeSite,
  onSelectWeek,
}: WeeklyTimelineProps) {
  const [viewAsTable, setViewAsTable] = useState(false);
  const [armChartMode, setArmChartMode] = useState<"stacked" | "overlay">("stacked");
  const [narrowViewport, setNarrowViewport] = useState(false);
  const multiArm = forecast.arms.length > 1;
  const multiPop = isMultiPopulationForecast(forecast);

  useEffect(() => {
    const mq = window.matchMedia(TIMELINE_NARROW_MQ);
    const update = () => setNarrowViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const series = useMemo(() => {
    if (groupMode === "arm") {
      return forecast.arms.map((arm, idx) => ({
        id: arm.id,
        label: arm.name,
        sublabel: arm.id,
        color: seriesColorForIndex(idx),
      }));
    }
    if (groupMode === "tube") {
      return study.tubeTypes.map((tt, idx) => ({
        id: tt.code,
        label: tt.code,
        sublabel: tt.label,
        color: seriesColorForIndex(idx),
      }));
    }
    return study.destinations.map((d, idx) => ({
      id: d.id,
      label: d.shortName,
      sublabel: d.name,
      color: seriesColorForIndex(idx),
    }));
  }, [groupMode, forecast.arms, study.tubeTypes, study.destinations]);

  const rows = useMemo(
    () => buildWeeklyTimelineRows(forecast, series, groupMode, selectedSite, populationScope),
    [forecast, series, groupMode, selectedSite, populationScope]
  );

  const overlaySeries = useMemo(
    () =>
      groupMode === "arm" && armChartMode === "overlay"
        ? buildArmOverlaySeries(forecast, selectedSite, populationScope)
        : [],
    [groupMode, armChartMode, forecast, selectedSite, populationScope]
  );

  const maxWeekTotal = useMemo(() => {
    let m = 1;
    if (groupMode === "arm" && armChartMode === "overlay") {
      for (const s of overlaySeries) {
        for (const v of s.weeklyCounts) {
          if (v > m) m = v;
        }
      }
      return m;
    }
    for (const r of rows) {
      if (r.total > m) m = r.total;
    }
    return m;
  }, [rows, groupMode, armChartMode, overlaySeries]);

  const unitLabel =
    groupMode === "destination"
      ? "Unit: planned destination items (split aliquots + direct whole tubes, before simulated losses)"
      : "Unit: planned original primary tubes (before simulated losses)";

  const scopeLabel = multiPop ? ` Scope: ${scopeSummaryLabel(forecast, populationScope)}.` : "";

  const chartH = 220;
  const padTop = 18;
  const padBottom = 38;
  const padLeft = TIMELINE_PAD_LEFT;
  const padRight = TIMELINE_PAD_RIGHT;
  const plotH = chartH - padTop - padBottom;
  const { barSlot, barW, svgW } = timelineBarLayout(
    rows.length,
    narrowViewport ? TIMELINE_MOBILE_MIN_SLOT : TIMELINE_DESKTOP_MIN_SLOT
  );
  const yTicks = [0, Math.round(maxWeekTotal / 2), maxWeekTotal];

  return (
    <section className="card" aria-labelledby="timeline-heading">
      <div className="card-header timeline-header">
        <div>
          <h2 id="timeline-heading" className="card-title">
            Weekly planned collections timeline
          </h2>
          <p className="card-subtitle">
            {unitLabel}.{scopeLabel} Click any week bar to jump playback.
          </p>
        </div>

        <div className="timeline-controls">
          <div className="segmented-control" role="group" aria-label="Group timeline by">
            <button
              type="button"
              className={`seg-btn ${groupMode === "tube" ? "is-active" : ""}`}
              aria-pressed={groupMode === "tube"}
              onClick={() => onChangeGroupMode("tube")}
            >
              By tube code
            </button>
            <button
              type="button"
              className={`seg-btn ${groupMode === "destination" ? "is-active" : ""}`}
              aria-pressed={groupMode === "destination"}
              onClick={() => onChangeGroupMode("destination")}
            >
              By destination
            </button>
            {multiArm ? (
              <button
                type="button"
                className={`seg-btn ${groupMode === "arm" ? "is-active" : ""}`}
                aria-pressed={groupMode === "arm"}
                onClick={() => onChangeGroupMode("arm")}
              >
                By arm
              </button>
            ) : null}
          </div>

          {groupMode === "arm" && !viewAsTable ? (
            <div className="segmented-control" role="group" aria-label="Arm chart style">
              <button
                type="button"
                className={`seg-btn ${armChartMode === "stacked" ? "is-active" : ""}`}
                aria-pressed={armChartMode === "stacked"}
                onClick={() => setArmChartMode("stacked")}
              >
                Stacked
              </button>
              <button
                type="button"
                className={`seg-btn ${armChartMode === "overlay" ? "is-active" : ""}`}
                aria-pressed={armChartMode === "overlay"}
                onClick={() => setArmChartMode("overlay")}
              >
                Arm overlays
              </button>
            </div>
          ) : null}

          <label className="site-filter-label">
            <span className="sr-only">Filter by site</span>
            <select
              className="select-input"
              value={selectedSite}
              onChange={(e) => onChangeSite(e.target.value)}
              aria-label="Filter timeline by site"
            >
              <option value="all">All sites ({forecast.sites.length})</option>
              {forecast.sites.map((site) => (
                <option key={site} value={site}>
                  {site}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-pressed={viewAsTable}
            onClick={() => setViewAsTable((prev) => !prev)}
          >
            {viewAsTable ? "Chart view" : "Table view"}
          </button>
        </div>
      </div>

      <ul className="legend-row" aria-label="Series legend">
        {series.map((s) => (
          <li key={s.id} className="legend-item">
            <span
              className="legend-swatch"
              style={{ backgroundColor: s.color }}
              aria-hidden="true"
            />
            <span className="legend-label" translate={groupMode === "tube" ? "no" : undefined}>
              {s.label}
            </span>
          </li>
        ))}
      </ul>

      {!viewAsTable ? (
        <>
          <p className="mobile-scroll-hint">
            Scroll sideways for the full chart. Each week is a 44 px tap target here; the week
            slider below is another way to move, or switch to Table view.
          </p>
          <div className="diagram-scroll">
            <svg
              className="timeline-svg"
              viewBox={`0 0 ${svgW} ${chartH}`}
              width={svgW}
              height={chartH}
              style={{ minWidth: svgW }}
              role="img"
              aria-label={`Weekly planned collections chart grouped by ${groupMode === "tube" ? "tube code" : "destination lab"}`}
            >
              {yTicks.map((tick) => {
                const y = padTop + plotH - (tick / maxWeekTotal) * plotH;
                return (
                  <g key={tick}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={svgW - padRight}
                      y2={y}
                      stroke="var(--grid-chart)"
                      strokeWidth="1"
                    />
                    <text x={padLeft - 8} y={y + 4} textAnchor="end" className="axis-label">
                      {formatInt(tick)}
                    </text>
                  </g>
                );
              })}

              {rows.map((row, rIdx) => {
                const slotX = padLeft + rIdx * barSlot;
                const x = slotX + Math.max(2, Math.floor((barSlot - barW) / 2));
                const isCurrent = row.weekIndex === currentWeekIndex;
                let accH = 0;

                return (
                  <g
                    key={row.weekIndex}
                    role="button"
                    tabIndex={0}
                    aria-label={`Week ${row.weekNumber} (${formatShortUtcDate(row.weekStartDate)}): ${formatInt(row.total)} ${groupMode === "tube" ? "planned primary tubes" : "planned destination items"}`}
                    className="timeline-bar-group"
                    onClick={() => onSelectWeek(row.weekIndex)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectWeek(row.weekIndex);
                      }
                    }}
                  >
                    <rect
                      className="timeline-hit"
                      x={slotX}
                      y={padTop - 4}
                      width={barSlot}
                      height={plotH + 12}
                      rx="4"
                      fill={isCurrent ? "var(--accent)" : "transparent"}
                      fillOpacity={isCurrent ? 0.1 : 0}
                    />
                    {isCurrent ? (
                      <rect
                        x={x - 2}
                        y={padTop - 4}
                        width={barW + 4}
                        height={plotH + 8}
                        rx="4"
                        fill="none"
                        stroke="var(--accent)"
                        strokeWidth="1.5"
                      />
                    ) : null}

                    {!(groupMode === "arm" && armChartMode === "overlay")
                      ? series.map((s) => {
                          const val = row.counts[s.id] ?? 0;
                          if (val <= 0) return null;
                          const segH = (val / maxWeekTotal) * plotH;
                          const y = padTop + plotH - accH - segH;
                          accH += segH;
                          return (
                            <rect
                              key={s.id}
                              x={x}
                              y={y}
                              width={barW}
                              height={Math.max(1, segH)}
                              fill={s.color}
                              rx="1.5"
                            >
                              <title>
                                {
                                  `Week ${row.weekNumber} (${formatShortUtcDate(row.weekStartDate)}) · ${s.label}: ${formatInt(val)} planned`
                                }
                              </title>
                            </rect>
                          );
                        })
                      : null}

                    {groupMode === "arm" && armChartMode === "stacked" && row.total > 0 ? (
                      <text
                        x={x + barW / 2}
                        y={Math.max(11, padTop + plotH - accH - 4)}
                        textAnchor="middle"
                        className="axis-label"
                      >
                        {formatInt(row.total)}
                      </text>
                    ) : null}

                    {isCurrent ||
                    ((rIdx === 0 ||
                      rIdx === rows.length - 1 ||
                      rIdx % Math.max(1, Math.ceil(rows.length / 9)) === 0) &&
                      Math.abs(rIdx - currentWeekIndex) >= 2) ? (
                      <text
                        x={x + barW / 2}
                        y={chartH - 14}
                        textAnchor="middle"
                        className={`axis-label ${isCurrent ? "axis-label-active" : ""}`}
                      >
                        W{row.weekNumber}
                      </text>
                    ) : null}
                  </g>
                );
              })}

              {groupMode === "arm" && armChartMode === "overlay"
                ? overlaySeries.map((arm) => {
                    const points = arm.weeklyCounts
                      .map((val, rIdx) => {
                        const slotX = padLeft + rIdx * barSlot;
                        const cx = slotX + barSlot / 2;
                        const cy = padTop + plotH - (val / maxWeekTotal) * plotH;
                        return `${cx},${cy}`;
                      })
                      .join(" ");
                    return (
                      <g key={`overlay-${arm.armId}`} style={{ pointerEvents: "none" }}>
                        <polyline
                          fill="none"
                          stroke={arm.color}
                          strokeWidth="2.5"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          points={points}
                        />
                        {arm.weeklyCounts.map((val, rIdx) => {
                          const slotX = padLeft + rIdx * barSlot;
                          const cx = slotX + barSlot / 2;
                          const cy = padTop + plotH - (val / maxWeekTotal) * plotH;
                          return (
                            <circle key={rIdx} cx={cx} cy={cy} r="3.5" fill={arm.color}>
                              <title>
                                {`Week ${rIdx + 1} · ${arm.label}: ${formatInt(val)} planned`}
                              </title>
                            </circle>
                          );
                        })}
                      </g>
                    );
                  })
                : null}
            </svg>
          </div>
        </>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Week</th>
                <th scope="col">Start (UTC)</th>
                {series.map((s) => (
                  <th key={s.id} scope="col" className="num-col">
                    {s.label}
                  </th>
                ))}
                <th scope="col" className="num-col">
                  Total planned
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.weekIndex}
                  className={row.weekIndex === currentWeekIndex ? "row-selected" : undefined}
                >
                  <td>
                    <button
                      type="button"
                      className="table-link-btn tabular-nums"
                      onClick={() => onSelectWeek(row.weekIndex)}
                    >
                      W{row.weekNumber}
                    </button>
                  </td>
                  <td className="tabular-nums">{formatShortUtcDate(row.weekStartDate)}</td>
                  {series.map((s) => (
                    <td key={s.id} className="num-col tabular-nums">
                      {formatInt(row.counts[s.id] ?? 0)}
                    </td>
                  ))}
                  <td className="num-col tabular-nums">
                    <strong>{formatInt(row.total)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
