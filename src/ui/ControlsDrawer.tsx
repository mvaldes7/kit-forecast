import type { ForecastResult } from "../engine/forecast";
import type { EnrollmentParams, LossAssumptions } from "../study/types";
import { formatInt } from "./format";

interface ControlsDrawerProps {
  enrollment: EnrollmentParams;
  assumptions: LossAssumptions;
  forecast: ForecastResult | null;
  open: boolean;
  onChangeEnrollment: (patch: Partial<EnrollmentParams>) => void;
  onChangeAssumptions: (patch: Partial<LossAssumptions>) => void;
}

interface PercentInputProps {
  id: string;
  label: string;
  hint: string;
  value: number; // 0..1
  maxPct?: number;
  onChange: (val: number) => void;
}

function PercentInput({ id, label, hint, value, maxPct = 100, onChange }: PercentInputProps) {
  const pct = Math.round(value * 1000) / 10;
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
          max={Math.min(maxPct, 50)}
          step={0.5}
          value={Math.min(pct, Math.min(maxPct, 50))}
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
          value={pct}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (Number.isFinite(parsed)) {
              onChange(Math.max(0, Math.min(maxPct, parsed)) / 100);
            }
          }}
          className="number-input number-input-sm"
        />
      </div>
      <p className="field-hint">{hint}</p>
    </div>
  );
}

export function ControlsDrawer({
  enrollment,
  assumptions,
  forecast,
  open,
  onChangeEnrollment,
  onChangeAssumptions,
}: ControlsDrawerProps) {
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
            <div className="field-group">
              <label htmlFor="inp-subjects" className="field-label">
                Enrolled subjects
              </label>
              <input
                id="inp-subjects"
                type="number"
                inputMode="numeric"
                min={1}
                max={500}
                value={enrollment.subjectCount}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) {
                    onChangeEnrollment({ subjectCount: Math.max(1, Math.min(500, Math.round(n))) });
                  }
                }}
                className="number-input"
              />
            </div>

            <div className="field-group">
              <label htmlFor="inp-sites" className="field-label">
                Clinical sites
              </label>
              <input
                id="inp-sites"
                type="number"
                inputMode="numeric"
                min={1}
                max={50}
                value={enrollment.siteCount}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) {
                    onChangeEnrollment({ siteCount: Math.max(1, Math.min(50, Math.round(n))) });
                  }
                }}
                className="number-input"
              />
            </div>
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

            <div className="field-group">
              <label htmlFor="inp-weeks" className="field-label">
                Enrollment (weeks)
              </label>
              <input
                id="inp-weeks"
                type="number"
                inputMode="numeric"
                min={1}
                max={104}
                value={enrollment.enrollmentWeeks}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) {
                    onChangeEnrollment({
                      enrollmentWeeks: Math.max(1, Math.min(104, Math.round(n))),
                    });
                  }
                }}
                className="number-input"
              />
            </div>
          </div>

          <PercentInput
            id="inp-sf"
            label="Screening failure rate"
            hint={
              forecast
                ? `Adds ${formatInt(forecast.screenFailedSubjectCount)} screened-only subjects for screening visits.`
                : "Adds extra screened subjects who attend screening visits only."
            }
            value={enrollment.screeningFailureRate}
            maxPct={80}
            onChange={(v) => onChangeEnrollment({ screeningFailureRate: v })}
          />

          <PercentInput
            id="inp-dropout"
            label="Study dropout rate"
            hint={
              forecast
                ? `${formatInt(forecast.dropoutSubjectCount)} enrolled subjects stop before later visits.`
                : "Stops affected subjects from attending later visits."
            }
            value={enrollment.dropoutRate}
            maxPct={80}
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
            hint="Site-level pre-split loss. Cascades to all aliquots."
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
          <PercentInput
            id="inp-stability"
            label="Stability-window expiry"
            hint="Applied pre-split and post-split when handling exceeds stability hours."
            value={assumptions.stabilityExpiry}
            onChange={(v) => onChangeAssumptions({ stabilityExpiry: v })}
          />

          <div className="field-row-2">
            <div className="field-group">
              <label htmlFor="inp-seed" className="field-label">
                Random seed
              </label>
              <input
                id="inp-seed"
                type="number"
                inputMode="numeric"
                min={0}
                max={2147483647}
                value={assumptions.seed}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) {
                    onChangeAssumptions({
                      seed: Math.max(0, Math.min(2147483647, Math.round(n))),
                    });
                  }
                }}
                className="number-input"
              />
            </div>

            <div className="field-group">
              <label htmlFor="inp-iter" className="field-label">
                Monte Carlo runs
              </label>
              <input
                id="inp-iter"
                type="number"
                inputMode="numeric"
                min={25}
                max={500}
                step={25}
                value={assumptions.iterations}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) {
                    onChangeAssumptions({
                      iterations: Math.max(25, Math.min(500, Math.round(n))),
                    });
                  }
                }}
                className="number-input"
              />
            </div>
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
            Transit loss is drawn once per shipment.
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
