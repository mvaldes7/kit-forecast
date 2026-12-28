import { useEffect, useMemo, useRef, useState } from "react";
import { diffStudyValues, isPathEdited } from "../study/diffStudy";
import type { StudyExtractionResult } from "../study/extraction";
import { parseStudyJsonText } from "../study/parseStudy";
import {
  STORAGE_LABELS,
  type EnrollmentParams,
  type StudyPlan,
  type StudyValidationError,
} from "../study/types";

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
  const [acknowledgeFlags, setAcknowledgeFlags] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const discardConfirmRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDraftText(initialText);
    setSubmitAttempted(false);
    setAcknowledgeFlags(false);
    setShowDiscardConfirm(false);
  }, [initialText]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Scroll discard confirmation into view and move focus when triggered (e.g. from bottom Cancel button)
  useEffect(() => {
    if (showDiscardConfirm && discardConfirmRef.current) {
      discardConfirmRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
      discardConfirmRef.current.focus();
    }
  }, [showDiscardConfirm]);

  const rawParsed = useMemo(() => tryParseRawJson(draftText), [draftText]);
  const editedPaths = useMemo(() => {
    if (!rawParsed.ok) {
      // Unparseable JSON differs from the initial JSON if non-whitespace text changed
      return draftText.trim() !== initialText.trim() ? ["$"] : [];
    }
    return diffStudyValues(initialDraftObj, rawParsed.value);
  }, [rawParsed, initialDraftObj, draftText, initialText]);

  const isEditedByUser = editedPaths.length > 0;
  const parsed = useMemo(() => parseStudyJsonText(draftText), [draftText]);
  const validationErrors: StudyValidationError[] = parsed.ok ? [] : parsed.errors;
  // Never display a stale previous valid preview when current edited JSON is invalid
  const previewStudy: StudyPlan | null = parsed.ok ? parsed.study : null;

  const handleDraftChange = (nextText: string) => {
    const prevRaw = tryParseRawJson(draftText);
    const nextRaw = tryParseRawJson(nextText);
    const prevFp = prevRaw.ok ? JSON.stringify(prevRaw.value) : draftText;
    const nextFp = nextRaw.ok ? JSON.stringify(nextRaw.value) : nextText;
    setDraftText(nextText);
    if (prevFp !== nextFp) {
      setAcknowledgeFlags(false);
    }
  };

  const hasUnresolvedFlags = extraction.uncertainFields.length > 0;
  const canApprove = parsed.ok && (!hasUnresolvedFlags || acknowledgeFlags);

  const handleRequestBack = () => {
    if (isEditedByUser) {
      setShowDiscardConfirm(true);
      return;
    }
    onBackToSetup();
  };

  const handleApprove = () => {
    setSubmitAttempted(true);
    if (!parsed.ok || !canApprove) return;
    onApproveStudy(parsed.study, editedPaths);
  };

  return (
    <div className="review-stage">
      <div className="stage-stepper" aria-label="Workflow steps">
        <span className="step-pill">1. Upload &amp; enrollment setup</span>
        <span className="step-sep" aria-hidden="true">→</span>
        <span className="step-pill is-current">Review extracted plan</span>
        <span className="step-sep" aria-hidden="true">→</span>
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
              {extraction.sourcePageCount ? ` (${extraction.sourcePageCount} pages detected)` : ""}.{" "}
              Check source citations and flagged fields below, edit the JSON if needed, then approve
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

        {extraction.uncertainFields.length > 0 ? (
          <div className="review-section">
            <h3 className="review-subheading">
              Flagged missing or uncertain fields ({extraction.uncertainFields.length})
            </h3>
            <ul className="flag-list">
              {extraction.uncertainFields.map((flag, idx) => (
                <li key={`${flag.path}-${idx}`} className="flag-card">
                  <div className="flag-card-top">
                    <code className="mono-id" translate="no">
                      {flag.path}
                    </code>
                    <span
                      className={`status-chip ${
                        flag.severity === "missing" ? "status-lost" : "status-warn"
                      }`}
                    >
                      {flag.severity === "missing" ? "Missing — verify" : "Uncertain — verify"}
                    </span>
                    {isPathEdited(flag.path, editedPaths) ? (
                      <span className="badge badge-edited">Edited</span>
                    ) : null}
                  </div>
                  <p className="flag-reason">{flag.reason}</p>
                  <p className="flag-action">Suggested action: {flag.suggestedAction}</p>
                </li>
              ))}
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
              tube types, storage conditions, and routing against the source lab manual before approving.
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

        <div className="review-section">
          <h3 className="review-subheading">Extracted schedule preview</h3>
          {previewStudy ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Visit</th>
                    <th scope="col" className="num-col">Day offset</th>
                    <th scope="col">Tube &amp; count</th>
                    <th scope="col">Storage &amp; stability</th>
                    <th scope="col">Routing</th>
                  </tr>
                </thead>
                <tbody>
                  {previewStudy.visits.flatMap((visit, vIdx) =>
                    visit.collections.map((col, cIdx) => {
                      const vPrefix = `visits[${vIdx}]`;
                      const cPrefix = `${vPrefix}.collections[${cIdx}]`;
                      const nameEdited =
                        isPathEdited(`${vPrefix}.name`, editedPaths) ||
                        isPathEdited(`${vPrefix}.id`, editedPaths);
                      const dayEdited = isPathEdited(`${vPrefix}.dayOffset`, editedPaths);
                      const tubeEdited =
                        isPathEdited(`${cPrefix}.tubeCode`, editedPaths) ||
                        isPathEdited(`${cPrefix}.tubesPerVisit`, editedPaths);
                      const storageEdited =
                        isPathEdited(`${cPrefix}.storageCondition`, editedPaths) ||
                        isPathEdited(`${cPrefix}.stabilityHours`, editedPaths);
                      const routingEdited = isPathEdited(`${cPrefix}.routing`, editedPaths);

                      return (
                        <tr key={`${visit.id}-${col.tubeCode}-${cIdx}`}>
                          <td>
                            <strong>{visit.name}</strong>{" "}
                            <span className="mono-id">({visit.id})</span>
                            {nameEdited ? <span className="inline-edited-tag">Edited</span> : null}
                          </td>
                          <td className="num-col tabular-nums">
                            Day {visit.dayOffset}
                            {dayEdited ? <span className="inline-edited-tag">Edited</span> : null}
                          </td>
                          <td>
                            <span translate="no">{col.tubeCode}</span> × {col.tubesPerVisit}
                            {tubeEdited ? <span className="inline-edited-tag">Edited</span> : null}
                          </td>
                          <td>
                            {STORAGE_LABELS[col.storageCondition]} · {col.stabilityHours} h
                            {storageEdited ? <span className="inline-edited-tag">Edited</span> : null}
                          </td>
                          <td>
                            {col.routing.mode === "direct"
                              ? `Direct → ${col.routing.destinationId}`
                              : `Split into ${col.routing.aliquots.length} aliquots (${col.routing.aliquots
                                  .map((a) => a.destinationId)
                                  .join(", ")})`}
                            {routingEdited ? <span className="inline-edited-tag">Edited</span> : null}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="loss-callout" role="alert">
              Schedule preview is hidden while the study JSON has validation errors. Fix the issues
              below to refresh the preview and enable approval.
            </div>
          )}
        </div>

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
                  ? `Schema valid (${editedPaths.length} edited)`
                  : "Schema valid"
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
            onChange={(e) => handleDraftChange(e.target.value)}
            rows={14}
          />
        </div>

        {hasUnresolvedFlags ? (
          <div className="approve-ack-box" role="note">
            <p className="approve-ack-warning">
              <strong>
                {extraction.uncertainFields.length} flagged item
                {extraction.uncertainFields.length === 1 ? "" : "s"} need verification:
              </strong>{" "}
              confirm you have reviewed the flagged fields and citations above before approving.
            </p>
            <label className="approve-ack-label">
              <input
                type="checkbox"
                checked={acknowledgeFlags}
                onChange={(e) => setAcknowledgeFlags(e.target.checked)}
              />
              <span>
                I reviewed the unresolved flags and warnings and want to approve this study.
              </span>
            </label>
          </div>
        ) : null}

        <div className="review-footer">
          <p className="field-hint">
            {submitAttempted && !parsed.ok
              ? "Resolve the schema validation errors above before running the simulation."
              : hasUnresolvedFlags && !acknowledgeFlags
                ? "Acknowledge the flagged items above to enable approval."
                : "Simulation results are only finalized after you approve this reviewed study plan."}
          </p>
          <div className="modal-footer-actions">
            <button type="button" className="btn btn-ghost" onClick={handleRequestBack}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canApprove}
              onClick={handleApprove}
            >
              Approve &amp; open simulator
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
