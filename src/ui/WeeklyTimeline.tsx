import { useEffect, useMemo, useState } from "react";
import type { ForecastResult } from "../engine/forecast";
import type { StudyPlan } from "../study/types";
import { formatInt, formatShortUtcDate } from "./format";
import { seriesColorForIndex } from "./palette";
import {
  TIMELINE_DESKTOP_MIN_SLOT,
  TIMELINE_MOBILE_MIN_SLOT,
  TIMELINE_NARROW_MQ,
  TIMELINE_PAD_LEFT,
  TIMELINE_PAD_RIGHT,
  timelineBarLayout,
} from "./timelineLayout";

export type TimelineGroupMode = "tube" | "destination";

interface WeeklyTimelineProps {
  study: StudyPlan;
  forecast: ForecastResult;
  groupMode: TimelineGroupMode;
  selectedSite: string;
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
  currentWeekIndex,
  onChangeGroupMode,
  onChangeSite,
  onSelectWeek,
}: WeeklyTimelineProps) {
  const [viewAsTable, setViewAsTable] = useState(false);
  const [narrowViewport, setNarrowViewport] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia(TIMELINE_NARROW_MQ);
    const update = () => setNarrowViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const series = useMemo(() => {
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
  }, [groupMode, study.tubeTypes, study.destinations]);

  const rows = useMemo(() => {
    return forecast.weekly.map((w) => {
      const counts: Record<string, number> = {};
      let total = 0;
      for (const s of series) {
        let val = 0;
        if (selectedSite === "all") {
          val = groupMode === "tube" ? w.byTubeCode[s.id] ?? 0 : w.byDestination[s.id] ?? 0;
        } else {
          val =
            groupMode === "tube"
              ? w.bySiteTubeCode[selectedSite]?.[s.id] ?? 0
              : w.bySiteDestination[selectedSite]?.[s.id] ?? 0;
        }
        counts[s.id] = val;
        total += val;
      }
      return {
        weekIndex: w.weekIndex,
        weekNumber: w.weekNumber,
        weekStartDate: w.weekStartDate,
        counts,
        total,
      };
    });
  }, [forecast.weekly, series, selectedSite, groupMode]);

  const maxWeekTotal = useMemo(() => {
    let m = 1;
    for (const r of rows) {
      if (r.total > m) m = r.total;
    }
    return m;
  }, [rows]);

  const unitLabel =
    groupMode === "tube"
      ? "Unit: planned original primary tubes (before simulated losses)"
      : "Unit: planned destination items (split aliquots + direct whole tubes, before simulated losses)";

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
            {unitLabel}. Whole-study forecast; click any week bar to jump playback.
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
          </div>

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
                      stroke="#E2E8F0"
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
                      fill={isCurrent ? "#0072B2" : "transparent"}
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
                        stroke="#0072B2"
                        strokeWidth="1.5"
                      />
                    ) : null}

                    {series.map((s) => {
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
                    })}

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
