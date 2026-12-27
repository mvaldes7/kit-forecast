import { useEffect, useRef, useState } from "react";
import {
  isPdfMagicBytes,
  MAX_PDF_UPLOAD_BYTES,
  normalizeExtractionPayload,
  type StudyExtractionResult,
} from "../study/extraction";
import { buildMockLabManualExtraction } from "../study/fictionalExtractionDemo";
import { parseStudyJsonText } from "../study/parseStudy";
import {
  MAX_STUDY_UPLOAD_BYTES,
  type EnrollmentParams,
  type StudyPlan,
  type StudyValidationError,
} from "../study/types";

interface SetupScreenProps {
  enrollment: EnrollmentParams;
  onChangeEnrollment: (patch: Partial<EnrollmentParams>) => void;
  onStartFictionalStudy: () => void;
  onLoadJsonStudy: (study: StudyPlan) => void;
  onExtractionReady: (result: StudyExtractionResult) => void;
}

const EXTRACT_API_URL =
  import.meta.env.VITE_EXTRACT_API_URL?.trim() || "/api/extract-study";

interface SetupNumberProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (val: number) => void;
}

function SetupNumberField({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  onCommit,
}: SetupNumberProps) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!focused) {
      setText(String(value));
      setError(null);
    }
  }, [value, focused]);

  return (
    <div className="field-group">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={text}
        aria-invalid={error ? true : undefined}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          const trimmed = raw.trim();
          const parsed = Number(trimmed);
          if (trimmed === "" || !Number.isFinite(parsed) || parsed < min || parsed > max) {
            setError(`Enter a value between ${min} and ${max}.`);
            return;
          }
          setError(null);
          onCommit(Math.round(parsed));
        }}
        onBlur={() => {
          setFocused(false);
          const parsed = Number(text.trim());
          if (text.trim() === "" || !Number.isFinite(parsed)) {
            setText(String(value));
            setError(null);
            return;
          }
          const clamped = Math.max(min, Math.min(max, Math.round(parsed)));
          onCommit(clamped);
          setText(String(clamped));
          setError(null);
        }}
        className="number-input"
      />
      {error ? (
        <p className="field-error" role="status" aria-live="polite">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function SetupScreen({
  enrollment,
  onChangeEnrollment,
  onStartFictionalStudy,
  onLoadJsonStudy,
  onExtractionReady,
}: SetupScreenProps) {
  const [selectedPdf, setSelectedPdf] = useState<File | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [jsonErrors, setJsonErrors] = useState<StudyValidationError[]>([]);
  const [jsonStatus, setJsonStatus] = useState<string>("");

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const validateAndSelectPdf = async (file: File | null) => {
    setPdfError(null);
    if (!file) {
      setSelectedPdf(null);
      return;
    }
    if (file.size <= 0) {
      setSelectedPdf(null);
      setPdfError("The selected PDF file is empty.");
      return;
    }
    if (file.size > MAX_PDF_UPLOAD_BYTES) {
      setSelectedPdf(null);
      setPdfError(
        `File "${file.name}" exceeds the ${Math.round(MAX_PDF_UPLOAD_BYTES / (1024 * 1024))} MB PDF limit.`
      );
      return;
    }
    const headerBuf = await file.slice(0, 8).arrayBuffer();
    if (!isPdfMagicBytes(new Uint8Array(headerBuf))) {
      setSelectedPdf(null);
      setPdfError(`"${file.name}" is not a valid PDF document (missing %PDF- header).`);
      return;
    }
    setSelectedPdf(file);
  };

  const handleSubmitPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPdf) {
      setPdfError("Choose a lab manual PDF first, or use the fictional demo or JSON upload below.");
      return;
    }
    setSubmitting(true);
    setPdfError(null);

    try {
      const form = new FormData();
      form.append("file", selectedPdf, selectedPdf.name);

      const response = await fetch(EXTRACT_API_URL, {
        method: "POST",
        body: form,
      });

      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("application/json")) {
        throw new Error(
          "The AI extraction endpoint is not configured for this build yet. Try the fictional lab manual demo below, or upload a structured study JSON."
        );
      }

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || `Extraction failed with HTTP ${response.status}.`);
      }

      const result = normalizeExtractionPayload(payload, selectedPdf.name, false);
      onExtractionReady(result);
    } catch (err) {
      setPdfError(
        err instanceof Error
          ? err.message
          : "Could not reach the extraction endpoint. Try the fictional lab manual demo or JSON upload."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleJsonUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setJsonErrors([]);
    setJsonStatus("");

    if (file.size > MAX_STUDY_UPLOAD_BYTES) {
      setJsonErrors([
        {
          path: "$",
          message: `File "${file.name}" exceeds the ${Math.round(MAX_STUDY_UPLOAD_BYTES / 1024)} KB JSON limit.`,
        },
      ]);
      e.target.value = "";
      return;
    }

    const text = await file.text();
    const res = parseStudyJsonText(text);
    if (!res.ok) {
      setJsonErrors(res.errors);
      setJsonStatus(`"${file.name}" has ${res.errors.length} validation error${res.errors.length === 1 ? "" : "s"}.`);
    } else {
      onLoadJsonStudy(res.study);
    }
    e.target.value = "";
  };

  const sfPct = Math.round(enrollment.screeningFailureRate * 1000) / 10;
  const dpPct = Math.round(enrollment.dropoutRate * 1000) / 10;

  return (
    <div className="setup-stage">
      <div className="stage-stepper" aria-label="Workflow steps">
        <span className="step-pill is-current">1. Upload &amp; enrollment setup</span>
        <span className="step-sep" aria-hidden="true">→</span>
        <span className="step-pill">Review extracted plan</span>
        <span className="step-sep" aria-hidden="true">→</span>
        <span className="step-pill">2. Interactive simulator</span>
      </div>

      <form className="setup-grid" onSubmit={handleSubmitPdf} noValidate>
        <section className="card setup-card" aria-labelledby="upload-heading">
          <h2 id="upload-heading" className="card-title">
            1. Upload lab manual (PDF)
          </h2>
          <p className="card-subtitle">
            Upload a synthetic or non-confidential lab manual PDF. Kit Forecast extracts visits,
            tube codes, aliquots, storage rules, stability windows, and routes with page citations
            for your review before simulating.
          </p>

          <div
            className={`dropzone ${selectedPdf ? "has-file" : ""}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const dropped = e.dataTransfer.files?.[0] ?? null;
              void validateAndSelectPdf(dropped);
            }}
          >
            <input
              ref={pdfInputRef}
              id="lab-manual-pdf-input"
              type="file"
              accept=".pdf,application/pdf"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                void validateAndSelectPdf(file);
              }}
            />

            <div className="dropzone-body">
              <div className="dropzone-title">
                {selectedPdf ? selectedPdf.name : "Drop a lab manual PDF here"}
              </div>
              <p className="dropzone-sub">
                {selectedPdf
                  ? `${(selectedPdf.size / 1024).toFixed(1)} KB · Valid PDF header detected`
                  : "PDF only, up to 10 MB. Files are never stored or logged."}
              </p>
              <div className="dropzone-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => pdfInputRef.current?.click()}
                >
                  {selectedPdf ? "Choose a different PDF…" : "Choose lab manual PDF…"}
                </button>
                {selectedPdf ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setSelectedPdf(null);
                      setPdfError(null);
                      if (pdfInputRef.current) pdfInputRef.current.value = "";
                    }}
                  >
                    Clear file
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          <div aria-live="polite">
            {pdfError ? (
              <div className="loss-callout" role="alert">
                {pdfError}
              </div>
            ) : null}
          </div>

          <div className="setup-submit-row">
            <button
              type="submit"
              className="btn btn-primary setup-submit-btn"
              disabled={submitting}
            >
              {submitting ? "Extracting study plan…" : "Submit & extract study plan"}
            </button>
            <p className="field-hint">
              You will review extracted fields, page citations, and flagged items before simulation
              results are finalized.
            </p>
          </div>

          <div className="alt-sources">
            <h3 className="alt-sources-title">Or start without a live PDF upload</h3>
            <div className="alt-sources-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onExtractionReady(buildMockLabManualExtraction(enrollment))}
              >
                Try fictional lab manual demo (mocked extraction)
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onStartFictionalStudy}
              >
                Open fictional AURORA-301 study
              </button>
              <input
                ref={jsonInputRef}
                id="setup-json-upload"
                type="file"
                accept=".json,application/json"
                className="sr-only"
                onChange={handleJsonUpload}
              />
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => jsonInputRef.current?.click()}
              >
                Upload study JSON…
              </button>
            </div>

            {jsonStatus || jsonErrors.length > 0 ? (
              <div className="validation-status" aria-live="polite">
                {jsonStatus ? <p className="status-text">{jsonStatus}</p> : null}
                {jsonErrors.length > 0 ? (
                  <ul className="error-list">
                    {jsonErrors.slice(0, 6).map((err, idx) => (
                      <li key={`${err.path}-${idx}`}>
                        <code translate="no">{err.path}</code>: {err.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>

        <section className="card setup-card" aria-labelledby="enrollment-setup-heading">
          <h2 id="enrollment-setup-heading" className="card-title">
            2. Enrollment specifications
          </h2>
          <p className="card-subtitle">
            Define your study’s enrollment plan now. These same controls remain available on Stage 2
            for live adjustments.
          </p>

          <div className="fields-stack">
            <div className="field-row-2">
              <SetupNumberField
                id="setup-subjects"
                label="Enrolled subjects"
                value={enrollment.subjectCount}
                min={1}
                max={500}
                onCommit={(subjectCount) => onChangeEnrollment({ subjectCount })}
              />
              <SetupNumberField
                id="setup-sites"
                label="Clinical sites"
                value={enrollment.siteCount}
                min={1}
                max={50}
                onCommit={(siteCount) => onChangeEnrollment({ siteCount })}
              />
            </div>

            <div className="field-row-2">
              <div className="field-group">
                <label htmlFor="setup-start" className="field-label">
                  Start date (UTC)
                </label>
                <input
                  id="setup-start"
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

              <SetupNumberField
                id="setup-weeks"
                label="Enrollment (weeks)"
                value={enrollment.enrollmentWeeks}
                min={1}
                max={104}
                onCommit={(enrollmentWeeks) => onChangeEnrollment({ enrollmentWeeks })}
              />
            </div>

            <div className="field-group">
              <div className="field-label-row">
                <label htmlFor="setup-sf" className="field-label">
                  Screening failure rate (0–90%)
                </label>
                <span className="field-value tabular-nums">{sfPct.toFixed(1)}%</span>
              </div>
              <input
                id="setup-sf"
                type="range"
                min={0}
                max={90}
                step={0.5}
                value={sfPct}
                onChange={(e) =>
                  onChangeEnrollment({ screeningFailureRate: Number(e.target.value) / 100 })
                }
                className="field-range"
              />
              <p className="field-hint">
                Adds extra screened-only subjects who attend screening visits before failing screen.
              </p>
            </div>

            <div className="field-group">
              <div className="field-label-row">
                <label htmlFor="setup-dropout" className="field-label">
                  Study dropout rate (0–90%)
                </label>
                <span className="field-value tabular-nums">{dpPct.toFixed(1)}%</span>
              </div>
              <input
                id="setup-dropout"
                type="range"
                min={0}
                max={90}
                step={0.5}
                value={dpPct}
                onChange={(e) =>
                  onChangeEnrollment({ dropoutRate: Number(e.target.value) / 100 })
                }
                className="field-range"
              />
              <p className="field-hint">
                Reduces post-screening collections for subjects who discontinue early.
              </p>
            </div>
          </div>

          <div className="privacy-box">
            <strong>Privacy &amp; safety:</strong> Use synthetic or non-confidential test documents
            only. Uploaded PDFs are validated for type and size, treated as untrusted data, and
            never stored or logged.
          </div>
        </section>
      </form>
    </div>
  );
}
