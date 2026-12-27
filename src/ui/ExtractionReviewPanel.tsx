import { useMemo, useState } from "react";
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
  onApproveStudy: (study: StudyPlan) => void;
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

export function ExtractionReviewPanel({
  extraction,
  enrollment,
  onBackToSetup,
  onApproveStudy,
}: ExtractionReviewPanelProps) {
  const initialText = useMemo(
    () => JSON.stringify(mergeEnrollmentIntoDraft(extraction.studyDraft, enrollment), null, 2),
    [extraction.studyDraft, enrollment]
  );

  const [draftText, setDraftText] = useState<string>(initialText);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const parsed = useMemo(() => parseStudyJsonText(draftText), [draftText]);
  const validationErrors: StudyValidationError[] = parsed.ok ? [] : parsed.errors;
  const previewStudy: StudyPlan | null = parsed.ok ? parsed.study : extraction.validStudy;

  const handleApprove = () => {
    setSubmitAttempted(true);
    if (!parsed.ok) return;
    onApproveStudy(parsed.study);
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
              <h2 id="review-heading" className="card-title">
                Review and correct extracted study plan
              </h2>
              {extraction.isMockedDemo ? (
                <span className="badge badge-neutral">Mocked demo extraction</span>
              ) : (
                <span className="badge badge-accent">AI extraction draft</span>
              )}
            </div>
            <p className="card-subtitle">
              Source: <strong>{extraction.sourceLabel}</strong>. Check page citations and flagged
              fields below, edit the JSON if needed, then approve to run the simulator.
            </p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onBackToSetup}>
            ← Back to setup
          </button>
        </div>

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
                  </div>
                  <p className="flag-reason">{flag.reason}</p>
                  <p className="flag-action">Suggested action: {flag.suggestedAction}</p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {extraction.citations.length > 0 ? (
          <div className="review-section">
            <h3 className="review-subheading">
              Source page citations ({extraction.citations.length})
            </h3>
            <ul className="citation-list">
              {extraction.citations.map((cit, idx) => (
                <li key={`${cit.path}-${idx}`} className="citation-card">
                  <div className="citation-top">
                    <span className="badge badge-neutral">Page {cit.page}</span>
                    <code className="mono-id" translate="no">
                      {cit.path}
                    </code>
                  </div>
                  <p className="citation-excerpt">“{cit.excerpt}”</p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {previewStudy ? (
          <div className="review-section">
            <h3 className="review-subheading">Extracted schedule preview</h3>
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
                  {previewStudy.visits.flatMap((visit) =>
                    visit.collections.map((col, cIdx) => (
                      <tr key={`${visit.id}-${col.tubeCode}-${cIdx}`}>
                        <td>
                          <strong>{visit.name}</strong>{" "}
                          <span className="mono-id">({visit.id})</span>
                        </td>
                        <td className="num-col tabular-nums">Day {visit.dayOffset}</td>
                        <td>
                          <span translate="no">{col.tubeCode}</span> × {col.tubesPerVisit}
                        </td>
                        <td>
                          {STORAGE_LABELS[col.storageCondition]} · {col.stabilityHours} h
                        </td>
                        <td>
                          {col.routing.mode === "direct"
                            ? `Direct → ${col.routing.destinationId}`
                            : `Split into ${col.routing.aliquots.length} aliquots (${col.routing.aliquots
                                .map((a) => a.destinationId)
                                .join(", ")})`}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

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
                ? "Schema valid"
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
            onChange={(e) => setDraftText(e.target.value)}
            rows={14}
          />
        </div>

        <div className="review-footer">
          <p className="field-hint">
            {submitAttempted && !parsed.ok
              ? "Resolve the schema validation errors above before running the simulation."
              : "Simulation results are only finalized after you approve this reviewed study plan."}
          </p>
          <div className="modal-footer-actions">
            <button type="button" className="btn btn-ghost" onClick={onBackToSetup}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!parsed.ok}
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
