import { isPathEdited } from "../study/diffStudy";
import { describeApplicability } from "../study/reviewDraftV2";
import type { RuleApplicability } from "../study/schemaV2";

interface ApplicabilityEditorProps {
  idPrefix: string;
  editedPath: string;
  editedPaths: string[];
  applicability: RuleApplicability | undefined;
  arms: Array<{ id: string; name: string }>;
  cohorts: Array<{ id: string; name: string }>;
  allowInherit?: boolean;
  onChange: (next: RuleApplicability | undefined) => void;
}

function toggleId(list: string[] | undefined, id: string): string[] | undefined {
  const current = list ? [...list] : [];
  const idx = current.indexOf(id);
  if (idx >= 0) {
    current.splice(idx, 1);
  } else {
    current.push(id);
  }
  return current.length > 0 ? current : undefined;
}

export function ApplicabilityEditor({
  idPrefix,
  editedPath,
  editedPaths,
  applicability,
  arms,
  cohorts,
  allowInherit = false,
  onChange,
}: ApplicabilityEditorProps) {
  const isInherited = allowInherit && applicability === undefined;
  const badge = describeApplicability(applicability, arms, cohorts, isInherited);
  const isScoped = applicability !== undefined;

  const badgeClass =
    badge.kind === "unresolved"
      ? "status-chip status-warn"
      : badge.kind === "scoped"
        ? "badge badge-accent"
        : "badge badge-neutral";

  const handleModeChange = (mode: "inherit" | "shared" | "scoped") => {
    if (mode === "inherit" || mode === "shared") {
      onChange(undefined);
      return;
    }
    if (applicability) return;
    const defaultArm = arms[0]?.id;
    onChange(defaultArm ? { includeArmIds: [defaultArm] } : { includeArmIds: [] });
  };

  return (
    <div id={idPrefix} className="applicability-box">
      <div className="applicability-header">
        <div className="applicability-title-row">
          <span className="field-label">
            Population applicability{" "}
            {isPathEdited(editedPath, editedPaths) ? (
              <span className="inline-edited-tag">Edited</span>
            ) : null}
          </span>
          <span className={badgeClass}>{badge.label}</span>
        </div>
        <div className="seg-group" role="group" aria-label="Rule applicability mode">
          {allowInherit ? (
            <button
              type="button"
              className={`seg-btn${isInherited ? " is-active" : ""}`}
              aria-pressed={isInherited}
              onClick={() => handleModeChange("inherit")}
            >
              Inherit visit
            </button>
          ) : (
            <button
              type="button"
              className={`seg-btn${!isScoped ? " is-active" : ""}`}
              aria-pressed={!isScoped}
              onClick={() => handleModeChange("shared")}
            >
              Shared (all)
            </button>
          )}
          <button
            type="button"
            className={`seg-btn${isScoped ? " is-active" : ""}`}
            aria-pressed={isScoped}
            onClick={() => handleModeChange("scoped")}
          >
            Scoped
          </button>
        </div>
      </div>

      {isScoped ? (
        <div className="applicability-grid">
          <fieldset className="applicability-fieldset">
            <legend className="field-label">Include arms</legend>
            <div className="applicability-pills">
              {arms.map((arm) => {
                const checked = Boolean(applicability.includeArmIds?.includes(arm.id));
                return (
                  <label key={`inc-a-${arm.id}`} className="checkbox-pill">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        onChange({
                          ...applicability,
                          includeArmIds: toggleId(applicability.includeArmIds, arm.id),
                        })
                      }
                    />
                    <span>{arm.name}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="applicability-fieldset">
            <legend className="field-label">Exclude arms</legend>
            <div className="applicability-pills">
              {arms.map((arm) => {
                const checked = Boolean(applicability.excludeArmIds?.includes(arm.id));
                return (
                  <label key={`exc-a-${arm.id}`} className="checkbox-pill">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        onChange({
                          ...applicability,
                          excludeArmIds: toggleId(applicability.excludeArmIds, arm.id),
                        })
                      }
                    />
                    <span>{arm.name}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {cohorts.length > 0 ? (
            <>
              <fieldset className="applicability-fieldset">
                <legend className="field-label">Include cohorts</legend>
                <div className="applicability-pills">
                  {cohorts.map((cohort) => {
                    const checked = Boolean(applicability.includeCohortIds?.includes(cohort.id));
                    return (
                      <label key={`inc-c-${cohort.id}`} className="checkbox-pill">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            onChange({
                              ...applicability,
                              includeCohortIds: toggleId(applicability.includeCohortIds, cohort.id),
                            })
                          }
                        />
                        <span>{cohort.name}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <fieldset className="applicability-fieldset">
                <legend className="field-label">Exclude cohorts</legend>
                <div className="applicability-pills">
                  {cohorts.map((cohort) => {
                    const checked = Boolean(applicability.excludeCohortIds?.includes(cohort.id));
                    return (
                      <label key={`exc-c-${cohort.id}`} className="checkbox-pill">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            onChange({
                              ...applicability,
                              excludeCohortIds: toggleId(applicability.excludeCohortIds, cohort.id),
                            })
                          }
                        />
                        <span>{cohort.name}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
