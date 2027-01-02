import { useEffect, useMemo, useRef, useState } from "react";
import { diffStudyValues, isPathEdited } from "../study/diffStudy";
import type { StudyExtractionResult, UncertainField } from "../study/extraction";
import {
  countOpenFlags,
  fieldElementIdFromPath,
  flagEditorTarget,
  flagKey,
  resolveFlagStatus,
  tubeTypeIndexFromPath,
  visitIndexFromPath,
  type FlagStatus,
} from "../study/flagHandling";
import { asStudyPlanV1, parseStudyJsonText } from "../study/parseStudy";
import { applyDraftUpdate, isDraftRecord, parseDraftRecord } from "../study/reviewDraft";
import {
  computePopulationDiagnostics,
  isV2Draft,
  removeUnresolvedRule,
  unresolvedRuleList,
} from "../study/reviewDraftV2";
import type { UnresolvedRule } from "../study/schemaV2";
import type { EnrollmentParams, StudyPlan, StudyValidationError } from "../study/types";
import { ExtractedPlanEditor } from "./ExtractedPlanEditor";
import { PopulationReviewEditor } from "./PopulationReviewEditor";

interface ExtractionReviewPanelProps {
  extraction: StudyExtractionResult;
  enrollment: EnrollmentParams;
  onBackToSetup: () => void;
  onApproveStudy: (study: StudyPlan, editedPaths: string[]) => void;
}

function mergeEnrollmentIntoDraft(draft: unknown, enrollment: EnrollmentParams): unknown {
  if (typeof draft === "object" && draft !== null && !Array.isArray(draft)) {
    return {
      ...(draft as Record<string, unknown>),
      defaultEnrollment: { ...enrollment },
    };
  }
  return draft;
}

function tryParseRawJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function flagStatusLabel(status: FlagStatus, severity: UncertainField["severity"]): string {
  if (status === "corrected") return "Corrected";
  if (status === "accepted") return "Accepted as extracted";
  return severity === "missing" ? "Missing — verify" : "Uncertain — verify";
}

export function ExtractionReviewPanel({
  extraction,
  enrollment,
  onBackToSetup,
  onApproveStudy,
}: ExtractionReviewPanelProps) {
  const initialDraftObj = useMemo(
    () => mergeEnrollmentIntoDraft(extraction.studyDraft, enrollment),
    [extraction.studyDraft, enrollment]
  );

  const initialText = useMemo(
    () => JSON.stringify(initialDraftObj, null, 2),
    [initialDraftObj]
  );

  const [draftText, setDraftText] = useState<string>(initialText);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [acceptedFlagKeys, setAcceptedFlagKeys] = useState<Set<string>>(() => new Set());
  const [v2Approved, setV2Approved] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [highlightVisitIndex, setHighlightVisitIndex] = useState<number | null>(null);
  const [highlightTubeIndex, setHighlightTubeIndex] = useState<number | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const discardConfirmRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDraftText(initialText);
    setSubmitAttempted(false);
    setAcceptedFlagKeys(new Set());
    setV2Approved(false);
    setShowDiscardConfirm(false);
    setHighlightVisitIndex(null);
    setHighlightTubeIndex(null);
  }, [initialText]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (showDiscardConfirm && discardConfirmRef.current) {
      discardConfirmRef.current.scrollIntoView({
        behavior: prefersReducedMotion() ? "auto" : "smooth",
        block: "center",
      });
      discardConfirmRef.current.focus();
    }
  }, [showDiscardConfirm]);

  const rawParsed = useMemo(() => tryParseRawJson(draftText), [draftText]);
  const editedPaths = useMemo(() => {
    if (!rawParsed.ok) {
      return draftText.trim() !== initialText.trim() ? ["$"] : [];
    }
    return diffStudyValues(initialDraftObj, rawParsed.value);
  }, [rawParsed, initialDraftObj, draftText, initialText]);

  const isEditedByUser = editedPaths.length > 0;
  const parsedAny = useMemo(() => parseStudyJsonText(draftText), [draftText]);
  const parsed = useMemo(() => asStudyPlanV1(parsedAny), [parsedAny]);
  const v2Parsed = parsedAny.ok && parsedAny.schemaVersion === 2 ? parsedAny.study : null;
  const validationErrors: StudyValidationError[] = parsedAny.ok ? [] : parsedAny.errors;
  const draftRecord = useMemo(() => {
    if (rawParsed.ok && isDraftRecord(rawParsed.value)) return rawParsed.value;
    return parseDraftRecord(draftText);
  }, [rawParsed, draftText]);
  const isV2 = Boolean(draftRecord && isV2Draft(draftRecord)) || v2Parsed !== null;

  const populationDiagnostics = useMemo(() => {
    if (!isV2 || !draftRecord) return null;
    return computePopulationDiagnostics(draftRecord, parsedAny);
  }, [isV2, draftRecord, parsedAny]);

  const unresolvedRules: UnresolvedRule[] = useMemo(() => {
    if (!isV2) return [];
    if (v2Parsed) return v2Parsed.unresolvedRules;
    if (!draftRecord) return [];
    const raw = unresolvedRuleList(draftRecord) ?? [];
    return raw.filter(
      (item): item is UnresolvedRule =>
        isDraftRecord(item) &&
        typeof item.ruleId === "string" &&
        typeof item.reason === "string" &&
        typeof item.message === "string"
    );
  }, [isV2, v2Parsed, draftRecord]);

  const handleDraftChange = (nextText: string) => {
    setDraftText(nextText);
    setV2Approved(false);
  };

  const handlePatch = (updater: (draft: Record<string, unknown>) => void) => {
    const next = applyDraftUpdate(draftText, updater);
    if (next) {
      setDraftText(next);
      setV2Approved(false);
    }
  };

  const currentDraft = rawParsed.ok ? rawParsed.value : undefined;
  const openFlagCount = countOpenFlags(
    extraction.uncertainFields,
    editedPaths,
    acceptedFlagKeys,
    initialDraftObj,
    currentDraft
  );
  const hasFlags = extraction.uncertainFields.length > 0;
  const canApproveV1 = parsed.ok && openFlagCount === 0;
  const canApproveV2 =
    Boolean(v2Parsed) &&
    openFlagCount === 0 &&
    unresolvedRules.length === 0 &&
    Boolean(populationDiagnostics?.isAllocationBalanced);

  const handleRequestBack = () => {
    if (isEditedByUser) {
      setShowDiscardConfirm(true);
      return;
    }
    onBackToSetup();
  };

  const handleApprove = () => {
    setSubmitAttempted(true);
    if (!parsed.ok || !canApproveV1) return;
    onApproveStudy(parsed.study, editedPaths);
  };

  const handleApproveV2 = () => {
    setSubmitAttempted(true);
    if (!canApproveV2) return;
    setV2Approved(true);
  };

  const handleDownloadV2Json = () => {
    const blob = new Blob([draftText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const code =
      typeof draftRecord?.studyCode === "string" && draftRecord.studyCode.trim()
        ? draftRecord.studyCode.trim()
        : "study-v2";
    a.href = url;
    a.download = `${code}-reviewed-v2.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const acceptFlag = (key: string) => {
    setAcceptedFlagKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const undoAcceptFlag = (key: string) => {
    setAcceptedFlagKeys((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };

  const acceptRemainingFlags = () => {
    setAcceptedFlagKeys((prev) => {
      const next = new Set(prev);
      for (const flag of extraction.uncertainFields) {
        if (resolveFlagStatus(flag, editedPaths, next, initialDraftObj, currentDraft) === "open") {
          next.add(flagKey(flag));
        }
      }
      return next;
    });
  };

  const jumpToFlagField = (flag: UncertainField) => {
    const target = flagEditorTarget(flag.path);
    const visitIndex = visitIndexFromPath(flag.path);
    const tubeIndex = tubeTypeIndexFromPath(flag.path);
    setHighlightVisitIndex(target === "visits" ? visitIndex : null);
    setHighlightTubeIndex(target === "tubeTypes" ? tubeIndex : null);

    const id =
      fieldElementIdFromPath(flag.path) ??
      (target === "populations"
        ? "review-populations"
        : target === "unresolved"
          ? "review-unresolved"
          : target === "visits"
            ? visitIndex !== null
              ? `review-visit-${visitIndex}`
              : "review-visits"
            : target === "tubeTypes"
              ? tubeIndex !== null
                ? `review-tube-${tubeIndex}`
                : "review-tube-types"
              : "review-json-textarea");

    window.requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (!el) return;
      el.scrollIntoView({
        behavior: prefersReducedMotion() ? "auto" : "smooth",
        block: "start",
      });
      const focusable =
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement
          ? el
          : el.querySelector<HTMLElement>("input, select, textarea");
      focusable?.focus();
    });
  };

  return (
    <div className="review-stage">
      <div className="stage-stepper" aria-label="Workflow steps">
        <span className="step-pill">1. Upload &amp; enrollment setup</span>
        <span className="step-sep" aria-hidden="true">
          →
        </span>
        <span className="step-pill is-current">Review extracted plan</span>
        <span className="step-sep" aria-hidden="true">
          →
        </span>
        <span className="step-pill">2. Interactive simulator</span>
      </div>

      <section className="card" aria-labelledby="review-heading">
        <div className="card-header">
          <div>
            <div className="brand-title-row">
              <h2 id="review-heading" ref={headingRef} tabIndex={-1} className="card-title">
                Review and correct extracted study plan
              </h2>
              {extraction.isMockedDemo ? (
                <span className="badge badge-neutral">Mocked demo extraction</span>
              ) : (
                <span className="badge badge-accent">AI extraction draft</span>
              )}
              {isEditedByUser ? (
                <span className="badge badge-edited" aria-live="polite">
                  Edited by user ({editedPaths.length} field{editedPaths.length === 1 ? "" : "s"})
                </span>
              ) : null}
            </div>
            <p className="card-subtitle">
              Source: <strong>{extraction.sourceLabel}</strong>
              {extraction.sourcePageCount ? ` (${extraction.sourcePageCount} pages detected)` : ""}.
              Handle flagged fields, edit visits or tube types if extraction was wrong, then approve
              to run the simulator.
            </p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={handleRequestBack}>
            ← Back to setup
          </button>
        </div>

        {showDiscardConfirm ? (
          <div
            ref={discardConfirmRef}
            tabIndex={-1}
            className="confirm-discard-bar"
            role="alertdialog"
            aria-label="Discard unsaved edits"
          >
            <p className="confirm-discard-text">
              You have unsaved edits to this extraction. Returning to setup will discard your
              changes and clear the selected lab manual.
            </p>
            <div className="confirm-discard-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowDiscardConfirm(false)}
              >
                Keep editing
              </button>
              <button type="button" className="btn btn-primary" onClick={onBackToSetup}>
                Discard &amp; go back
              </button>
            </div>
          </div>
        ) : null}

        {isEditedByUser ? (
          <div className="edited-fields-summary" role="status" aria-live="polite">
            <strong>Edited values ({editedPaths.length}):</strong>
            <div className="edited-fields-chips">
              {editedPaths.slice(0, 12).map((p) => (
                <code key={p} className="edited-field-chip mono-id" translate="no">
                  {p}
                </code>
              ))}
              {editedPaths.length > 12 ? (
                <span className="edited-field-more">+{editedPaths.length - 12} more</span>
              ) : null}
            </div>
          </div>
        ) : null}

        {extraction.warnings.length > 0 ? (
          <div className="ai-roadmap-note" role="note">
            {extraction.warnings.join(" ")}
          </div>
        ) : null}

        {hasFlags ? (
          <div className="review-section">
            <h3 className="review-subheading">
              Flagged missing or uncertain fields ({extraction.uncertainFields.length})
            </h3>
            <p className="field-hint" aria-live="polite">
              {openFlagCount === 0
                ? "All flagged items are accepted or corrected."
                : `${openFlagCount} remaining. Accept the extraction as-is, or edit the field.`}
            </p>
            <ul className="flag-list">
              {extraction.uncertainFields.map((flag, idx) => {
                const key = flagKey(flag);
                const status = resolveFlagStatus(
                  flag,
                  editedPaths,
                  acceptedFlagKeys,
                  initialDraftObj,
                  currentDraft
                );
                const statusClass =
                  status === "corrected"
                    ? "status-usable"
                    : status === "accepted"
                      ? "status-ok"
                      : flag.severity === "missing"
                        ? "status-lost"
                        : "status-warn";
                return (
                  <li
                    key={`${key}-${idx}`}
                    className={`flag-card${status === "corrected" ? " is-corrected" : ""}${
                      status === "accepted" ? " is-accepted" : ""
                    }`}
                  >
                    <div className="flag-card-top">
                      <code className="mono-id" translate="no">
                        {flag.path}
                      </code>
                      <span className={`status-chip ${statusClass}`}>{flagStatusLabel(status, flag.severity)}</span>
                    </div>
                    <p className="flag-reason">{flag.reason}</p>
                    <p className="flag-action">Suggested action: {flag.suggestedAction}</p>
                    <div className="flag-card-actions">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => jumpToFlagField(flag)}
                      >
                        {flagEditorTarget(flag.path) === "json" ? "Edit in JSON" : "Edit this field"}
                      </button>
                      {status === "accepted" ? (
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => undoAcceptFlag(key)}
                        >
                          Undo accept
                        </button>
                      ) : status === "open" ? (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => acceptFlag(key)}
                        >
                          Accept as extracted
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <div className="review-section">
          <h3 className="review-subheading">
            Source citations ({extraction.citations.length})
            {isEditedByUser ? (
              <span className="citation-ref-note">
                {" "}
                · Original extraction citations (for reference — edited values marked below)
              </span>
            ) : null}
          </h3>
          {extraction.citations.length === 0 ? (
            <div className="loss-callout" role="alert">
              No source citations were returned for this extraction. Manually verify visits,
              tube types, storage conditions, and routing against the source lab manual before
              approving.
            </div>
          ) : (
            <ul className="citation-list">
              {extraction.citations.map((cit, idx) => {
                const citEdited = isPathEdited(cit.path, editedPaths);
                return (
                  <li key={`${cit.path}-${idx}`} className="citation-card">
                    <div className="citation-top">
                      {cit.pageStatus === "valid" && cit.page !== null ? (
                        <span className="badge badge-neutral">Page {cit.page}</span>
                      ) : cit.pageStatus === "valid" && cit.page === null ? (
                        <span className="badge badge-neutral">Excerpt</span>
                      ) : cit.pageStatus === "out_of_range" && cit.page !== null ? (
                        <span className="badge badge-warn">
                          Page {cit.page} (exceeds {extraction.sourcePageCount}-page PDF)
                        </span>
                      ) : cit.pageStatus === "unverified_page_count" && cit.page !== null ? (
                        <span className="badge badge-warn">
                          Page {cit.page} (page count unverified)
                        </span>
                      ) : (
                        <span className="badge badge-warn">
                          Invalid page{cit.rawPage ? ` (${cit.rawPage})` : ""}
                        </span>
                      )}
                      {citEdited ? <span className="badge badge-edited">Edited</span> : null}
                      <code className="mono-id" translate="no">
                        {cit.path}
                      </code>
                    </div>
                    <p className="citation-excerpt">“{cit.excerpt}”</p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {isV2 && unresolvedRules.length > 0 ? (
          <div id="review-unresolved" className="review-section">
            <h3 className="review-subheading">
              Unresolved population &amp; applicability conditions ({unresolvedRules.length})
            </h3>
            <p className="field-hint">
              These extracted statements could not be safely resolved and are excluded from being
              treated as shared. Fix the condition in the schedule or population editors, or resolve
              and remove authored items below before approving.
            </p>
            <ul className="flag-list">
              {unresolvedRules.map((rule, idx) => {
                const authoredList = draftRecord ? unresolvedRuleList(draftRecord) ?? [] : [];
                const authoredIdx = authoredList.findIndex(
                  (item) =>
                    isDraftRecord(item) &&
                    item.ruleId === rule.ruleId &&
                    item.reason === rule.reason &&
                    item.message === rule.message
                );
                return (
                  <li
                    key={`${rule.ruleId}-${rule.reason}-${idx}`}
                    id={`review-unresolved-${idx}`}
                    className="flag-card"
                  >
                    <div className="flag-card-top">
                      <code className="mono-id" translate="no">
                        {rule.ruleId}
                      </code>
                      <span className="status-chip status-warn">{rule.reason}</span>
                    </div>
                    <p className="flag-reason">{rule.message}</p>
                    {rule.citation ? (
                      <p className="citation-excerpt">
                        {rule.citation.page ? `Page ${rule.citation.page}: ` : ""}“
                        {rule.citation.excerpt}”
                      </p>
                    ) : null}
                    {authoredIdx >= 0 ? (
                      <div className="flag-card-actions">
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() =>
                            handlePatch((next) => removeUnresolvedRule(next, authoredIdx))
                          }
                        >
                          Mark resolved &amp; remove
                        </button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        {isV2 && draftRecord && populationDiagnostics ? (
          <PopulationReviewEditor
            draft={draftRecord}
            editedPaths={editedPaths}
            diagnostics={populationDiagnostics}
            onPatch={handlePatch}
          />
        ) : null}

        {draftRecord ? (
          <ExtractedPlanEditor
            draft={draftRecord}
            editedPaths={editedPaths}
            highlightVisitIndex={highlightVisitIndex}
            highlightTubeIndex={highlightTubeIndex}
            onPatch={handlePatch}
          />
        ) : (
          <div className="review-section">
            <h3 className="review-subheading">Edit extracted visits</h3>
            <div className="loss-callout" role="alert">
              Visit and tube editors are hidden while the study JSON cannot be parsed. Fix the JSON
              below to restore structured editing.
            </div>
          </div>
        )}

        <div className="review-section">
          <div className="review-editor-header">
            <label htmlFor="review-json-textarea" className="review-subheading">
              Edit extracted study JSON (validated live via shared study schema)
            </label>
            <span
              className={`status-chip ${
                validationErrors.length === 0 ? "status-usable" : "status-lost"
              }`}
            >
              {validationErrors.length === 0
                ? isEditedByUser
                  ? `Schema valid${isV2 ? " (v2)" : ""} (${editedPaths.length} edited)`
                  : `Schema valid${isV2 ? " (v2)" : ""}`
                : `${validationErrors.length} validation error${validationErrors.length === 1 ? "" : "s"}`}
            </span>
          </div>

          <div aria-live="polite">
            {validationErrors.length > 0 ? (
              <ul className="error-list">
                {validationErrors.slice(0, 10).map((err, idx) => (
                  <li key={`${err.path}-${idx}`}>
                    <code translate="no">{err.path}</code>: {err.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <textarea
            id="review-json-textarea"
            className="json-textarea"
            value={draftText}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => handleDraftChange(e.target.value)}
            rows={14}
          />
        </div>

        {hasFlags && openFlagCount > 0 ? (
          <div className="approve-ack-box" role="note">
            <p className="approve-ack-warning">
              <strong>
                {openFlagCount} flagged item{openFlagCount === 1 ? "" : "s"} still need a decision:
              </strong>{" "}
              accept each as extracted, or edit the field in the population, visit, tube, or JSON
              editors.
            </p>
            <button type="button" className="btn btn-secondary" onClick={acceptRemainingFlags}>
              Accept remaining flags
            </button>
          </div>
        ) : null}

        {isV2 && v2Approved ? (
          <div className="v2-approved-banner" role="status" aria-live="polite">
            <div>
              <strong>Reviewed StudyPlan v2 approved</strong>
              <p className="field-hint">
                Populations, allocations, and applicability rules are verified. Multi-arm simulation
                is scheduled for M8-5; download the reviewed JSON to keep this approved plan.
              </p>
            </div>
            <button type="button" className="btn btn-secondary" onClick={handleDownloadV2Json}>
              Download approved v2 JSON
            </button>
          </div>
        ) : null}

        <div className="review-footer">
          <p className="field-hint">
            {isV2
              ? !v2Parsed
                ? "Resolve the schema validation errors above before approving this v2 plan."
                : openFlagCount > 0
                  ? "Handle the flagged items above to enable approval."
                  : unresolvedRules.length > 0
                    ? "Resolve all unresolved population or applicability conditions before approving."
                    : !populationDiagnostics?.isAllocationBalanced
                      ? "Reconcile enrollment allocations to match the target total before approving."
                      : "This StudyPlan v2 draft is ready for approval. The current simulator runs schemaVersion 1 only (multi-arm engine: M8-5)."
              : submitAttempted && !parsed.ok
                ? "Resolve the schema validation errors above before running the simulation."
                : hasFlags && openFlagCount > 0
                  ? "Handle the flagged items above to enable approval."
                  : "Simulation results are only finalized after you approve this reviewed study plan."}
          </p>
          <div className="modal-footer-actions">
            <button type="button" className="btn btn-ghost" onClick={handleRequestBack}>
              Cancel
            </button>
            {isV2 ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!canApproveV2 || v2Approved}
                onClick={handleApproveV2}
              >
                {v2Approved ? "Approved (v2)" : "Approve reviewed v2 plan"}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!canApproveV1}
                onClick={handleApprove}
              >
                Approve &amp; open simulator
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
