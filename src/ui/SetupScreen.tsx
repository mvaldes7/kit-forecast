import { useEffect, useRef, useState } from "react";
import {
  detectStudyDocumentKind,
  MAX_DOCUMENT_UPLOAD_BYTES,
  STUDY_DOCUMENT_ACCEPT,
  studyDocumentKindLabel,
  type StudyDocumentKind,
} from "../study/documentFormats";
import {
  normalizeExtractionPayload,
  type StudyExtractionResult,
} from "../study/extraction";
import { buildMockLabManualExtraction } from "../study/fictionalExtractionDemo";
import { isValidIsoDate, parseStudyJsonText } from "../study/parseStudy";
import type { StudyPlanV2 } from "../study/schemaV2";
import { formatExtractionHttpError } from "./extractErrors";
import {
  GEMINI_API_TERMS_HREF,
  PRIVACY_HEADING,
  PRIVACY_UPLOAD_COPY,
  PRIVACY_USAGE_COPY,
} from "./privacyNotice";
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
  onLoadJsonStudy: (study: StudyPlan | StudyPlanV2) => void;
  onExtractionReady: (result: StudyExtractionResult) => void;
}

const EXTRACT_API_URL =
  import.meta.env.VITE_EXTRACT_API_URL?.trim() || "/api/extract-study";

const CLIENT_EXTRACT_TIMEOUT_MS = 30_000;

function validateSetupEnrollment(enrollment: EnrollmentParams): string | null {
  if (!Number.isInteger(enrollment.subjectCount) || enrollment.subjectCount < 1 || enrollment.subjectCount > 500) {
    return "Enrolled subjects must be a whole number between 1 and 500.";
  }
  if (!Number.isInteger(enrollment.siteCount) || enrollment.siteCount < 1 || enrollment.siteCount > 50) {
    return "Clinical sites must be a whole number between 1 and 50.";
  }
  if (!Number.isInteger(enrollment.enrollmentWeeks) || enrollment.enrollmentWeeks < 1 || enrollment.enrollmentWeeks > 104) {
    return "Enrollment duration must be between 1 and 104 weeks.";
  }
  if (!isValidIsoDate(enrollment.startDate)) {
    return "Start date must be a valid YYYY-MM-DD calendar date between 1900 and 2100.";
  }
  return null;
}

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
  const [selectedKind, setSelectedKind] = useState<StudyDocumentKind | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [jsonErrors, setJsonErrors] = useState<StudyValidationError[]>([]);
  const [jsonStatus, setJsonStatus] = useState<string>("");
  const [startDateError, setStartDateError] = useState<string | null>(null);

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestGenRef = useRef(0);

  useEffect(() => {
    headingRef.current?.focus();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const cancelInFlightExtraction = () => {
    requestGenRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setSubmitting(false);
  };

  const validateAndSelectPdf = async (file: File | null) => {
    setPdfError(null);
    if (!file) {
      setSelectedPdf(null);
      setSelectedKind(null);
      return;
    }
    if (file.size <= 0) {
      setSelectedPdf(null);
      setSelectedKind(null);
      setPdfError("The selected lab manual file is empty.");
      return;
    }
    if (file.size > MAX_DOCUMENT_UPLOAD_BYTES) {
      setSelectedPdf(null);
      setSelectedKind(null);
      setPdfError(
        `File "${file.name}" exceeds the ${Math.round(MAX_DOCUMENT_UPLOAD_BYTES / (1024 * 1024))} MB document limit.`
      );
      return;
    }
    if (file.name.toLowerCase().endsWith(".doc")) {
      setSelectedPdf(null);
      setSelectedKind(null);
      setPdfError("Legacy .doc files are not supported. Save the lab manual as .docx or PDF and try again.");
      return;
    }
    const headerBuf = await file.slice(0, 4096).arrayBuffer();
    const kind = detectStudyDocumentKind(new Uint8Array(headerBuf), file.name, file.type);
    if (!kind) {
      setSelectedPdf(null);
      setSelectedKind(null);
      setPdfError(`"${file.name}" is not a PDF, Word .docx, or plain-text lab manual.`);
      return;
    }
    setSelectedPdf(file);
    setSelectedKind(kind);
  };

  const handleSubmitPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPdf) {
      setPdfError("Choose a lab manual PDF, Word .docx, or text file first, or use the fictional demo or JSON upload below.");
      return;
    }
    const enrollmentError = validateSetupEnrollment(enrollment);
    if (enrollmentError) {
      setPdfError(enrollmentError);
      return;
    }

    cancelInFlightExtraction();
    const myGen = requestGenRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_EXTRACT_TIMEOUT_MS);

    setSubmitting(true);
    setPdfError(null);

    try {
      const form = new FormData();
      form.append("file", selectedPdf, selectedPdf.name);

      // Same-origin deployment behind Vercel Authentication ("All Deployments") sends the
      // session cookie automatically without embedding any secret in the frontend bundle.
      const response = await fetch(EXTRACT_API_URL, {
        method: "POST",
        body: form,
        credentials: "same-origin",
        redirect: "manual",
        signal: controller.signal,
      });

      if (requestGenRef.current !== myGen) return;

      if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
        setPdfError(
          "Your Vercel Authentication session may have expired. Reload the page to sign in again, then retry."
        );
        return;
      }

      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      if (!contentType.includes("application/json")) {
        if (response.status === 404) {
          setPdfError(
            "The AI extraction endpoint is not enabled on this deployment. Try the fictional lab manual demo below, or upload a study JSON file."
          );
          return;
        }
        if (response.status >= 500) {
          setPdfError(
            `The extraction service is temporarily unavailable (HTTP ${response.status}). Please try again in a moment, or use the fictional demo or JSON upload.`
          );
          return;
        }
        setPdfError(
          `The extraction service returned an unexpected response (HTTP ${response.status}). Try the fictional lab manual demo or upload a study JSON file.`
        );
        return;
      }

      let payload: { error?: string };
      try {
        payload = (await response.json()) as { error?: string };
      } catch {
        if (requestGenRef.current !== myGen) return;
        setPdfError(
          "The extraction service returned an invalid JSON response. Please try again, or use the fictional demo or JSON upload."
        );
        return;
      }
      if (requestGenRef.current !== myGen) return;

      if (!response.ok) {
        setPdfError(formatExtractionHttpError(response.status, payload.error));
        return;
      }

      const result = normalizeExtractionPayload(
        payload,
        selectedPdf.name,
        false,
        typeof payload === "object" &&
          payload !== null &&
          "sourcePageCount" in payload &&
          typeof (payload as { sourcePageCount?: unknown }).sourcePageCount === "number"
          ? ((payload as { sourcePageCount: number }).sourcePageCount)
          : null,
        selectedKind ?? "pdf"
      );
      onExtractionReady(result);
    } catch (err) {
      if (requestGenRef.current !== myGen) return;
      if (err instanceof DOMException && err.name === "AbortError") {
        if (timedOut) {
          setPdfError(
            "Extraction timed out after 30 seconds. Try a smaller lab manual, retry in a moment, or use the fictional demo."
          );
        }
        return;
      }
      setPdfError(
        "Could not reach the extraction service. Check your network connection, or try the fictional lab manual demo or JSON upload."
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (requestGenRef.current === myGen) {
        abortControllerRef.current = null;
        setSubmitting(false);
      }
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
      setJsonStatus(
        `"${file.name}" has ${res.errors.length} validation error${res.errors.length === 1 ? "" : "s"}.`
      );
    } else if (res.schemaVersion === 2 && res.study.unresolvedRules.length > 0) {
      const unresolvedErrors = res.study.unresolvedRules.map((rule, idx) => ({
        path: `unresolvedRules[${idx}]`,
        message: `Unresolved rule "${rule.ruleId}": ${rule.message}`,
      }));
      setJsonErrors(unresolvedErrors);
      setJsonStatus(
        `"${file.name}" has ${unresolvedErrors.length} unresolved applicability rule${
          unresolvedErrors.length === 1 ? "" : "s"
        } and cannot run until resolved.`
      );
    } else {
      cancelInFlightExtraction();
      onLoadJsonStudy(res.study);
    }
    e.target.value = "";
  };

  const handleOpenMockDemo = () => {
    const enrollmentError = validateSetupEnrollment(enrollment);
    if (enrollmentError) {
      setPdfError(enrollmentError);
      return;
    }
    cancelInFlightExtraction();
    onExtractionReady(buildMockLabManualExtraction(enrollment));
  };

  const handleOpenSample = () => {
    const enrollmentError = validateSetupEnrollment(enrollment);
    if (enrollmentError) {
      setPdfError(enrollmentError);
      return;
    }
    cancelInFlightExtraction();
    onStartFictionalStudy();
  };

  const sfPct = Math.round(enrollment.screeningFailureRate * 1000) / 10;
  const dpPct = Math.round(enrollment.dropoutRate * 1000) / 10;

  return (
    <div className="setup-stage">
      <div className="stage-stepper" aria-label="Workflow steps">
        <span className="step-item">
          <span className="step-pill is-current">1. Upload &amp; enrollment setup</span>
          <span className="step-sep" aria-hidden="true">→</span>
        </span>
        <span className="step-item">
          <span className="step-pill">Review extracted plan</span>
          <span className="step-sep" aria-hidden="true">→</span>
        </span>
        <span className="step-pill">2. Interactive simulator</span>
      </div>

      <form className="setup-grid" onSubmit={handleSubmitPdf} noValidate>
        <section className="card setup-card" aria-labelledby="upload-heading">
          <h2 id="upload-heading" ref={headingRef} tabIndex={-1} className="card-title">
            1. Upload lab manual
          </h2>
          <p className="card-subtitle">
            Upload a synthetic or non-confidential lab manual as a PDF, Word .docx, or plain-text
            file. Kit Forecast extracts visits, tube codes, aliquots, storage rules, stability
            windows, and routes with source citations for your review before simulating.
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
              accept={STUDY_DOCUMENT_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                void validateAndSelectPdf(file);
              }}
            />

            <div className="dropzone-body">
              <div className="dropzone-title">
                {selectedPdf ? selectedPdf.name : "Drop a lab manual here"}
              </div>
              <p className="dropzone-sub">
                {selectedPdf && selectedKind
                  ? `${(selectedPdf.size / 1024).toFixed(1)} KB · ${studyDocumentKindLabel(selectedKind)} detected`
                  : "PDF, Word .docx, or plain text, up to 4 MB. Kit Forecast does not store uploaded files."}
              </p>
              <div className="dropzone-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={submitting}
                  onClick={() => pdfInputRef.current?.click()}
                >
                  {selectedPdf ? "Choose a different file…" : "Choose lab manual…"}
                </button>
                {selectedPdf && !submitting ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setSelectedPdf(null);
                      setSelectedKind(null);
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
            <div className="setup-submit-actions">
              <button
                type="submit"
                className="btn btn-primary setup-submit-btn"
                disabled={submitting}
              >
                {submitting ? "Extracting study plan…" : "Submit & extract study plan"}
              </button>
              {submitting ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    cancelInFlightExtraction();
                    setPdfError("Extraction cancelled.");
                  }}
                >
                  Cancel extraction
                </button>
              ) : null}
            </div>
            <p className="field-hint">
              You will review extracted fields, source citations, and flagged items before simulation
              results are finalized.
            </p>
          </div>

          <div className="alt-sources">
            <h3 className="alt-sources-title">Or start without a live lab manual upload</h3>
            <div className="alt-sources-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleOpenMockDemo}
              >
                Try fictional lab manual demo (mocked extraction)
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleOpenSample}
              >
                Open fictional AURORA-301 study
              </button>
              <input
                ref={jsonInputRef}
                id="setup-json-upload"
                type="file"
                accept=".json,application/json"
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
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
            Define your study’s enrollment plan now. Applied to lab manual extractions and the built-in
            sample study (uploaded study JSON files use their own enrollment settings).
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
                  min="1900-01-01"
                  max="2100-12-31"
                  value={enrollment.startDate}
                  aria-invalid={startDateError ? true : undefined}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return;
                    onChangeEnrollment({ startDate: val });
                    if (!isValidIsoDate(val)) {
                      setStartDateError("Enter a valid date between 1900-01-01 and 2100-12-31.");
                    } else {
                      setStartDateError(null);
                    }
                  }}
                  className="text-input"
                />
                {startDateError ? (
                  <p className="field-error" role="status" aria-live="polite">
                    {startDateError}
                  </p>
                ) : null}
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
        </section>

        <aside className="privacy-box" aria-labelledby="privacy-heading">
          <h3 id="privacy-heading" className="privacy-heading">
            {PRIVACY_HEADING}
          </h3>
          <p>{PRIVACY_UPLOAD_COPY}</p>
          <p>{PRIVACY_USAGE_COPY}</p>
          <a
            className="privacy-link"
            href={GEMINI_API_TERMS_HREF}
            target="_blank"
            rel="noopener noreferrer"
          >
            Gemini API terms
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </aside>
      </form>
    </div>
  );
}
