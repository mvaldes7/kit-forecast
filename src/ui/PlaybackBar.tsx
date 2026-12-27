import type { WeeklyForecast } from "../engine/forecast";
import { formatShortUtcDate } from "./format";

interface PlaybackBarProps {
  weekly: WeeklyForecast[];
  currentWeekIndex: number;
  isPlaying: boolean;
  cumulativeMode: boolean;
  onPlayToggle: () => void;
  onSelectWeek: (weekIndex: number) => void;
  onToggleCumulative: (cumulative: boolean) => void;
}

export function PlaybackBar({
  weekly,
  currentWeekIndex,
  isPlaying,
  cumulativeMode,
  onPlayToggle,
  onSelectWeek,
  onToggleCumulative,
}: PlaybackBarProps) {
  const maxIdx = Math.max(0, weekly.length - 1);
  const canPlay = weekly.length > 1;
  const current = weekly[currentWeekIndex] ?? weekly[0];

  return (
    <section className="playback-bar" aria-label="Simulation timeline playback">
      <div className="playback-controls-group">
        <button
          type="button"
          className="btn btn-primary playback-play-btn"
          disabled={!canPlay}
          onClick={onPlayToggle}
          aria-label={
            !canPlay
              ? "Play timeline unavailable for a single-week study"
              : isPlaying
                ? "Pause playback"
                : "Play timeline"
          }
          title={!canPlay ? "Playback requires at least 2 weeks" : undefined}
        >
          <span className="icon-inline" aria-hidden="true">
            {isPlaying ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="7,4 20,12 7,20" />
              </svg>
            )}
          </span>
          <span>{isPlaying ? "Pause" : "Play"}</span>
        </button>

        <button
          type="button"
          className="btn btn-secondary icon-btn"
          disabled={currentWeekIndex <= 0}
          onClick={() => onSelectWeek(Math.max(0, currentWeekIndex - 1))}
          aria-label="Previous week"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>

        <button
          type="button"
          className="btn btn-secondary icon-btn"
          disabled={currentWeekIndex >= maxIdx}
          onClick={() => onSelectWeek(Math.min(maxIdx, currentWeekIndex + 1))}
          aria-label="Next week"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>

      <div className="playback-scrubber">
        <div className="playback-week-meta">
          <label htmlFor="week-scrubber" className="playback-week-label tabular-nums">
            Week {current ? current.weekNumber : 1} of {weekly.length}
          </label>
          <span className="playback-date tabular-nums">
            {current ? `Week of ${formatShortUtcDate(current.weekStartDate)} (UTC)` : ""}
          </span>
        </div>
        <input
          id="week-scrubber"
          type="range"
          min={0}
          max={maxIdx}
          step={1}
          disabled={!canPlay}
          value={currentWeekIndex}
          onChange={(e) => onSelectWeek(Number(e.target.value))}
          className="scrubber-range"
          aria-valuetext={
            current
              ? `Week ${current.weekNumber}, week of ${formatShortUtcDate(current.weekStartDate)}`
              : "Week 1"
          }
        />
      </div>

      <div className="segmented-control" role="group" aria-label="Flow window">
        <button
          type="button"
          className={`seg-btn ${!cumulativeMode ? "is-active" : ""}`}
          aria-pressed={!cumulativeMode}
          onClick={() => onToggleCumulative(false)}
        >
          This week
        </button>
        <button
          type="button"
          className={`seg-btn ${cumulativeMode ? "is-active" : ""}`}
          aria-pressed={cumulativeMode}
          onClick={() => onToggleCumulative(true)}
        >
          Cumulative
        </button>
      </div>
    </section>
  );
}
