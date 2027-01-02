import { useEffect, useRef, useState } from "react";
import { parseStudyJsonText } from "../study/parseStudy";
import type { StudyPlanV2 } from "../study/schemaV2";
import {
  MAX_STUDY_UPLOAD_BYTES,
  type StudyPlan,
  type StudyValidationError,
} from "../study/types";

interface StudyEditorModalProps {
  open: boolean;
  currentStudy: StudyPlan | StudyPlanV2;
  onClose: () => void;
  onApplyStudy: (study: StudyPlan | StudyPlanV2) => void;
  onResetBundled: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="file"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function StudyEditorModal({
  open,
  currentStudy,
  onClose,
  onApplyStudy,
  onResetBundled,
}: StudyEditorModalProps) {
  const [draftText, setDraftText] = useState("");
  const [errors, setErrors] = useState<StudyValidationError[]>([]);
  const [statusMessage, setStatusMessage] = useState<string>("");
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      previouslyFocusedRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setDraftText(JSON.stringify(currentStudy, null, 2));
      setErrors([]);
      setStatusMessage("");
      closeBtnRef.current?.focus();
    } else if (previouslyFocusedRef.current) {
      previouslyFocusedRef.current.focus();
      previouslyFocusedRef.current = null;
    }
  }, [open, currentStudy]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !dialogRef.current.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleValidateAndApply = () => {
    const res = parseStudyJsonText(draftText);
    if (!res.ok) {
      setErrors(res.errors);
      setStatusMessage(
        `Found ${res.errors.length} validation error${res.errors.length === 1 ? "" : "s"}. The last valid study remains active.`
      );
      return;
    }
    if (res.schemaVersion === 2 && res.study.unresolvedRules.length > 0) {
      const unresolvedErrors = res.study.unresolvedRules.map((rule, idx) => ({
        path: `unresolvedRules[${idx}]`,
        message: `Unresolved rule "${rule.ruleId}": ${rule.message}`,
      }));
      setErrors(unresolvedErrors);
      setStatusMessage(
        `Found ${unresolvedErrors.length} unresolved applicability rule${
          unresolvedErrors.length === 1 ? "" : "s"
        }. Resolve them before applying.`
      );
      return;
    }
    setErrors([]);
    setStatusMessage("Study validated and applied.");
    onApplyStudy(res.study);
    onClose();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_STUDY_UPLOAD_BYTES) {
      setErrors([
        {
          path: "$",
          message: `File "${file.name}" exceeds the ${Math.round(MAX_STUDY_UPLOAD_BYTES / 1024)} KB limit.`,
        },
      ]);
      setStatusMessage("Upload rejected: file too large. The last valid study remains active.");
      e.target.value = "";
      return;
    }
    const text = await file.text();
    setDraftText(text);
    const res = parseStudyJsonText(text);
    if (!res.ok) {
      setErrors(res.errors);
      setStatusMessage(
        `Loaded "${file.name}" with ${res.errors.length} validation error${res.errors.length === 1 ? "" : "s"}. Fix the errors below or cancel to keep the active study.`
      );
    } else if (res.schemaVersion === 2 && res.study.unresolvedRules.length > 0) {
      const unresolvedErrors = res.study.unresolvedRules.map((rule, idx) => ({
        path: `unresolvedRules[${idx}]`,
        message: `Unresolved rule "${rule.ruleId}": ${rule.message}`,
      }));
      setErrors(unresolvedErrors);
      setStatusMessage(
        `Loaded "${file.name}" with ${unresolvedErrors.length} unresolved rule${
          unresolvedErrors.length === 1 ? "" : "s"
        }. Resolve them before applying.`
      );
    } else {
      setErrors([]);
      setStatusMessage(`Loaded and validated "${file.name}". Click "Apply study JSON" to run it.`);
    }
    e.target.value = "";
  };

  const handleDownload = () => {
    const blob = new Blob([draftText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${currentStudy.studyCode.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}.study.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="study-editor-title"
      >
        <div className="modal-header">
          <div>
            <h2 id="study-editor-title" className="card-title">
              Study plan JSON (schemaVersion: 1)
            </h2>
            <p className="card-subtitle">
              Upload a structured study file or edit directly below. Invalid edits never overwrite
              the active simulation.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            aria-label="Close study editor"
          >
            Close
          </button>
        </div>

        <div className="modal-toolbar">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileUpload}
            className="sr-only"
            id="study-file-upload"
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            Upload JSON file…
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleDownload}>
            Download current JSON
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              onResetBundled();
              setErrors([]);
              setStatusMessage("Restored fictional AURORA-301 study.");
            }}
          >
            Restore fictional AURORA-301
          </button>
        </div>

        <p className="ai-roadmap-note">
          You can also import a lab manual PDF, Word .docx, or plain-text file from the Stage 1 setup
          screen. Extracted plans use this same <code>schemaVersion: 1</code> format with source
          citations and user review before simulation.
        </p>

        <div aria-live="polite" className="validation-status">
          {statusMessage ? <p className="status-text">{statusMessage}</p> : null}
          {errors.length > 0 ? (
            <ul className="error-list">
              {errors.slice(0, 12).map((err, idx) => (
                <li key={`${err.path}-${idx}`}>
                  <code translate="no">{err.path}</code>: {err.message}
                </li>
              ))}
              {errors.length > 12 ? (
                <li>…and {errors.length - 12} more validation errors.</li>
              ) : null}
            </ul>
          ) : null}
        </div>

        <label htmlFor="study-json-textarea" className="sr-only">
          Study plan JSON editor
        </label>
        <textarea
          id="study-json-textarea"
          className="json-textarea"
          value={draftText}
          spellCheck={false}
          onChange={(e) => setDraftText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              handleValidateAndApply();
            }
          }}
          rows={16}
        />

        <div className="modal-footer">
          <span className="modal-shortcut-hint">Tip: press Cmd/Ctrl + Enter to validate and apply.</span>
          <div className="modal-footer-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={handleValidateAndApply}>
              Apply study JSON
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
