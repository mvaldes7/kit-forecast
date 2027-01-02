import type { StudyPlanV2 } from "../study/schemaV2";
import type { StudyPlan } from "../study/types";

interface HeaderProps {
  stage: "setup" | "review" | "simulate";
  study: StudyPlan | StudyPlanV2;
  editedFieldPaths?: string[];
  onGoToSetup: () => void;
  onOpenEditor: () => void;
  onToggleControls: () => void;
  controlsOpen: boolean;
  onResetDefaults: () => void;
  timeLapseExpanded?: boolean;
}

export function Header({
  stage,
  study,
  editedFieldPaths = [],
  onGoToSetup,
  onOpenEditor,
  onToggleControls,
  controlsOpen,
  onResetDefaults,
  timeLapseExpanded = false,
}: HeaderProps) {
  return (
    <>
      <header className={stage === "setup" ? "app-header is-entry-hero" : "app-header"}>
        <div className="app-header-inner">
          <div className="app-header-main">
            <div className="brand-lockup">
              <div className="brand-mark" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 3h6" />
                  <path d="M10 3v6.5L5.2 18a2 2 0 0 0 1.7 3h10.2a2 2 0 0 0 1.7-3L14 9.5V3" />
                  <path d="M7.5 15h9" />
                </svg>
              </div>
              <div className="min-w-0">
                <div className="brand-title-row">
                  <h1 className="app-title" translate="no">
                    Kit Forecast
                  </h1>
                  {stage === "simulate" ? (
                    <>
                      <span className="study-pill" translate="no">
                        {study.studyCode}
                      </span>
                      {study.isFictional ? (
                        <span className="badge badge-neutral">Fictional example study</span>
                      ) : (
                        <span className="badge badge-accent">Imported study plan</span>
                      )}
                      {editedFieldPaths.length > 0 ? (
                        <span
                          className="badge badge-edited"
                          title={`Edited fields: ${editedFieldPaths.join(", ")}`}
                        >
                          Edited by user ({editedFieldPaths.length} field
                          {editedFieldPaths.length === 1 ? "" : "s"})
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <span className="badge badge-neutral">Clinical trial sample simulator</span>
                  )}
                </div>
                <p className="app-subtitle">
                  {stage === "simulate"
                    ? study.title
                    : "Upload a lab manual and enrollment plan, review extracted routes, then simulate sample logistics."}
                </p>
              </div>
            </div>

            <div className="header-actions">
              {stage === "simulate" ? (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={onGoToSetup}
                  >
                    ← Setup &amp; upload
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={onOpenEditor}
                  >
                    Edit or upload study JSON…
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={onResetDefaults}
                  >
                    Reset defaults
                  </button>
                  {timeLapseExpanded ? null : (
                    <button
                      type="button"
                      className="btn btn-primary mobile-controls-toggle"
                      aria-expanded={controlsOpen}
                      aria-controls="controls-panel"
                      onClick={onToggleControls}
                    >
                      {controlsOpen ? "Hide parameters" : "Parameters"}
                    </button>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      <div className={stage === "setup" ? "planning-notice-wrap is-entry-hero" : "planning-notice-wrap"}>
        <p className="planning-notice">
          Planning estimates from synthetic data and user-set loss assumptions. Not a validated system and not for regulated use.
        </p>
      </div>
    </>
  );
}
