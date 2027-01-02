import { useState } from "react";
import { isPathEdited } from "../study/diffStudy";
import { isDraftRecord } from "../study/reviewDraft";
import {
  addAllocation,
  addArm,
  addCohort,
  allocationList,
  armList,
  canAddAllocation,
  canAddArm,
  canAddCohort,
  cohortList,
  readArmOptions,
  readCohortOptions,
  removeAllocation,
  removeArm,
  removeCohort,
  setAllocationField,
  setAllocationMode,
  setArmField,
  setCohortField,
  type PopulationDiagnostics,
} from "../study/reviewDraftV2";

interface PopulationReviewEditorProps {
  draft: Record<string, unknown>;
  editedPaths: string[];
  diagnostics: PopulationDiagnostics;
  onPatch: (updater: (next: Record<string, unknown>) => void) => void;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isDraftRecord(value) ? value : null;
}

function readString(record: Record<string, unknown> | null, key: string): string {
  if (!record) return "";
  return typeof record[key] === "string" ? record[key] : "";
}

function readNumber(record: Record<string, unknown> | null, key: string): number | undefined {
  if (!record || typeof record[key] !== "number" || !Number.isFinite(record[key])) return undefined;
  return record[key];
}

function EditedTag({ show }: { show: boolean }) {
  if (!show) return null;
  return <span className="inline-edited-tag">Edited</span>;
}

export function PopulationReviewEditor({
  draft,
  editedPaths,
  diagnostics,
  onPatch,
}: PopulationReviewEditorProps) {
  const arms = armList(draft) ?? [];
  const cohorts = cohortList(draft) ?? [];
  const allocations = allocationList(draft) ?? [];
  const armOptions = readArmOptions(draft);
  const cohortOptions = readCohortOptions(draft);
  const [pendingRemoveArm, setPendingRemoveArm] = useState<number | null>(null);

  return (
    <section
      id="review-populations"
      className="review-section"
      aria-labelledby="review-populations-heading"
    >
      <div className="review-editor-header">
        <h3 id="review-populations-heading" className="review-subheading">
          Edit populations &amp; enrollment allocation
        </h3>
      </div>
      <p className="field-hint">
        Define treatment arms, optional cohorts, and how the{" "}
        <span className="tabular-nums">{diagnostics.targetSubjects}</span> enrolled subjects are
        allocated. Shared schedule rules count once per eligible participant.
      </p>

      {diagnostics.warnings.length > 0 ? (
        <ul className="gap-warning-list" aria-label="Population and allocation warnings">
          {diagnostics.warnings.map((w) => (
            <li key={w.id} className="gap-warning-item" role="status">
              <span className="status-chip status-warn">
                {w.kind === "overlap" ? "Overlap" : w.kind === "gap" ? "Gap" : "Mismatch"}
              </span>
              <span>{w.message}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="pop-subsection">
        <div className="review-editor-header">
          <h4 className="collection-editor-heading">Arms ({arms.length})</h4>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!canAddArm(draft)}
            onClick={() => onPatch((next) => addArm(next))}
          >
            Add arm
          </button>
        </div>
        {arms.length === 0 ? (
          <p className="field-hint">No arms defined. Add at least one arm.</p>
        ) : (
          <ul className="visit-editor-list">
            {arms.map((raw, idx) => {
              const arm = asRecord(raw);
              const prefix = `populations.arms[${idx}]`;
              return (
                <li key={`arm-${idx}`} className="collection-editor-card">
                  <div className="visit-editor-top">
                    <h5 className="collection-editor-title">
                      Arm {idx + 1}
                      {readString(arm, "id") ? (
                        <span className="mono-id" translate="no">
                          {" "}
                          ({readString(arm, "id")})
                        </span>
                      ) : null}
                    </h5>
                    {pendingRemoveArm === idx ? (
                      <div className="confirm-inline" role="group" aria-label="Confirm remove arm">
                        <span>Remove arm?</span>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => setPendingRemoveArm(null)}
                        >
                          Keep
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => {
                            onPatch((next) => removeArm(next, idx));
                            setPendingRemoveArm(null);
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={arms.length <= 1}
                        onClick={() => setPendingRemoveArm(idx)}
                      >
                        Remove arm
                      </button>
                    )}
                  </div>
                  <div className="visit-editor-fields">
                    <div className="field-group">
                      <label htmlFor={`review-arm-${idx}-id`} className="field-label">
                        Arm id <EditedTag show={isPathEdited(`${prefix}.id`, editedPaths)} />
                      </label>
                      <input
                        id={`review-arm-${idx}-id`}
                        className="text-input"
                        value={readString(arm, "id")}
                        spellCheck={false}
                        autoComplete="off"
                        translate="no"
                        onChange={(e) =>
                          onPatch((next) => setArmField(next, idx, "id", e.target.value))
                        }
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor={`review-arm-${idx}-name`} className="field-label">
                        Name <EditedTag show={isPathEdited(`${prefix}.name`, editedPaths)} />
                      </label>
                      <input
                        id={`review-arm-${idx}-name`}
                        className="text-input"
                        value={readString(arm, "name")}
                        autoComplete="off"
                        onChange={(e) =>
                          onPatch((next) => setArmField(next, idx, "name", e.target.value))
                        }
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor={`review-arm-${idx}-desc`} className="field-label">
                        Description (optional){" "}
                        <EditedTag show={isPathEdited(`${prefix}.description`, editedPaths)} />
                      </label>
                      <input
                        id={`review-arm-${idx}-desc`}
                        className="text-input"
                        value={readString(arm, "description")}
                        autoComplete="off"
                        onChange={(e) =>
                          onPatch((next) => setArmField(next, idx, "description", e.target.value))
                        }
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="pop-subsection">
        <div className="review-editor-header">
          <h4 className="collection-editor-heading">Cohorts ({cohorts.length})</h4>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!canAddCohort(draft)}
            onClick={() => onPatch((next) => addCohort(next))}
          >
            Add cohort
          </button>
        </div>
        {cohorts.length === 0 ? (
          <p className="field-hint">
            No cohorts defined. Add a cohort if the protocol specifies dose levels or expansion
            groups.
          </p>
        ) : (
          <ul className="visit-editor-list">
            {cohorts.map((raw, idx) => {
              const cohort = asRecord(raw);
              const prefix = `populations.cohorts[${idx}]`;
              return (
                <li key={`cohort-${idx}`} className="collection-editor-card">
                  <div className="visit-editor-top">
                    <h5 className="collection-editor-title">
                      Cohort {idx + 1}
                      {readString(cohort, "id") ? (
                        <span className="mono-id" translate="no">
                          {" "}
                          ({readString(cohort, "id")})
                        </span>
                      ) : null}
                    </h5>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => onPatch((next) => removeCohort(next, idx))}
                    >
                      Remove cohort
                    </button>
                  </div>
                  <div className="visit-editor-fields">
                    <div className="field-group">
                      <label htmlFor={`review-cohort-${idx}-id`} className="field-label">
                        Cohort id <EditedTag show={isPathEdited(`${prefix}.id`, editedPaths)} />
                      </label>
                      <input
                        id={`review-cohort-${idx}-id`}
                        className="text-input"
                        value={readString(cohort, "id")}
                        spellCheck={false}
                        autoComplete="off"
                        translate="no"
                        onChange={(e) =>
                          onPatch((next) => setCohortField(next, idx, "id", e.target.value))
                        }
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor={`review-cohort-${idx}-name`} className="field-label">
                        Name <EditedTag show={isPathEdited(`${prefix}.name`, editedPaths)} />
                      </label>
                      <input
                        id={`review-cohort-${idx}-name`}
                        className="text-input"
                        value={readString(cohort, "name")}
                        autoComplete="off"
                        onChange={(e) =>
                          onPatch((next) => setCohortField(next, idx, "name", e.target.value))
                        }
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor={`review-cohort-${idx}-arm`} className="field-label">
                        Parent arm <EditedTag show={isPathEdited(`${prefix}.armId`, editedPaths)} />
                      </label>
                      <select
                        id={`review-cohort-${idx}-arm`}
                        className="select-input"
                        value={readString(cohort, "armId")}
                        onChange={(e) =>
                          onPatch((next) => setCohortField(next, idx, "armId", e.target.value))
                        }
                      >
                        <option value="">Study-wide (not nested)</option>
                        {armOptions.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({a.id})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div id="review-populations-allocations" className="pop-subsection">
        <div className="review-editor-header">
          <div>
            <h4 className="collection-editor-heading">Enrollment allocation</h4>
            <p className="field-hint tabular-nums">
              {diagnostics.allocationMode === "proportions"
                ? `Sum of proportions: ${diagnostics.totalProportion.toFixed(3)} (expected 1.000)`
                : `Allocated subjects: ${diagnostics.allocatedSubjects} / ${diagnostics.targetSubjects}`}
            </p>
          </div>
          <div className="pop-alloc-controls">
            <div className="seg-group" role="group" aria-label="Allocation mode">
              <button
                type="button"
                className={`seg-btn${diagnostics.allocationMode === "counts" ? " is-active" : ""}`}
                aria-pressed={diagnostics.allocationMode === "counts"}
                onClick={() => onPatch((next) => setAllocationMode(next, "counts"))}
              >
                Counts
              </button>
              <button
                type="button"
                className={`seg-btn${diagnostics.allocationMode === "proportions" ? " is-active" : ""}`}
                aria-pressed={diagnostics.allocationMode === "proportions"}
                onClick={() => onPatch((next) => setAllocationMode(next, "proportions"))}
              >
                Proportions
              </button>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!canAddAllocation(draft)}
              onClick={() => onPatch((next) => addAllocation(next))}
            >
              Add allocation
            </button>
          </div>
        </div>

        {allocations.length === 0 ? (
          <p className="field-hint">No allocation rows defined.</p>
        ) : (
          <ul className="visit-editor-list">
            {allocations.map((raw, idx) => {
              const alloc = asRecord(raw);
              const prefix = `populations.allocations[${idx}]`;
              const rowMode = alloc?.mode === "proportions" ? "proportions" : "counts";
              return (
                <li key={`alloc-${idx}`} className="collection-editor-card">
                  <div className="visit-editor-top">
                    <h5 className="collection-editor-title">Allocation row {idx + 1}</h5>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={allocations.length <= 1}
                      onClick={() => onPatch((next) => removeAllocation(next, idx))}
                    >
                      Remove row
                    </button>
                  </div>
                  <div className="visit-editor-fields">
                    <div className="field-group">
                      <label htmlFor={`review-alloc-${idx}-arm`} className="field-label">
                        Arm <EditedTag show={isPathEdited(`${prefix}.armId`, editedPaths)} />
                      </label>
                      <select
                        id={`review-alloc-${idx}-arm`}
                        className="select-input"
                        value={readString(alloc, "armId")}
                        onChange={(e) =>
                          onPatch((next) => setAllocationField(next, idx, "armId", e.target.value))
                        }
                      >
                        {armOptions.every((a) => a.id !== readString(alloc, "armId")) &&
                        readString(alloc, "armId") ? (
                          <option value={readString(alloc, "armId")}>
                            {readString(alloc, "armId")} (unknown arm)
                          </option>
                        ) : null}
                        {armOptions.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({a.id})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="field-group">
                      <label htmlFor={`review-alloc-${idx}-cohort`} className="field-label">
                        Cohort (optional){" "}
                        <EditedTag show={isPathEdited(`${prefix}.cohortId`, editedPaths)} />
                      </label>
                      <select
                        id={`review-alloc-${idx}-cohort`}
                        className="select-input"
                        value={readString(alloc, "cohortId")}
                        onChange={(e) =>
                          onPatch((next) =>
                            setAllocationField(next, idx, "cohortId", e.target.value || undefined)
                          )
                        }
                      >
                        <option value="">All cohorts / none</option>
                        {cohortOptions.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.id})
                          </option>
                        ))}
                      </select>
                    </div>

                    {rowMode === "counts" ? (
                      <div className="field-group">
                        <label htmlFor={`review-alloc-${idx}-value`} className="field-label">
                          Subject count{" "}
                          <EditedTag show={isPathEdited(`${prefix}.subjectCount`, editedPaths)} />
                        </label>
                        <input
                          id={`review-alloc-${idx}-value`}
                          type="number"
                          min={0}
                          max={50000}
                          step={1}
                          className="number-input tabular-nums"
                          value={readNumber(alloc, "subjectCount") ?? ""}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (Number.isInteger(val) && val >= 0) {
                              onPatch((next) =>
                                setAllocationField(next, idx, "subjectCount", val)
                              );
                            }
                          }}
                        />
                      </div>
                    ) : (
                      <div className="field-group">
                        <label htmlFor={`review-alloc-${idx}-value`} className="field-label">
                          Proportion (0–1){" "}
                          <EditedTag show={isPathEdited(`${prefix}.proportion`, editedPaths)} />
                        </label>
                        <input
                          id={`review-alloc-${idx}-value`}
                          type="number"
                          min={0}
                          max={1}
                          step={0.01}
                          className="number-input tabular-nums"
                          value={readNumber(alloc, "proportion") ?? ""}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (Number.isFinite(val) && val >= 0 && val <= 1) {
                              onPatch((next) => setAllocationField(next, idx, "proportion", val));
                            }
                          }}
                        />
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
