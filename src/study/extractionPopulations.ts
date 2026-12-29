import type { ExtractionCitation, UncertainField } from "./extraction.js";
import { isRecord } from "./parseHelpers.js";
import { asStudyPlanV1 } from "./parseStudy.js";
import {
  detectUnresolvedPredicatesFromDraft,
  mergeUnresolvedRules,
} from "./parseStudyV2.js";
import {
  isSharedApplicability,
  UNRESOLVED_RULE_REASONS,
  type RuleApplicability,
  type UnresolvedRule,
  type UnresolvedRuleReason,
} from "./schemaV2.js";
import type { ParseStudyResult, StudyPlan, StudyValidationError } from "./types.js";

export const V2_EXTRACTION_RUNTIME_WARNING =
  "This extraction includes schemaVersion 2 population data (arms, cohorts, allocation, or schedule-branch applicability). Those rules were not flattened into a single shared visit schedule. The current Review gate and simulator still require schemaVersion 1, so this plan cannot run a trusted projection yet.";

export const UNRESOLVED_APPLICABILITY_WARNING =
  "One or more arm, cohort, allocation, or applicability statements could not be resolved and were not treated as applying to all participants.";

export const FLAG_REASON_MAX = 300;
export const FLAG_ACTION_MAX = 240;
export const CITATION_EXCERPT_MAX = 300;

const UNRESOLVED_REASON_SET = new Set<string>(UNRESOLVED_RULE_REASONS);

const SUGGESTED_ACTION_BY_REASON: Record<UnresolvedRuleReason, string> = {
  unknown_predicate:
    "Leave the condition unresolved. Do not treat it as applying to all participants.",
  conflicting_statements:
    "Resolve the contradictory source statements before trusting population totals.",
  unsupported_expression:
    "Rewrite the condition as include/exclude arm or cohort ids, or keep it excluded.",
  empty_include:
    "Empty include lists are invalid; they do not mean nobody or everybody. Name the populations or leave the rule unresolved.",
  unknown_population_id:
    "Match the id to a defined arm or cohort, or keep the rule unresolved.",
  overlapping_rules:
    "Remove or re-scope the duplicate collection so one participant is not counted twice.",
  crossover_or_adaptive:
    "Time-varying assignment is out of scope. Keep the statement unresolved; do not approximate crossover.",
  missing_allocation:
    "Do not invent equal 1:1 allocation. Enter the documented counts or proportions, or keep allocation unresolved.",
};

export function pushUniqueWarning(warnings: string[], message: string): void {
  if (!warnings.includes(message)) {
    warnings.push(message);
  }
}

export function pushUniqueFlag(flags: UncertainField[], flag: UncertainField): void {
  const reason = flag.reason.trim().slice(0, FLAG_REASON_MAX);
  const suggestedAction = flag.suggestedAction.trim().slice(0, FLAG_ACTION_MAX);
  const exists = flags.some(
    (f) =>
      f.path === flag.path &&
      f.severity === flag.severity &&
      (f.reason === reason || f.reason.startsWith(reason) || reason.startsWith(f.reason))
  );
  if (!exists) {
    flags.push({
      path: flag.path,
      severity: flag.severity,
      reason,
      suggestedAction,
    });
  }
}

export function looksLikeStudyPlanV2(studyDraft: unknown): boolean {
  return isRecord(studyDraft) && studyDraft.schemaVersion === 2;
}

/**
 * Extra citation objects (same shape the model returns) taken from unresolved
 * rule citations so page/excerpt evidence is not dropped when parse fails.
 */
function citationExcerptKey(excerpt: string): string {
  return excerpt.trim().slice(0, CITATION_EXCERPT_MAX);
}

export function mergeCitationInputs(raw: unknown, extras: unknown[]): unknown[] {
  const base: unknown[] = Array.isArray(raw) ? [...raw] : [];
  const seen = new Set<string>();
  for (const item of base) {
    if (isRecord(item) && typeof item.path === "string" && typeof item.excerpt === "string") {
      seen.add(`${item.path}\0${citationExcerptKey(item.excerpt)}`);
    }
  }
  for (const item of extras) {
    if (!isRecord(item) || typeof item.path !== "string" || typeof item.excerpt !== "string") {
      continue;
    }
    const excerpt = citationExcerptKey(item.excerpt);
    const key = `${item.path}\0${excerpt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    base.push({ ...item, excerpt });
  }
  return base;
}

export function unresolvedCitationsFromDraft(studyDraft: unknown): unknown[] {
  if (!isRecord(studyDraft) || !Array.isArray(studyDraft.unresolvedRules)) {
    return [];
  }
  const out: unknown[] = [];
  studyDraft.unresolvedRules.slice(0, 80).forEach((item, index) => {
    if (!isRecord(item) || !isRecord(item.citation)) return;
    const excerpt =
      typeof item.citation.excerpt === "string"
        ? item.citation.excerpt.trim().slice(0, CITATION_EXCERPT_MAX)
        : "";
    if (!excerpt) return;
    const ruleId = typeof item.ruleId === "string" ? item.ruleId.trim() : "";
    const path = pathForRuleId(studyDraft, ruleId) ?? `unresolvedRules[${index}]`;
    out.push({
      path,
      page: item.citation.page,
      excerpt,
    });
  });
  return out;
}

export function pathForRuleId(studyDraft: unknown, ruleId: string): string | null {
  if (!ruleId || !isRecord(studyDraft) || !Array.isArray(studyDraft.scheduleRules)) {
    return null;
  }
  for (let vIdx = 0; vIdx < studyDraft.scheduleRules.length; vIdx++) {
    const visit = studyDraft.scheduleRules[vIdx];
    if (!isRecord(visit)) continue;
    if (visit.ruleId === ruleId) {
      return visit.applicability !== undefined
        ? `scheduleRules[${vIdx}].applicability`
        : `scheduleRules[${vIdx}]`;
    }
    if (!Array.isArray(visit.collections)) continue;
    for (let cIdx = 0; cIdx < visit.collections.length; cIdx++) {
      const collection = visit.collections[cIdx];
      if (!isRecord(collection)) continue;
      if (collection.ruleId === ruleId) {
        return collection.applicability !== undefined
          ? `scheduleRules[${vIdx}].collections[${cIdx}].applicability`
          : `scheduleRules[${vIdx}].collections[${cIdx}]`;
      }
    }
  }
  return null;
}

export function applyPopulationExtractionNormalization(
  studyDraft: unknown,
  parsed: ParseStudyResult,
  citations: ExtractionCitation[],
  uncertainFields: UncertainField[],
  warnings: string[]
): { validStudy: StudyPlan | null; validationErrors: StudyValidationError[] } {
  const runtime = asStudyPlanV1(parsed);

  if (parsed.ok && parsed.schemaVersion === 1) {
    return {
      validStudy: runtime.ok ? runtime.study : null,
      validationErrors: runtime.ok ? [] : runtime.errors,
    };
  }

  const isV2Draft = looksLikeStudyPlanV2(studyDraft) || (parsed.ok && parsed.schemaVersion === 2);
  if (!isV2Draft) {
    return {
      validStudy: runtime.ok ? runtime.study : null,
      validationErrors: runtime.ok ? [] : runtime.errors,
    };
  }

  pushUniqueWarning(warnings, V2_EXTRACTION_RUNTIME_WARNING);

  const unresolved = collectUnresolvedRules(studyDraft, parsed);
  if (unresolved.length > 0) {
    pushUniqueWarning(warnings, UNRESOLVED_APPLICABILITY_WARNING);
  }

  for (const [index, rule] of unresolved.entries()) {
    const path =
      pathForRuleId(studyDraft, rule.ruleId) ??
      (parsed.ok && parsed.schemaVersion === 2
        ? unresolvedPathOnParsed(parsed.study.unresolvedRules, rule, index)
        : `unresolvedRules[${index}]`);
    pushUniqueFlag(uncertainFields, {
      path,
      severity: rule.reason === "missing_allocation" ? "missing" : "uncertain",
      reason: rule.message,
      suggestedAction: SUGGESTED_ACTION_BY_REASON[rule.reason],
    });
  }

  if (hasNonSharedApplicability(studyDraft, parsed)) {
    flagMissingCitationCoverage(
      citations,
      uncertainFields,
      ["applicability"],
      {
        path: "scheduleRules",
        severity: "missing",
        reason:
          "Scoped visit or collection rules were extracted without a source citation for applicability.",
        suggestedAction:
          "Cite the lab-manual excerpt that limits the visit or tube to specific arms or cohorts.",
      }
    );
  }

  if (hasPopulationCatalog(studyDraft, parsed)) {
    flagMissingCitationCoverage(
      citations,
      uncertainFields,
      ["populations", "allocations"],
      {
        path: "populations",
        severity: "missing",
        reason: "Arms, cohorts, or allocation were extracted without a source citation.",
        suggestedAction:
          "Cite the protocol text that names each arm or cohort and the enrollment split.",
      }
    );
  }

  if (!parsed.ok && parsed.errors.some((error) => error.path.includes("allocations"))) {
    pushUniqueFlag(uncertainFields, {
      path: "populations.allocations",
      severity: "missing",
      reason:
        "Allocation counts or proportions were missing, mixed, or did not match the study enrollment total. Equal 1:1 allocation was not inferred.",
      suggestedAction: SUGGESTED_ACTION_BY_REASON.missing_allocation,
    });
  }

  return {
    validStudy: null,
    validationErrors: runtime.ok ? [] : runtime.errors,
  };
}

function collectUnresolvedRules(
  studyDraft: unknown,
  parsed: ParseStudyResult
): UnresolvedRule[] {
  if (parsed.ok && parsed.schemaVersion === 2) {
    return parsed.study.unresolvedRules;
  }
  return mergeUnresolvedRules(
    parseRawUnresolvedRules(studyDraft),
    detectUnresolvedPredicatesFromDraft(studyDraft)
  );
}

function parseRawUnresolvedRules(studyDraft: unknown): UnresolvedRule[] {
  if (!isRecord(studyDraft) || !Array.isArray(studyDraft.unresolvedRules)) {
    return [];
  }
  const out: UnresolvedRule[] = [];
  for (const item of studyDraft.unresolvedRules.slice(0, 80)) {
    if (!isRecord(item)) continue;
    const ruleId = typeof item.ruleId === "string" ? item.ruleId.trim() : "";
    const message = typeof item.message === "string" ? item.message.trim() : "";
    const reasonRaw = typeof item.reason === "string" ? item.reason : "";
    if (!ruleId || !message || !UNRESOLVED_REASON_SET.has(reasonRaw)) continue;
    const rule: UnresolvedRule = {
      ruleId,
      reason: reasonRaw as UnresolvedRuleReason,
      message,
    };
    if (isRecord(item.citation)) {
      const excerpt =
        typeof item.citation.excerpt === "string" ? item.citation.excerpt.trim() : "";
      const page = item.citation.page;
      if (excerpt) {
        rule.citation = {
          excerpt,
          ...(typeof page === "number" && Number.isInteger(page) && page >= 1
            ? { page }
            : {}),
        };
      }
    }
    out.push(rule);
  }
  return out;
}

function unresolvedPathOnParsed(
  rules: UnresolvedRule[],
  rule: UnresolvedRule,
  fallbackIndex: number
): string {
  const index = rules.findIndex(
    (item) =>
      item.ruleId === rule.ruleId &&
      item.reason === rule.reason &&
      item.message === rule.message
  );
  return `unresolvedRules[${index >= 0 ? index : fallbackIndex}]`;
}

function hasPopulationCatalog(studyDraft: unknown, parsed: ParseStudyResult): boolean {
  if (parsed.ok && parsed.schemaVersion === 2) {
    return parsed.study.populations.arms.length > 0;
  }
  if (!isRecord(studyDraft) || !isRecord(studyDraft.populations)) return false;
  return Array.isArray(studyDraft.populations.arms) && studyDraft.populations.arms.length > 0;
}

function hasNonSharedApplicability(
  studyDraft: unknown,
  parsed: ParseStudyResult
): boolean {
  if (parsed.ok && parsed.schemaVersion === 2) {
    return parsed.study.scheduleRules.some(
      (visit) =>
        !isSharedApplicability(visit.applicability) ||
        visit.collections.some((collection) => !isSharedApplicability(collection.applicability))
    );
  }
  if (!isRecord(studyDraft) || !Array.isArray(studyDraft.scheduleRules)) return false;
  return studyDraft.scheduleRules.some((visit) => visitHasScopedApplicability(visit));
}

function visitHasScopedApplicability(visit: unknown): boolean {
  if (!isRecord(visit)) return false;
  if (isRecord(visit.applicability) && !isSharedApplicability(visit.applicability as RuleApplicability)) {
    return true;
  }
  if (!Array.isArray(visit.collections)) return false;
  return visit.collections.some(
    (collection) =>
      isRecord(collection) &&
      isRecord(collection.applicability) &&
      !isSharedApplicability(collection.applicability as RuleApplicability)
  );
}

function flagMissingCitationCoverage(
  citations: ExtractionCitation[],
  uncertainFields: UncertainField[],
  pathNeedles: string[],
  flag: UncertainField
): void {
  const covered = citations.some((citation) =>
    pathNeedles.some((needle) => citation.path.includes(needle))
  );
  if (!covered) {
    pushUniqueFlag(uncertainFields, flag);
  }
}
