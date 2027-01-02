import { useEffect, useState } from "react";
import { isPathEdited } from "../study/diffStudy";
import {
  STORAGE_OPTIONS,
  addAliquot,
  addCollection,
  addVisit,
  canAddAliquot,
  canAddCollection,
  canAddVisit,
  isDraftRecord,
  readDestinationOptions,
  readTubeTypeOptions,
  removeAliquot,
  removeCollection,
  removeVisit,
  setAliquotField,
  setCollectionField,
  setCollectionRoutingMode,
  setDirectDestination,
  setTubeTypeField,
  setVisitField,
  tubeTypeList,
  visitList,
} from "../study/reviewDraft";
import {
  addScheduleAliquot,
  addScheduleCollection,
  addScheduleRule,
  canAddScheduleRule,
  describeApplicability,
  isV2Draft,
  readApplicability,
  readArmOptions,
  readCohortOptions,
  removeScheduleAliquot,
  removeScheduleCollection,
  removeScheduleRule,
  scheduleRuleList,
  setScheduleAliquotField,
  setScheduleCollectionApplicability,
  setScheduleCollectionField,
  setScheduleCollectionRoutingMode,
  setScheduleDirectDestination,
  setScheduleRuleApplicability,
  setScheduleRuleField,
} from "../study/reviewDraftV2";
import { STORAGE_LABELS, type StorageCondition } from "../study/types";
import { ApplicabilityEditor } from "./ApplicabilityEditor";

interface ExtractedPlanEditorProps {
  draft: Record<string, unknown>;
  editedPaths: string[];
  highlightVisitIndex: number | null;
  highlightTubeIndex: number | null;
  onPatch: (updater: (next: Record<string, unknown>) => void) => void;
}

interface ReviewNumberFieldProps {
  id: string;
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  integer?: boolean;
  optional?: boolean;
  onCommit: (val: number | undefined) => void;
}

function originalNumberText(value: number | undefined): string {
  return value === undefined ? "" : String(value);
}

function ReviewNumberField({
  id,
  label,
  value,
  min,
  max,
  integer = true,
  optional = false,
  onCommit,
}: ReviewNumberFieldProps) {
  const [text, setText] = useState(originalNumberText(value));
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!focused) {
      setText(originalNumberText(value));
      setError(null);
    }
  }, [value, focused]);

  const handleChange = (raw: string) => {
    setText(raw);
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed === "-" || trimmed === "." || trimmed === "-.") {
      if (optional && trimmed === "") {
        setError(null);
        return;
      }
      setError(`Enter a value between ${min} and ${max}.`);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || (integer && !Number.isInteger(parsed))) {
      setError(`Enter a ${integer ? "whole number" : "number"} between ${min} and ${max}.`);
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
    const original = originalNumberText(value);
    if (trimmed === "") {
      if (optional) {
        setError(null);
        onCommit(undefined);
        setText("");
        return;
      }
      setText(original);
      setError(null);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || (integer && !Number.isInteger(parsed))) {
      setText(original);
      setError(null);
      return;
    }
    if (parsed < min || parsed > max) {
      if (trimmed === original) {
        setError(`Must be between ${min} and ${max}.`);
        return;
      }
      setText(original);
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
        name={id}
        type="text"
        inputMode={integer ? "numeric" : "decimal"}
        value={text}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        onFocus={() => setFocused(true)}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={handleBlur}
        className="number-input"
      />
      {error ? (
        <p id={`${id}-err`} className="field-error" role="status" aria-live="polite">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface TubeCodeFieldProps {
  id: string;
  code: string;
  onCommit: (nextCode: string) => void;
}

function TubeCodeField({ id, code, onCommit }: TubeCodeFieldProps) {
  const [text, setText] = useState(code);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(code);
  }, [code, focused]);

  const handleBlur = () => {
    setFocused(false);
    const next = text.trim();
    if (next === "") {
      setText(code);
      return;
    }
    if (next !== code) onCommit(next);
  };

  return (
    <input
      id={id}
      name={id}
      className="text-input"
      value={focused ? text : code}
      spellCheck={false}
      autoComplete="off"
      translate="no"
      onFocus={() => setFocused(true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={handleBlur}
    />
  );
}

function EditedTag({ show }: { show: boolean }) {
  if (!show) return null;
  return <span className="inline-edited-tag">Edited</span>;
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

export function ExtractedPlanEditor({
  draft,
  editedPaths,
  highlightVisitIndex,
  highlightTubeIndex,
  onPatch,
}: ExtractedPlanEditorProps) {
  const isV2 = isV2Draft(draft);
  const visits = (isV2 ? scheduleRuleList(draft) : visitList(draft)) ?? [];
  const arms = isV2 ? readArmOptions(draft) : [];
  const cohorts = isV2 ? readCohortOptions(draft) : [];
  const tubes = tubeTypeList(draft) ?? [];
  const destinations = readDestinationOptions(draft);
  const tubeOptions = readTubeTypeOptions(draft);
  const [pendingRemoveVisit, setPendingRemoveVisit] = useState<number | null>(null);

  return (
    <div className="plan-editor">
      <section
        id="review-tube-types"
        className="review-section"
        aria-labelledby="review-tube-types-heading"
      >
        <div className="review-editor-header">
          <h3 id="review-tube-types-heading" className="review-subheading">
            Edit tube types
          </h3>
        </div>
        <p className="field-hint">
          Correct extracted tube codes, storage, and stability hours. Changing a tube code also
          updates collections that use it.
        </p>
        {tubes.length === 0 ? (
          <p className="field-hint">No tube types in this draft. Add them in the JSON editor.</p>
        ) : (
          <ul className="tube-editor-list">
            {tubes.map((raw, tIdx) => {
              const tube = asRecord(raw);
              const prefix = `tubeTypes[${tIdx}]`;
              return (
                <li
                  key={`tube-${tIdx}`}
                  id={`review-tube-${tIdx}`}
                  className={`tube-editor-card${highlightTubeIndex === tIdx ? " is-highlighted" : ""}`}
                >
                  <div className="visit-editor-fields">
                    <div className="field-group">
                      <label htmlFor={`review-tube-${tIdx}-code`} className="field-label">
                        Tube code <EditedTag show={isPathEdited(`${prefix}.code`, editedPaths)} />
                      </label>
                      <TubeCodeField
                        id={`review-tube-${tIdx}-code`}
                        code={readString(tube, "code")}
                        onCommit={(nextCode) =>
                          onPatch((next) => setTubeTypeField(next, tIdx, "code", nextCode))
                        }
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor={`review-tube-${tIdx}-label`} className="field-label">
                        Label <EditedTag show={isPathEdited(`${prefix}.label`, editedPaths)} />
                      </label>
                      <input
                        id={`review-tube-${tIdx}-label`}
                        name={`review-tube-${tIdx}-label`}
                        className="text-input"
                        value={readString(tube, "label")}
                        autoComplete="off"
                        onChange={(e) =>
                          onPatch((next) => setTubeTypeField(next, tIdx, "label", e.target.value))
                        }
                      />
                    </div>
                    <ReviewNumberField
                      id={`review-tube-${tIdx}-volume`}
                      label="Volume (mL)"
                      value={readNumber(tube, "volumeMl")}
                      min={0.1}
                      max={500}
                      integer={false}
                      onCommit={(val) => {
                        if (val === undefined) return;
                        onPatch((next) => setTubeTypeField(next, tIdx, "volumeMl", val));
                      }}
                    />
                    <div className="field-group">
                      <label htmlFor={`review-tube-${tIdx}-matrix`} className="field-label">
                        Matrix <EditedTag show={isPathEdited(`${prefix}.matrix`, editedPaths)} />
                      </label>
                      <input
                        id={`review-tube-${tIdx}-matrix`}
                        name={`review-tube-${tIdx}-matrix`}
                        className="text-input"
                        value={readString(tube, "matrix")}
                        autoComplete="off"
                        onChange={(e) =>
                          onPatch((next) => setTubeTypeField(next, tIdx, "matrix", e.target.value))
                        }
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor={`review-tube-${tIdx}-storage`} className="field-label">
                        Default storage{" "}
                        <EditedTag show={isPathEdited(`${prefix}.defaultStorage`, editedPaths)} />
                      </label>
                      <select
                        id={`review-tube-${tIdx}-storage`}
                        name={`review-tube-${tIdx}-storage`}
                        className="select-input"
                        value={readString(tube, "defaultStorage")}
                        onChange={(e) =>
                          onPatch((next) =>
                            setTubeTypeField(next, tIdx, "defaultStorage", e.target.value)
                          )
                        }
                      >
                        {STORAGE_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {STORAGE_LABELS[opt]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <ReviewNumberField
                      id={`review-tube-${tIdx}-stability`}
                      label="Default stability (hours)"
                      value={readNumber(tube, "defaultStabilityHours")}
                      min={1}
                      max={87600}
                      onCommit={(val) => {
                        if (val === undefined) return;
                        onPatch((next) =>
                          setTubeTypeField(next, tIdx, "defaultStabilityHours", val)
                        );
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section id="review-visits" className="review-section" aria-labelledby="review-visits-heading">
        <div className="review-editor-header">
          <h3 id="review-visits-heading" className="review-subheading">
            {isV2 ? "Edit extracted schedule rules & applicability" : "Edit extracted visits"}
          </h3>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={isV2 ? !canAddScheduleRule(draft) : !canAddVisit(draft)}
            onClick={() => onPatch((next) => (isV2 ? addScheduleRule(next) : addVisit(next)))}
          >
            Add visit
          </button>
        </div>
        <p className="field-hint">
          Fix visit names, day offsets, tubes, storage, stability, routing
          {isV2 ? ", and population applicability" : ""} when extraction got them wrong. Live schema
          validation still applies before approval.
        </p>
        {visits.length === 0 ? (
          <p className="field-hint">No visits in this draft. Add a visit or edit the JSON.</p>
        ) : (
          <ul className="visit-editor-list">
            {visits.map((raw, vIdx) => {
              const visit = asRecord(raw);
              const vPrefix = isV2 ? `scheduleRules[${vIdx}]` : `visits[${vIdx}]`;
              const visitIdKey = isV2 ? "visitId" : "id";
              const visitNameKey = isV2 ? "visitName" : "name";
              const collections = Array.isArray(visit?.collections) ? visit.collections : [];
              const canAddCol = isV2 ? collections.length < 30 : canAddCollection(draft, vIdx);
              const screeningValue =
                typeof visit?.isScreening === "boolean"
                  ? visit.isScreening
                  : typeof visit?.dayOffset === "number" && visit.dayOffset < 0;
              const visitApp = isV2 ? readApplicability(visit) : undefined;
              const visitAppBadge = isV2 ? describeApplicability(visitApp, arms, cohorts) : null;

              return (
                <li
                  key={`visit-${vIdx}`}
                  id={`review-visit-${vIdx}`}
                  className={`visit-editor-card${highlightVisitIndex === vIdx ? " is-highlighted" : ""}`}
                >
                  <div className="visit-editor-top">
                    <div className="visit-title-cluster">
                      <h4 className="visit-editor-title">
                        Visit {vIdx + 1}
                        {readString(visit, visitIdKey) ? (
                          <span className="mono-id" translate="no">
                            {" "}
                            ({readString(visit, visitIdKey)})
                          </span>
                        ) : null}
                      </h4>
                      {visitAppBadge ? (
                        <span
                          className={
                            visitAppBadge.kind === "unresolved"
                              ? "status-chip status-warn"
                              : visitAppBadge.kind === "scoped"
                                ? "badge badge-accent"
                                : "badge badge-neutral"
                          }
                        >
                          {visitAppBadge.label}
                        </span>
                      ) : null}
                    </div>
                    {pendingRemoveVisit === vIdx ? (
                      <div className="confirm-inline" role="group" aria-label="Confirm remove visit">
                        <span>Remove this visit?</span>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => setPendingRemoveVisit(null)}
                        >
                          Keep visit
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => {
                            onPatch((next) =>
                              isV2 ? removeScheduleRule(next, vIdx) : removeVisit(next, vIdx)
                            );
                            setPendingRemoveVisit(null);
                          }}
                        >
                          Remove visit
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={visits.length <= 1}
                        onClick={() => setPendingRemoveVisit(vIdx)}
                      >
                        Remove visit
                      </button>
                    )}
                  </div>

                  <div className="visit-editor-fields">
                    <div className="field-group">
                      <label htmlFor={`review-visit-${vIdx}-id`} className="field-label">
                        Visit id{" "}
                        <EditedTag show={isPathEdited(`${vPrefix}.${visitIdKey}`, editedPaths)} />
                      </label>
                      <input
                        id={`review-visit-${vIdx}-id`}
                        name={`review-visit-${vIdx}-id`}
                        className="text-input"
                        value={readString(visit, visitIdKey)}
                        spellCheck={false}
                        autoComplete="off"
                        translate="no"
                        onChange={(e) =>
                          onPatch((next) =>
                            isV2
                              ? setScheduleRuleField(next, vIdx, "visitId", e.target.value)
                              : setVisitField(next, vIdx, "id", e.target.value)
                          )
                        }
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor={`review-visit-${vIdx}-name`} className="field-label">
                        Visit name{" "}
                        <EditedTag show={isPathEdited(`${vPrefix}.${visitNameKey}`, editedPaths)} />
                      </label>
                      <input
                        id={`review-visit-${vIdx}-name`}
                        name={`review-visit-${vIdx}-name`}
                        className="text-input"
                        value={readString(visit, visitNameKey)}
                        autoComplete="off"
                        onChange={(e) =>
                          onPatch((next) =>
                            isV2
                              ? setScheduleRuleField(next, vIdx, "visitName", e.target.value)
                              : setVisitField(next, vIdx, "name", e.target.value)
                          )
                        }
                      />
                    </div>
                    <ReviewNumberField
                      id={`review-visit-${vIdx}-day`}
                      label="Day offset"
                      value={readNumber(visit, "dayOffset")}
                      min={-180}
                      max={1825}
                      onCommit={(val) => {
                        if (val === undefined) return;
                        onPatch((next) =>
                          isV2
                            ? setScheduleRuleField(next, vIdx, "dayOffset", val)
                            : setVisitField(next, vIdx, "dayOffset", val)
                        );
                      }}
                    />
                    <label className="checkbox-pill" htmlFor={`review-visit-${vIdx}-screening`}>
                      <input
                        id={`review-visit-${vIdx}-screening`}
                        name={`review-visit-${vIdx}-screening`}
                        type="checkbox"
                        checked={Boolean(screeningValue)}
                        onChange={(e) =>
                          onPatch((next) =>
                            isV2
                              ? setScheduleRuleField(next, vIdx, "isScreening", e.target.checked)
                              : setVisitField(next, vIdx, "isScreening", e.target.checked)
                          )
                        }
                      />
                      <span>
                        Screening visit
                        <EditedTag show={isPathEdited(`${vPrefix}.isScreening`, editedPaths)} />
                      </span>
                    </label>
                  </div>

                  {isV2 ? (
                    <ApplicabilityEditor
                      idPrefix={`review-visit-${vIdx}-applicability`}
                      editedPath={`${vPrefix}.applicability`}
                      editedPaths={editedPaths}
                      applicability={visitApp}
                      arms={arms}
                      cohorts={cohorts}
                      onChange={(nextApp) =>
                        onPatch((next) => setScheduleRuleApplicability(next, vIdx, nextApp))
                      }
                    />
                  ) : null}

                  <div className="collection-editor-header">
                    <h5 className="collection-editor-heading">Collections</h5>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={!canAddCol}
                      onClick={() =>
                        onPatch((next) =>
                          isV2 ? addScheduleCollection(next, vIdx) : addCollection(next, vIdx)
                        )
                      }
                    >
                      Add collection
                    </button>
                  </div>

                  <ul className="collection-editor-list">
                    {collections.map((colRaw, cIdx) => {
                      const col = asRecord(colRaw);
                      const cPrefix = `${vPrefix}.collections[${cIdx}]`;
                      const routing = asRecord(col?.routing);
                      const mode = routing?.mode === "split" ? "split" : "direct";
                      const aliquots = Array.isArray(routing?.aliquots) ? routing.aliquots : [];
                      const storageValue = readString(col, "storageCondition");
                      const colApp = isV2 ? readApplicability(col) : undefined;
                      const colAppBadge = isV2
                        ? describeApplicability(colApp, arms, cohorts, colApp === undefined)
                        : null;

                      return (
                        <li key={`col-${vIdx}-${cIdx}`} className="collection-editor-card">
                          <div className="visit-editor-top">
                            <div className="visit-title-cluster">
                              <h6 className="collection-editor-title">
                                Collection {cIdx + 1}
                                {readString(col, "tubeCode") ? (
                                  <span className="mono-id" translate="no">
                                    {" "}
                                    ({readString(col, "tubeCode")})
                                  </span>
                                ) : null}
                              </h6>
                              {colAppBadge ? (
                                <span
                                  className={
                                    colAppBadge.kind === "unresolved"
                                      ? "status-chip status-warn"
                                      : colAppBadge.kind === "scoped"
                                        ? "badge badge-accent"
                                        : "badge badge-neutral"
                                  }
                                >
                                  {colAppBadge.label}
                                </span>
                              ) : null}
                            </div>
                            <button
                              type="button"
                              className="btn btn-ghost"
                              disabled={collections.length <= 1}
                              onClick={() =>
                                onPatch((next) =>
                                  isV2
                                    ? removeScheduleCollection(next, vIdx, cIdx)
                                    : removeCollection(next, vIdx, cIdx)
                                )
                              }
                            >
                              Remove collection
                            </button>
                          </div>

                          {isV2 ? (
                            <ApplicabilityEditor
                              idPrefix={`review-col-${vIdx}-${cIdx}-applicability`}
                              editedPath={`${cPrefix}.applicability`}
                              editedPaths={editedPaths}
                              applicability={colApp}
                              arms={arms}
                              cohorts={cohorts}
                              allowInherit
                              onChange={(nextApp) =>
                                onPatch((next) =>
                                  setScheduleCollectionApplicability(next, vIdx, cIdx, nextApp)
                                )
                              }
                            />
                          ) : null}

                          <div className="visit-editor-fields">
                            <div className="field-group">
                              <label
                                htmlFor={`review-col-${vIdx}-${cIdx}-tube`}
                                className="field-label"
                              >
                                Tube &amp; count{" "}
                                <EditedTag
                                  show={
                                    isPathEdited(`${cPrefix}.tubeCode`, editedPaths) ||
                                    isPathEdited(`${cPrefix}.tubesPerVisit`, editedPaths)
                                  }
                                />
                              </label>
                              <select
                                id={`review-col-${vIdx}-${cIdx}-tube`}
                                name={`review-col-${vIdx}-${cIdx}-tube`}
                                className="select-input"
                                value={readString(col, "tubeCode")}
                                onChange={(e) =>
                                  onPatch((next) =>
                                    isV2
                                      ? setScheduleCollectionField(
                                          next,
                                          vIdx,
                                          cIdx,
                                          "tubeCode",
                                          e.target.value
                                        )
                                      : setCollectionField(next, vIdx, cIdx, "tubeCode", e.target.value)
                                  )
                                }
                              >
                                {tubeOptions.every((opt) => opt.id !== readString(col, "tubeCode")) &&
                                readString(col, "tubeCode") ? (
                                  <option value={readString(col, "tubeCode")}>
                                    {readString(col, "tubeCode")} (not in tube types)
                                  </option>
                                ) : null}
                                {tubeOptions.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.id} — {opt.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <ReviewNumberField
                              id={`review-col-${vIdx}-${cIdx}-count`}
                              label="Tubes per visit"
                              value={readNumber(col, "tubesPerVisit")}
                              min={1}
                              max={20}
                              onCommit={(val) => {
                                if (val === undefined) return;
                                onPatch((next) =>
                                  isV2
                                    ? setScheduleCollectionField(
                                        next,
                                        vIdx,
                                        cIdx,
                                        "tubesPerVisit",
                                        val
                                      )
                                    : setCollectionField(next, vIdx, cIdx, "tubesPerVisit", val)
                                );
                              }}
                            />
                            <div className="field-group">
                              <label
                                htmlFor={`review-col-${vIdx}-${cIdx}-storage`}
                                className="field-label"
                              >
                                Storage{" "}
                                <EditedTag
                                  show={isPathEdited(`${cPrefix}.storageCondition`, editedPaths)}
                                />
                              </label>
                              <select
                                id={`review-col-${vIdx}-${cIdx}-storage`}
                                name={`review-col-${vIdx}-${cIdx}-storage`}
                                className="select-input"
                                value={storageValue}
                                onChange={(e) =>
                                  onPatch((next) =>
                                    isV2
                                      ? setScheduleCollectionField(
                                          next,
                                          vIdx,
                                          cIdx,
                                          "storageCondition",
                                          e.target.value
                                        )
                                      : setCollectionField(
                                          next,
                                          vIdx,
                                          cIdx,
                                          "storageCondition",
                                          e.target.value
                                        )
                                  )
                                }
                              >
                                {storageValue &&
                                !STORAGE_OPTIONS.includes(storageValue as StorageCondition) ? (
                                  <option value={storageValue}>{storageValue}</option>
                                ) : null}
                                {STORAGE_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {STORAGE_LABELS[opt]}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <ReviewNumberField
                              id={`review-col-${vIdx}-${cIdx}-stability`}
                              label="Stability (hours)"
                              value={readNumber(col, "stabilityHours")}
                              min={1}
                              max={87600}
                              onCommit={(val) => {
                                if (val === undefined) return;
                                onPatch((next) =>
                                  isV2
                                    ? setScheduleCollectionField(
                                        next,
                                        vIdx,
                                        cIdx,
                                        "stabilityHours",
                                        val
                                      )
                                    : setCollectionField(next, vIdx, cIdx, "stabilityHours", val)
                                );
                              }}
                            />
                            <div className="field-group">
                              <label
                                htmlFor={`review-col-${vIdx}-${cIdx}-routing`}
                                className="field-label"
                              >
                                Routing{" "}
                                <EditedTag
                                  show={isPathEdited(`${cPrefix}.routing`, editedPaths)}
                                />
                              </label>
                              <select
                                id={`review-col-${vIdx}-${cIdx}-routing`}
                                name={`review-col-${vIdx}-${cIdx}-routing`}
                                className="select-input"
                                value={mode}
                                onChange={(e) =>
                                  onPatch((next) =>
                                    isV2
                                      ? setScheduleCollectionRoutingMode(
                                          next,
                                          vIdx,
                                          cIdx,
                                          e.target.value === "split" ? "split" : "direct"
                                        )
                                      : setCollectionRoutingMode(
                                          next,
                                          vIdx,
                                          cIdx,
                                          e.target.value === "split" ? "split" : "direct"
                                        )
                                  )
                                }
                              >
                                <option value="direct">Direct to destination</option>
                                <option value="split">Split into aliquots</option>
                              </select>
                            </div>
                            {mode === "direct" ? (
                              <div className="field-group">
                                <label
                                  htmlFor={`review-col-${vIdx}-${cIdx}-dest`}
                                  className="field-label"
                                >
                                  Destination
                                </label>
                                <select
                                  id={`review-col-${vIdx}-${cIdx}-dest`}
                                  name={`review-col-${vIdx}-${cIdx}-dest`}
                                  className="select-input"
                                  value={readString(routing, "destinationId")}
                                  onChange={(e) =>
                                    onPatch((next) =>
                                      isV2
                                        ? setScheduleDirectDestination(
                                            next,
                                            vIdx,
                                            cIdx,
                                            e.target.value
                                          )
                                        : setDirectDestination(next, vIdx, cIdx, e.target.value)
                                    )
                                  }
                                >
                                  {destinations.every(
                                    (d) => d.id !== readString(routing, "destinationId")
                                  ) && readString(routing, "destinationId") ? (
                                    <option value={readString(routing, "destinationId")}>
                                      {readString(routing, "destinationId")} (unknown)
                                    </option>
                                  ) : null}
                                  {destinations.map((dest) => (
                                    <option key={dest.id} value={dest.id}>
                                      {dest.name} ({dest.id})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            ) : null}
                          </div>

                          {mode === "split" ? (
                            <div className="aliquot-block">
                              <div className="collection-editor-header">
                                <p className="collection-editor-heading">Aliquots</p>
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  disabled={
                                    isV2 ? aliquots.length >= 12 : !canAddAliquot(draft, vIdx, cIdx)
                                  }
                                  onClick={() =>
                                    onPatch((next) =>
                                      isV2
                                        ? addScheduleAliquot(next, vIdx, cIdx)
                                        : addAliquot(next, vIdx, cIdx)
                                    )
                                  }
                                >
                                  Add aliquot
                                </button>
                              </div>
                              <ul className="aliquot-editor-list">
                                {aliquots.map((aqRaw, aIdx) => {
                                  const aq = asRecord(aqRaw);
                                  const aPrefix = `${cPrefix}.routing.aliquots[${aIdx}]`;
                                  return (
                                    <li key={`aq-${vIdx}-${cIdx}-${aIdx}`} className="aliquot-editor-card">
                                      <div className="visit-editor-top">
                                        <span className="collection-editor-title">
                                          Aliquot {aIdx + 1}
                                        </span>
                                        <button
                                          type="button"
                                          className="btn btn-ghost"
                                          disabled={aliquots.length <= 2}
                                          onClick={() =>
                                            onPatch((next) =>
                                              isV2
                                                ? removeScheduleAliquot(next, vIdx, cIdx, aIdx)
                                                : removeAliquot(next, vIdx, cIdx, aIdx)
                                            )
                                          }
                                        >
                                          Remove aliquot
                                        </button>
                                      </div>
                                      <div className="visit-editor-fields">
                                        <div className="field-group">
                                          <label
                                            htmlFor={`review-aq-${vIdx}-${cIdx}-${aIdx}-id`}
                                            className="field-label"
                                          >
                                            Id{" "}
                                            <EditedTag
                                              show={isPathEdited(`${aPrefix}.id`, editedPaths)}
                                            />
                                          </label>
                                          <input
                                            id={`review-aq-${vIdx}-${cIdx}-${aIdx}-id`}
                                            name={`review-aq-${vIdx}-${cIdx}-${aIdx}-id`}
                                            className="text-input"
                                            value={readString(aq, "id")}
                                            spellCheck={false}
                                            autoComplete="off"
                                            translate="no"
                                            onChange={(e) =>
                                              onPatch((next) =>
                                                (isV2 ? setScheduleAliquotField : setAliquotField)(
                                                  next,
                                                  vIdx,
                                                  cIdx,
                                                  aIdx,
                                                  "id",
                                                  e.target.value
                                                )
                                              )
                                            }
                                          />
                                        </div>
                                        <div className="field-group">
                                          <label
                                            htmlFor={`review-aq-${vIdx}-${cIdx}-${aIdx}-label`}
                                            className="field-label"
                                          >
                                            Label
                                          </label>
                                          <input
                                            id={`review-aq-${vIdx}-${cIdx}-${aIdx}-label`}
                                            name={`review-aq-${vIdx}-${cIdx}-${aIdx}-label`}
                                            className="text-input"
                                            value={readString(aq, "label")}
                                            autoComplete="off"
                                            onChange={(e) =>
                                              onPatch((next) =>
                                                (isV2 ? setScheduleAliquotField : setAliquotField)(
                                                  next,
                                                  vIdx,
                                                  cIdx,
                                                  aIdx,
                                                  "label",
                                                  e.target.value
                                                )
                                              )
                                            }
                                          />
                                        </div>
                                        <div className="field-group">
                                          <label
                                            htmlFor={`review-aq-${vIdx}-${cIdx}-${aIdx}-dest`}
                                            className="field-label"
                                          >
                                            Destination
                                          </label>
                                          <select
                                            id={`review-aq-${vIdx}-${cIdx}-${aIdx}-dest`}
                                            name={`review-aq-${vIdx}-${cIdx}-${aIdx}-dest`}
                                            className="select-input"
                                            value={readString(aq, "destinationId")}
                                            onChange={(e) =>
                                              onPatch((next) =>
                                                (isV2 ? setScheduleAliquotField : setAliquotField)(
                                                  next,
                                                  vIdx,
                                                  cIdx,
                                                  aIdx,
                                                  "destinationId",
                                                  e.target.value
                                                )
                                              )
                                            }
                                          >
                                            {destinations.map((dest) => (
                                              <option key={dest.id} value={dest.id}>
                                                {dest.name} ({dest.id})
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                        <ReviewNumberField
                                          id={`review-aq-${vIdx}-${cIdx}-${aIdx}-vol`}
                                          label="Volume (mL, optional)"
                                          value={readNumber(aq, "volumeMl")}
                                          min={0.1}
                                          max={500}
                                          integer={false}
                                          optional
                                          onCommit={(val) =>
                                            onPatch((next) =>
                                              (isV2 ? setScheduleAliquotField : setAliquotField)(
                                                next,
                                                vIdx,
                                                cIdx,
                                                aIdx,
                                                "volumeMl",
                                                val
                                              )
                                            )
                                          }
                                        />
                                        <div className="field-group">
                                          <label
                                            htmlFor={`review-aq-${vIdx}-${cIdx}-${aIdx}-storage`}
                                            className="field-label"
                                          >
                                            Storage override
                                          </label>
                                          <select
                                            id={`review-aq-${vIdx}-${cIdx}-${aIdx}-storage`}
                                            name={`review-aq-${vIdx}-${cIdx}-${aIdx}-storage`}
                                            className="select-input"
                                            value={readString(aq, "storageOverride")}
                                            onChange={(e) =>
                                              onPatch((next) =>
                                                (isV2 ? setScheduleAliquotField : setAliquotField)(
                                                  next,
                                                  vIdx,
                                                  cIdx,
                                                  aIdx,
                                                  "storageOverride",
                                                  e.target.value
                                                    ? e.target.value
                                                    : undefined
                                                )
                                              )
                                            }
                                          >
                                            <option value="">Same as parent tube</option>
                                            {STORAGE_OPTIONS.map((opt) => (
                                              <option key={opt} value={opt}>
                                                {STORAGE_LABELS[opt]}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                        <ReviewNumberField
                                          id={`review-aq-${vIdx}-${cIdx}-${aIdx}-stab`}
                                          label="Stability override (hours, optional)"
                                          value={readNumber(aq, "stabilityHoursOverride")}
                                          min={1}
                                          max={87600}
                                          optional
                                          onCommit={(val) =>
                                            onPatch((next) =>
                                              (isV2 ? setScheduleAliquotField : setAliquotField)(
                                                next,
                                                vIdx,
                                                cIdx,
                                                aIdx,
                                                "stabilityHoursOverride",
                                                val
                                              )
                                            )
                                          }
                                        />
                                      </div>
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
