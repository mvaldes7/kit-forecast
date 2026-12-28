import { useEffect, useState } from "react";
import type { ForecastResult } from "../engine/forecast";
import { pruneTubeLossOverrides } from "../engine/tubeLoss";
import type {
  EnrollmentParams,
  LossAssumptions,
  TubeLossOverrideStage,
  TubeTypeSpec,
} from "../study/types";
import { formatInt } from "./format";

interface ControlsDrawerProps {
  enrollment: EnrollmentParams;
  assumptions: LossAssumptions;
  tubeTypes: TubeTypeSpec[];
  forecast: ForecastResult | null;
  open: boolean;
  onChangeEnrollment: (patch: Partial<EnrollmentParams>) => void;
  onChangeAssumptions: (patch: Partial<LossAssumptions>) => void;
}

interface BufferedNumberInputProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  integer?: boolean;
  className?: string;
  onCommit: (val: number) => void;
}

/**
 * Allows clearing and typing freely without inserting replacement values mid-edit.
 * Out-of-range values show an inline message instead of silently clamping while typing;
 * on blur, invalid/empty drafts restore the last valid value or clamp with range guidance.
 */
function BufferedNumberInput({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  integer = true,
  className = "number-input",
  onCommit,
}: BufferedNumberInputProps) {
  const [text, setText] = useState<string>(String(value));
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!focused) {
      setText(String(value));
      setError(null);
    }
  }, [value, focused]);

  const handleChange = (raw: string) => {
    setText(raw);
    const trimmed = raw.trim();
    if (trimmed === "") {
      setError(`Enter a value between ${min} and ${max}.`);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setError(`Enter a valid number between ${min} and ${max}.`);
      return;
    }
    if (parsed < min || parsed > max) {
      setError(`Must be between ${min} and ${max}.`);
      return;
    }
    setError(null);
    onCommit(integer ? Math.round(parsed) : parsed);
  };

  const handleBlur = () => {
    setFocused(false);
    const trimmed = text.trim();
    const parsed = Number(trimmed);
    if (trimmed === "" || !Number.isFinite(parsed)) {
      setText(String(value));
      setError(null);
      return;
    }
    if (parsed < min || parsed > max) {
      const clamped = Math.max(min, Math.min(max, integer ? Math.round(parsed) : parsed));
      onCommit(clamped);
      setText(String(clamped));
      setError(null);
      return;
    }
    const finalVal = integer ? Math.round(parsed) : parsed;
    onCommit(finalVal);
    setText(String(finalVal));
    setError(null);
  };

  return (
    <div className="field-group">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode={integer ? "numeric" : "decimal"}
        min={min}
        max={max}
        step={step}
        value={text}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        onFocus={() => setFocused(true)}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={handleBlur}
        className={className}
      />
      {error ? (
        <p id={`${id}-err`} className="field-error" role="status" aria-live="polite">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface PercentInputProps {
  id: string;
  label: string;
  hint: string;
  value: number; // 0..1
  maxPct?: number;
  sliderMaxPct?: number;
  onChange: (val: number) => void;
}

function PercentInput({
  id,
  label,
  hint,
  value,
  maxPct = 100,
  sliderMaxPct,
  onChange,
}: PercentInputProps) {
  const pct = Math.round(value * 1000) / 10;
  const [text, setText] = useState<string>(String(pct));
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!focused) {
      setText(String(pct));
      setError(null);
    }
  }, [pct, focused]);

  const effectiveSliderMax = sliderMaxPct ?? Math.min(maxPct, 50);

  const handleNumberChange = (raw: string) => {
    setText(raw);
    const trimmed = raw.trim();
    if (trimmed === "") {
      setError(`Enter 0–${maxPct}%.`);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > maxPct) {
      setError(`Must be between 0% and ${maxPct}%.`);
      return;
    }
    setError(null);
    onChange(parsed / 100);
  };

  const handleNumberBlur = () => {
    setFocused(false);
    const trimmed = text.trim();
    const parsed = Number(trimmed);
    if (trimmed === "" || !Number.isFinite(parsed)) {
      setText(String(pct));
      setError(null);
      return;
    }
    const clamped = Math.max(0, Math.min(maxPct, Math.round(parsed * 10) / 10));
    onChange(clamped / 100);
    setText(String(clamped));
    setError(null);
  };

  return (
    <div className="field-group">
      <div className="field-label-row">
        <label htmlFor={id} className="field-label">
          {label}
        </label>
        <span className="field-value tabular-nums">{pct.toFixed(1)}%</span>
      </div>
      <div className="slider-number-row">
        <input
          id={`${id}-range`}
          type="range"
          min={0}
          max={effectiveSliderMax}
          step={0.5}
          value={Math.min(pct, effectiveSliderMax)}
          onChange={(e) => onChange(Number(e.target.value) / 100)}
          aria-label={`${label} slider`}
          className="field-range"
        />
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={0}
          max={maxPct}
          step={0.5}
          value={text}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          onFocus={() => setFocused(true)}
          onChange={(e) => handleNumberChange(e.target.value)}
          onBlur={handleNumberBlur}
          className="number-input number-input-sm"
        />
      </div>
      {error ? (
        <p id={`${id}-err`} className="field-error" role="status" aria-live="polite">
          {error}
        </p>
      ) : null}
      <p className="field-hint">{hint}</p>
    </div>
  );
}

interface OverridePercentCellProps {
  id: string;
  label: string;
  visibleLabel: string;
  globalRate: number;
  overrideRate: number | undefined;
  onCommit: (next: number | undefined) => void;
}

function OverridePercentCell({
  id,
  label,
  visibleLabel,
  globalRate,
  overrideRate,
  onCommit,
}: OverridePercentCellProps) {
  const globalPct = Math.round(globalRate * 1000) / 10;
  const overridePct =
    typeof overrideRate === "number" ? Math.round(overrideRate * 1000) / 10 : null;
  const [text, setText] = useState<string>(overridePct === null ? "" : String(overridePct));
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!focused) {
      setText(overridePct === null ? "" : String(overridePct));
      setError(null);
    }
  }, [overridePct, focused]);

  const commitRaw = (raw: string, clampInvalid: boolean) => {
    const trimmed = raw.trim();
    if (trimmed === "") {
      setError(null);
      onCommit(undefined);
      setText("");
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      if (clampInvalid && Number.isFinite(parsed)) {
        const clamped = Math.max(0, Math.min(100, Math.round(parsed * 10) / 10));
        onCommit(clamped / 100);
        setText(String(clamped));
        setError(null);
        return;
      }
      setError("Must be between 0% and 100%, or blank to use the global rate.");
      if (clampInvalid) {
        setText(overridePct === null ? "" : String(overridePct));
        setError(null);
      }
      return;
    }
    const rounded = Math.round(parsed * 10) / 10;
    setError(null);
    onCommit(rounded / 100);
    if (clampInvalid) setText(String(rounded));
  };

  return (
    <div className="override-cell">
      <label htmlFor={id} className="override-cell-label">
        {visibleLabel}
        <span className="sr-only"> ({label})</span>
      </label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={0}
        max={100}
        step={0.5}
        value={text}
        placeholder={`${globalPct.toFixed(1)}`}
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : `${id}-hint`}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          setText(e.target.value);
          commitRaw(e.target.value, false);
        }}
        onBlur={() => {
          setFocused(false);
          commitRaw(text, true);
        }}
        className="number-input override-input"
      />
      <p id={`${id}-hint`} className="override-fallback tabular-nums">
        {overridePct === null ? `Global ${globalPct.toFixed(1)}%` : "Override"}
      </p>
      {error ? (
        <p id={`${id}-err`} className="field-error" role="status" aria-live="polite">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const OVERRIDE_STAGE_LABELS: Record<TubeLossOverrideStage, string> = {
  missedCollection: "Missed collection",
  improperStorage: "Improper storage",
  destruction: "Destruction",
};

export function ControlsDrawer({
  enrollment,
  assumptions,
  tubeTypes,
  forecast,
  open,
  onChangeEnrollment,
  onChangeAssumptions,
}: ControlsDrawerProps) {
  const overrides = assumptions.tubeLossOverrides ?? {};
  const hasOverrides = Object.keys(overrides).length > 0;

  const updateOverride = (
    tubeCode: string,
    stage: TubeLossOverrideStage,
    next: number | undefined
  ) => {
    const current = { ...(assumptions.tubeLossOverrides ?? {}) };
    const entry = { ...(current[tubeCode] ?? {}) };
    if (typeof next === "number") {
      entry[stage] = next;
    } else {
      delete entry[stage];
    }
    if (Object.keys(entry).length === 0) {
      delete current[tubeCode];
    } else {
      current[tubeCode] = entry;
    }
    onChangeAssumptions({ tubeLossOverrides: pruneTubeLossOverrides(current) });
  };

  return (
    <aside
      id="controls-panel"
      className={`controls-panel ${open ? "is-open" : ""}`}
      aria-label="Enrollment and simulation parameters"
    >
      <section className="card">
        <h2 className="card-title">Enrollment plan</h2>
        <p className="card-subtitle">
          Adjust subjects, sites, schedule, and attrition to update the weekly forecast.
        </p>

        <div className="fields-stack">
          <div className="field-row-2">
            <BufferedNumberInput
              id="inp-subjects"
              label="Enrolled subjects"
              value={enrollment.subjectCount}
              min={1}
              max={500}
              onCommit={(n) => onChangeEnrollment({ subjectCount: n })}
            />

            <BufferedNumberInput
              id="inp-sites"
              label="Clinical sites"
              value={enrollment.siteCount}
              min={1}
              max={50}
              onCommit={(n) => onChangeEnrollment({ siteCount: n })}
            />
          </div>

          <div className="field-row-2">
            <div className="field-group">
              <label htmlFor="inp-start" className="field-label">
                Start date (UTC)
              </label>
              <input
                id="inp-start"
                type="date"
                value={enrollment.startDate}
                onChange={(e) => {
                  if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) {
                    onChangeEnrollment({ startDate: e.target.value });
                  }
                }}
                className="text-input"
              />
            </div>

            <BufferedNumberInput
              id="inp-weeks"
              label="Enrollment (weeks)"
              value={enrollment.enrollmentWeeks}
              min={1}
              max={104}
              onCommit={(n) => onChangeEnrollment({ enrollmentWeeks: n })}
            />
          </div>

          <PercentInput
            id="inp-sf"
            label="Screening failure rate"
            hint={
              forecast
                ? `Adds ${formatInt(forecast.screenFailedSubjectCount)} screened-only subjects for screening visits (0–90%).`
                : "Adds extra screened subjects who attend screening visits only (0–90%)."
            }
            value={enrollment.screeningFailureRate}
            maxPct={90}
            sliderMaxPct={90}
            onChange={(v) => onChangeEnrollment({ screeningFailureRate: v })}
          />

          <PercentInput
            id="inp-dropout"
            label="Study dropout rate"
            hint={
              forecast
                ? `${formatInt(forecast.dropoutSubjectCount)} enrolled subjects stop before later visits (0–90%).`
                : "Stops affected subjects from attending later visits (0–90%)."
            }
            value={enrollment.dropoutRate}
            maxPct={90}
            sliderMaxPct={90}
            onChange={(v) => onChangeEnrollment({ dropoutRate: v })}
          />
        </div>
      </section>

      <section className="card">
        <div className="assumptions-heading-row">
          <h2 className="card-title">Loss assumptions</h2>
          <span className="badge badge-warn">Example assumptions</span>
        </div>
        <p className="card-subtitle">
          Default probabilities are fictional examples, not industry benchmarks. Replace them with
          your team’s historical rates.
        </p>

        <div className="fields-stack">
          <PercentInput
            id="inp-missed"
            label="Missed collection"
            hint="Site-level pre-split loss. Cascades to all aliquots on split tubes."
            value={assumptions.missedCollection}
            onChange={(v) => onChangeAssumptions({ missedCollection: v })}
          />
          <PercentInput
            id="inp-storage"
            label="Improper storage"
            hint="Applied pre-split at site and post-split per aliquot."
            value={assumptions.improperStorage}
            onChange={(v) => onChangeAssumptions({ improperStorage: v })}
          />
          <PercentInput
            id="inp-transit"
            label="Loss in transit (per shipment)"
            hint="Drawn once per weekly shipment; all items in a lost shipment fail together."
            value={assumptions.transitLoss}
            onChange={(v) => onChangeAssumptions({ transitLoss: v })}
          />
          <PercentInput
            id="inp-destroyed"
            label="Destruction / damage"
            hint="Applied pre-split on primary tubes and post-split on aliquots."
            value={assumptions.destruction}
            onChange={(v) => onChangeAssumptions({ destruction: v })}
          />

          <div className="override-block">
            <div className="override-heading-row">
              <h3 className="override-title">Tube-code overrides</h3>
              {hasOverrides ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onChangeAssumptions({ tubeLossOverrides: undefined })}
                >
                  Clear overrides
                </button>
              ) : null}
            </div>
            <p className="field-hint">
              Optional fictional rates by tube code for missed collection, improper storage, and
              destruction. Leave a field blank to use the global slider. Transit loss stays global
              and shipment-level. After a split, child aliquots keep the parent tube code and use
              that tube’s rate.
            </p>
            <div className="override-list">
              {tubeTypes.map((tt) => (
                <fieldset key={tt.code} className="override-tube">
                  <legend className="override-tube-legend">
                    <span className="override-tube-code" translate="no">
                      {tt.code}
                    </span>
                    <span className="override-tube-label">{tt.label}</span>
                  </legend>
                  <div className="override-stage-grid">
                    {(
                      [
                        "missedCollection",
                        "improperStorage",
                        "destruction",
                      ] as TubeLossOverrideStage[]
                    ).map((stage) => (
                      <OverridePercentCell
                        key={stage}
                        id={`ovr-${tt.code}-${stage}`}
                        visibleLabel={
                          stage === "missedCollection"
                            ? "Missed"
                            : stage === "improperStorage"
                              ? "Storage"
                              : "Destroyed"
                        }
                        label={`${tt.code} ${OVERRIDE_STAGE_LABELS[stage]} override, percent`}
                        globalRate={assumptions[stage]}
                        overrideRate={overrides[tt.code]?.[stage]}
                        onCommit={(next) => updateOverride(tt.code, stage, next)}
                      />
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          </div>

          <p className="field-hint">
            Stability expiry compares sampled handling time with each tube or aliquot’s study
            stability hours. Each run samples 0.5× to 1.5× these typical hours so late pickup and
            slow transit appear in the range.
          </p>
          <div className="field-row-2">
            <BufferedNumberInput
              id="inp-site-hold"
              label="Site hold (hours)"
              value={assumptions.siteHoldHours}
              min={0}
              max={336}
              onCommit={(n) => onChangeAssumptions({ siteHoldHours: n })}
            />
            <BufferedNumberInput
              id="inp-inbound-transit"
              label="Inbound transit (hours)"
              value={assumptions.inboundTransitHours}
              min={0}
              max={336}
              onCommit={(n) => onChangeAssumptions({ inboundTransitHours: n })}
            />
          </div>
          <div className="field-row-2">
            <BufferedNumberInput
              id="inp-processing"
              label="Central processing (hours)"
              value={assumptions.processingHours}
              min={0}
              max={336}
              onCommit={(n) => onChangeAssumptions({ processingHours: n })}
            />
            <BufferedNumberInput
              id="inp-outbound-transit"
              label="Outbound transit (hours)"
              value={assumptions.outboundTransitHours}
              min={0}
              max={336}
              onCommit={(n) => onChangeAssumptions({ outboundTransitHours: n })}
            />
          </div>

          <div className="field-row-2">
            <BufferedNumberInput
              id="inp-seed"
              label="Random seed"
              value={assumptions.seed}
              min={0}
              max={2147483647}
              onCommit={(n) => onChangeAssumptions({ seed: n })}
            />

            <BufferedNumberInput
              id="inp-iter"
              label="Monte Carlo runs"
              value={assumptions.iterations}
              min={25}
              max={500}
              step={25}
              onCommit={(n) => onChangeAssumptions({ iterations: n })}
            />
          </div>
        </div>
      </section>

      <details className="card assumptions-details">
        <summary className="details-summary">Modeling assumptions &amp; rules</summary>
        <ul className="assumptions-list">
          <li>
            <strong>UTC dates:</strong> Visits use integer day offsets in UTC (negative offsets for
            screening) so daylight saving changes never shift a visit week.
          </li>
          <li>
            <strong>Primary tubes vs. aliquots:</strong> Original collected tubes are counted once
            at collection; split aliquots are tracked separately with their parent tube ID.
          </li>
          <li>
            <strong>Loss propagation:</strong> Pre-split failures cascade to every child aliquot.
            Post-split failures affect only that individual aliquot.
          </li>
          <li>
            <strong>Shipment grouping:</strong> Samples batch weekly by site, destination, and week.
            Transit loss is drawn once per shipment and stays global even when tube-code overrides
            are set.
          </li>
          <li>
            <strong>Tube-code overrides:</strong> Optional fictional rates can replace the global
            missed-collection, improper-storage, and destruction assumptions for a tube code. Blank
            fields fall back to the global sliders. Child aliquots keep the parent tube code.
          </li>
          <li>
            <strong>Stability windows:</strong> Inbound dwell (site hold + inbound transit) is
            checked against the parent tube window before aliquoting. Total dwell through outbound
            transit is checked against each aliquot window. Equal hours still count as in window.
          </li>
          <li>
            <strong>Seeded reproducibility:</strong> Random draws are keyed by seed, run, entity ID,
            and stage, so editing one loss rate does not reshuffle unrelated events.
          </li>
        </ul>
      </details>
    </aside>
  );
}
