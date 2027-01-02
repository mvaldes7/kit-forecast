import type { UncertainField } from "./extraction.js";

export type FlagEditorTarget = "populations" | "visits" | "tubeTypes" | "unresolved" | "json";
export type FlagStatus = "open" | "accepted" | "corrected";

/**
 * Extraction citations and flags often prefix paths with `study.`;
 * semantic diffs from the JSON draft use unprefixed schema paths.
 */
export function normalizeStudyPath(path: string): string {
  const trimmed = path.trim();
  if (trimmed === "study") return "";
  return trimmed.startsWith("study.") ? trimmed.slice("study.".length) : trimmed;
}

export function flagKey(flag: Pick<UncertainField, "path" | "severity" | "reason">): string {
  return `${flag.path}::${flag.severity}::${flag.reason}`;
}

export function pathsOverlap(a: string, b: string): boolean {
  const left = normalizeStudyPath(a);
  const right = normalizeStudyPath(b);
  if (!left || !right) return left === right;
  return (
    left === right ||
    left.startsWith(`${right}.`) ||
    left.startsWith(`${right}[`) ||
    right.startsWith(`${left}.`) ||
    right.startsWith(`${left}[`)
  );
}

function isBareArraySlot(path: string): boolean {
  return /\[[0-9]+\]$/.test(path);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type PathSeg = { kind: "key"; key: string } | { kind: "index"; index: number };

function tokenizePath(path: string): PathSeg[] {
  const segs: PathSeg[] = [];
  const re = /([^.[\]]+)|\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(path)) !== null) {
    if (match[1] !== undefined) segs.push({ kind: "key", key: match[1] });
    else segs.push({ kind: "index", index: Number(match[2]) });
  }
  return segs;
}

/** Array keys whose items have a stable identity field. */
function identityFieldForArrayKey(key: string): "id" | "code" | "ruleId" | null {
  if (key === "visits" || key === "aliquots" || key === "arms" || key === "cohorts") return "id";
  if (key === "tubeTypes") return "code";
  if (key === "scheduleRules") return "ruleId";
  return null;
}

function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Same-index fallback after an identity rename: the candidate is only trusted
 * when every field except the identity key (and the flagged continuation, if
 * any) still matches. Removing a visit and adding another restores length, but
 * the new occupant is a different entity.
 */
function isPlausibleIdentityRename(
  origItem: Record<string, unknown>,
  candidate: Record<string, unknown>,
  identityField: "id" | "code" | "ruleId",
  flaggedContinuationKey: string | undefined
): boolean {
  const keys = new Set([...Object.keys(origItem), ...Object.keys(candidate)]);
  keys.delete(identityField);
  if (flaggedContinuationKey) keys.delete(flaggedContinuationKey);
  return [...keys].every((k) => jsonEqual(origItem[k], candidate[k]));
}

/**
 * Find the current item that corresponds to `origArr[index]`.
 * Visits/aliquots/tube types/arms/cohorts/scheduleRules match by `id`/`code`/`ruleId`,
 * then same index when length is unchanged and the slot still looks like an in-place rename.
 * Collections stay on the original slot: same index if the array was not
 * spliced (including a tubeCode edit), or same index still holding the
 * original tubeCode after an add.
 */
function matchArrayItem(
  arrayKey: string,
  origArr: readonly unknown[],
  curArr: readonly unknown[],
  index: number,
  flaggedContinuationKey: string | undefined
): { orig: unknown; cur: unknown } | null {
  const origItem = origArr[index];
  if (origItem === undefined) return null;

  const field = identityFieldForArrayKey(arrayKey);
  if (field && isRecord(origItem) && typeof origItem[field] === "string" && origItem[field]) {
    const id = origItem[field];
    const match = curArr.find((item) => isRecord(item) && item[field] === id);
    if (match !== undefined) return { orig: origItem, cur: match };
    if (origArr.length === curArr.length && isRecord(curArr[index])) {
      const candidate = curArr[index];
      if (isPlausibleIdentityRename(origItem, candidate, field, flaggedContinuationKey)) {
        return { orig: origItem, cur: candidate };
      }
    }
    return null;
  }

  const curItem = curArr[index];
  if (curItem === undefined) return null;
  if (origArr.length === curArr.length) {
    return { orig: origItem, cur: curItem };
  }
  if (
    arrayKey === "collections" &&
    isRecord(origItem) &&
    isRecord(curItem) &&
    typeof origItem.tubeCode === "string" &&
    origItem.tubeCode &&
    curItem.tubeCode === origItem.tubeCode
  ) {
    return { orig: origItem, cur: curItem };
  }
  return null;
}

/**
 * Follow `path` on `original`, then find the same entity on `current`.
 * The leaf key may be missing on either side (filled-in or cleared optional).
 * Returns not-found when the original item was removed or cannot be identified.
 */
function currentValueForFlagPath(
  original: unknown,
  current: unknown,
  path: string
): { found: false } | { found: true; value: unknown } {
  let orig: unknown = original;
  let cur: unknown = current;
  const segs = tokenizePath(path);
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg.kind !== "key") return { found: false };
    const next = segs[i + 1];
    const isLast = i === segs.length - 1;
    if (next?.kind === "index") {
      if (!isRecord(orig) || !isRecord(cur)) return { found: false };
      const origArr = orig[seg.key];
      const curArr = cur[seg.key];
      if (!Array.isArray(origArr) || !Array.isArray(curArr)) return { found: false };
      const afterIndex = segs[i + 2];
      const flaggedContinuationKey = afterIndex?.kind === "key" ? afterIndex.key : undefined;
      const matched = matchArrayItem(seg.key, origArr, curArr, next.index, flaggedContinuationKey);
      if (!matched) return { found: false };
      orig = matched.orig;
      cur = matched.cur;
      i += 1;
      continue;
    }
    if (!isRecord(orig) || !isRecord(cur)) return { found: false };
    if (isLast) {
      return { found: true, value: seg.key in cur ? cur[seg.key] : undefined };
    }
    if (!(seg.key in orig) || !(seg.key in cur)) return { found: false };
    orig = orig[seg.key];
    cur = cur[seg.key];
  }
  return { found: true, value: cur };
}

function originalValueForFlagPath(
  original: unknown,
  path: string
): { found: false } | { found: true; value: unknown } {
  let cur: unknown = original;
  const segs = tokenizePath(path);
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const isLast = i === segs.length - 1;
    if (seg.kind === "key") {
      if (!isRecord(cur)) return { found: false };
      if (!(seg.key in cur)) {
        return isLast ? { found: true, value: undefined } : { found: false };
      }
      cur = cur[seg.key];
    } else {
      if (!Array.isArray(cur) || seg.index >= cur.length) {
        return isLast ? { found: true, value: undefined } : { found: false };
      }
      cur = cur[seg.index];
    }
  }
  return { found: true, value: cur };
}

/**
 * A flag is corrected when the flagged field (or a nested field under it) changed
 * on the same entity, including filling in a previously missing leaf or clearing
 * an optional one. Bare array-slot diffs such as `visits[2]` from an
 * add/remove/reorder do not count. When original and current drafts are
 * provided, matching is by visit/aliquot `id`, tube `code`, or the original
 * collection slot so a splice cannot mark a later index's leaf as corrected.
 * An identity-keyed same-index fallback is only a rename, not a replacement.
 */
export function isFlagCorrected(
  flagPath: string,
  editedPaths: readonly string[],
  originalDraft?: unknown,
  currentDraft?: unknown
): boolean {
  const flag = normalizeStudyPath(flagPath);
  if (!flag) return false;

  if (originalDraft !== undefined && currentDraft !== undefined) {
    const orig = originalValueForFlagPath(originalDraft, flag);
    const cur = currentValueForFlagPath(originalDraft, currentDraft, flag);
    if (!orig.found || !cur.found) return false;
    return !jsonEqual(orig.value, cur.value);
  }

  return editedPaths.some((raw) => {
    const path = normalizeStudyPath(raw);
    if (!path) return false;
    if (path === flag) return true;
    if (path.startsWith(`${flag}.`) || path.startsWith(`${flag}[`)) return true;
    if (isBareArraySlot(path)) return false;
    return flag.startsWith(`${path}.`) || flag.startsWith(`${path}[`);
  });
}

export function resolveFlagStatus(
  flag: Pick<UncertainField, "path" | "severity" | "reason">,
  editedPaths: readonly string[],
  acceptedKeys: ReadonlySet<string>,
  originalDraft?: unknown,
  currentDraft?: unknown
): FlagStatus {
  if (isFlagCorrected(flag.path, editedPaths, originalDraft, currentDraft)) return "corrected";
  if (acceptedKeys.has(flagKey(flag))) return "accepted";
  return "open";
}

export function flagEditorTarget(path: string): FlagEditorTarget {
  const normalized = normalizeStudyPath(path);
  if (
    normalized === "populations" ||
    normalized.startsWith("populations.") ||
    normalized === "allocations" ||
    normalized.startsWith("allocations[") ||
    normalized === "arms" ||
    normalized.startsWith("arms[") ||
    normalized === "cohorts" ||
    normalized.startsWith("cohorts[")
  ) {
    return "populations";
  }
  if (
    normalized === "visits" ||
    normalized.startsWith("visits[") ||
    normalized.startsWith("visits.") ||
    normalized === "scheduleRules" ||
    normalized.startsWith("scheduleRules[") ||
    normalized.startsWith("scheduleRules.")
  ) {
    return "visits";
  }
  if (
    normalized === "tubeTypes" ||
    normalized.startsWith("tubeTypes[") ||
    normalized.startsWith("tubeTypes.")
  ) {
    return "tubeTypes";
  }
  if (
    normalized === "unresolvedRules" ||
    normalized.startsWith("unresolvedRules[")
  ) {
    return "unresolved";
  }
  return "json";
}

export function visitIndexFromPath(path: string): number | null {
  const match = normalizeStudyPath(path).match(/^(?:visits|scheduleRules)\[(\d+)\]/);
  if (!match) return null;
  const index = Number(match[1]);
  return Number.isInteger(index) ? index : null;
}

/**
 * DOM id of the structured editor control that best matches a flag path.
 * Falls back to the visit/tube/population card when the leaf is not a dedicated input.
 */
export function fieldElementIdFromPath(path: string): string | null {
  const normalized = normalizeStudyPath(path);
  const armMatch = normalized.match(/^populations\.arms\[(\d+)\](?:\.(.+))?$/);
  if (armMatch) {
    const idx = armMatch[1];
    const rest = armMatch[2] ?? "";
    if (rest === "name") return `review-arm-${idx}-name`;
    if (rest === "description") return `review-arm-${idx}-desc`;
    return `review-arm-${idx}-id`;
  }

  const cohortMatch = normalized.match(/^populations\.cohorts\[(\d+)\](?:\.(.+))?$/);
  if (cohortMatch) {
    const idx = cohortMatch[1];
    const rest = cohortMatch[2] ?? "";
    if (rest === "name") return `review-cohort-${idx}-name`;
    if (rest === "armId") return `review-cohort-${idx}-arm`;
    if (rest === "description") return `review-cohort-${idx}-desc`;
    return `review-cohort-${idx}-id`;
  }

  const allocMatch = normalized.match(/^populations\.allocations\[(\d+)\](?:\.(.+))?$/);
  if (allocMatch) {
    const idx = allocMatch[1];
    const rest = allocMatch[2] ?? "";
    if (rest === "subjectCount" || rest === "proportion") return `review-alloc-${idx}-value`;
    if (rest === "cohortId") return `review-alloc-${idx}-cohort`;
    return `review-alloc-${idx}-arm`;
  }

  if (normalized === "populations.allocations" || normalized === "allocations") {
    return "review-populations-allocations";
  }
  if (normalized === "populations") {
    return "review-populations";
  }

  const unresolvedMatch = normalized.match(/^unresolvedRules\[(\d+)\]/);
  if (unresolvedMatch) {
    return `review-unresolved-${unresolvedMatch[1]}`;
  }
  if (normalized === "unresolvedRules") {
    return "review-unresolved";
  }

  const visitMatch = normalized.match(
    /^(?:visits|scheduleRules)\[(\d+)\](?:\.collections\[(\d+)\])?(?:\.routing\.aliquots\[(\d+)\])?(?:\.(.+))?$/
  );
  if (visitMatch) {
    const visitIndex = visitMatch[1];
    const collectionIndex = visitMatch[2];
    const aliquotIndex = visitMatch[3];
    const rest = visitMatch[4] ?? "";
    if (aliquotIndex !== undefined) {
      if (rest === "stabilityHoursOverride") {
        return `review-aq-${visitIndex}-${collectionIndex}-${aliquotIndex}-stab`;
      }
      if (rest === "volumeMl") {
        return `review-aq-${visitIndex}-${collectionIndex}-${aliquotIndex}-vol`;
      }
      if (rest === "destinationId") {
        return `review-aq-${visitIndex}-${collectionIndex}-${aliquotIndex}-dest`;
      }
      if (rest === "storageOverride") {
        return `review-aq-${visitIndex}-${collectionIndex}-${aliquotIndex}-storage`;
      }
      if (rest === "id") {
        return `review-aq-${visitIndex}-${collectionIndex}-${aliquotIndex}-id`;
      }
      if (rest === "label") {
        return `review-aq-${visitIndex}-${collectionIndex}-${aliquotIndex}-label`;
      }
      return `review-aq-${visitIndex}-${collectionIndex}-${aliquotIndex}-id`;
    }
    if (collectionIndex !== undefined) {
      if (rest.startsWith("applicability")) {
        return `review-col-${visitIndex}-${collectionIndex}-applicability`;
      }
      if (rest.startsWith("stabilityHours")) {
        return `review-col-${visitIndex}-${collectionIndex}-stability`;
      }
      if (rest.startsWith("storageCondition")) {
        return `review-col-${visitIndex}-${collectionIndex}-storage`;
      }
      if (rest.startsWith("tubeCode") || rest.startsWith("tubesPerVisit")) {
        return `review-col-${visitIndex}-${collectionIndex}-tube`;
      }
      if (rest.startsWith("routing")) {
        return `review-col-${visitIndex}-${collectionIndex}-routing`;
      }
      return `review-col-${visitIndex}-${collectionIndex}-tube`;
    }
    if (rest.startsWith("applicability")) return `review-visit-${visitIndex}-applicability`;
    if (rest === "dayOffset") return `review-visit-${visitIndex}-day`;
    if (rest === "name" || rest === "visitName") return `review-visit-${visitIndex}-name`;
    if (rest === "id" || rest === "visitId") return `review-visit-${visitIndex}-id`;
    if (rest === "isScreening") return `review-visit-${visitIndex}-screening`;
    return `review-visit-${visitIndex}-name`;
  }

  const tubeMatch = normalized.match(/^tubeTypes\[(\d+)\](?:\.(.+))?$/);
  if (tubeMatch) {
    const tubeIndex = tubeMatch[1];
    const rest = tubeMatch[2] ?? "";
    if (rest === "defaultStabilityHours") return `review-tube-${tubeIndex}-stability`;
    if (rest === "defaultStorage") return `review-tube-${tubeIndex}-storage`;
    if (rest === "label") return `review-tube-${tubeIndex}-label`;
    if (rest === "volumeMl") return `review-tube-${tubeIndex}-volume`;
    if (rest === "matrix") return `review-tube-${tubeIndex}-matrix`;
    return `review-tube-${tubeIndex}-code`;
  }

  return null;
}

export function tubeTypeIndexFromPath(path: string): number | null {
  const match = normalizeStudyPath(path).match(/^tubeTypes\[(\d+)\]/);
  if (!match) return null;
  const index = Number(match[1]);
  return Number.isInteger(index) ? index : null;
}

function resolveArrayItemIndex(
  arrayKey: string,
  origArr: unknown,
  curArr: unknown,
  origIndex: number,
  continuationKey: string | undefined
): number | null {
  if (!Array.isArray(origArr) || !Array.isArray(curArr)) return null;
  const origItem = origArr[origIndex];
  if (origItem === undefined) return null;

  const field = identityFieldForArrayKey(arrayKey);
  if (field && isRecord(origItem) && typeof origItem[field] === "string" && origItem[field]) {
    const id = origItem[field];
    const idx = curArr.findIndex((item) => isRecord(item) && item[field] === id);
    if (idx >= 0) return idx;
    if (origArr.length === curArr.length && isRecord(curArr[origIndex])) {
      const candidate = curArr[origIndex];
      if (isPlausibleIdentityRename(origItem, candidate, field, continuationKey)) {
        return origIndex;
      }
    }
    return null;
  }

  return origIndex < curArr.length ? origIndex : null;
}

function sectionElementIdForTarget(target: FlagEditorTarget): string {
  if (target === "populations") return "review-populations";
  if (target === "unresolved") return "review-unresolved";
  if (target === "visits") return "review-visits";
  if (target === "tubeTypes") return "review-tube-types";
  return "review-json-textarea";
}

export interface ResolvedJumpTarget {
  target: FlagEditorTarget;
  elementId: string;
  highlightVisitIndex: number | null;
  highlightTubeIndex: number | null;
}

/**
 * Resolve the DOM id and highlight index for a flag path against the current
 * edited draft so adding/removing visits or tube types does not jump to the
 * wrong slot. Falls back to the section heading when the entity was removed.
 */
export function resolveJumpTarget(
  flagPath: string,
  originalDraft?: unknown,
  currentDraft?: unknown
): ResolvedJumpTarget {
  const target = flagEditorTarget(flagPath);
  const normalized = normalizeStudyPath(flagPath);

  if (!isRecord(originalDraft) || !isRecord(currentDraft)) {
    const visitIndex = visitIndexFromPath(flagPath);
    const tubeIndex = tubeTypeIndexFromPath(flagPath);
    return {
      target,
      elementId:
        fieldElementIdFromPath(flagPath) ??
        (target === "visits" && visitIndex !== null
          ? `review-visit-${visitIndex}`
          : target === "tubeTypes" && tubeIndex !== null
            ? `review-tube-${tubeIndex}`
            : sectionElementIdForTarget(target)),
      highlightVisitIndex: target === "visits" ? visitIndex : null,
      highlightTubeIndex: target === "tubeTypes" ? tubeIndex : null,
    };
  }

  const visitMatch = normalized.match(
    /^(visits|scheduleRules)\[(\d+)\](?:\.collections\[(\d+)\](?:\.routing\.aliquots\[(\d+)\])?)?(?:\.(.+))?$/
  );
  if (visitMatch) {
    const arrayKey = visitMatch[1];
    const origVisitIdx = Number(visitMatch[2]);
    const origColIdx = visitMatch[3] !== undefined ? Number(visitMatch[3]) : null;
    const origAqIdx = visitMatch[4] !== undefined ? Number(visitMatch[4]) : null;
    const rest = visitMatch[5];
    const continuationKey =
      origColIdx === null && rest ? rest.split(".")[0] : undefined;

    const curVisitIdx = resolveArrayItemIndex(
      arrayKey,
      originalDraft[arrayKey],
      currentDraft[arrayKey],
      origVisitIdx,
      continuationKey
    );
    if (curVisitIdx === null) {
      return {
        target,
        elementId: "review-visits",
        highlightVisitIndex: null,
        highlightTubeIndex: null,
      };
    }

    let rewritten = normalized.replace(
      new RegExp(`^${arrayKey}\\[${origVisitIdx}\\]`),
      `${arrayKey}[${curVisitIdx}]`
    );

    if (origColIdx !== null && origAqIdx !== null) {
      const origVisits = originalDraft[arrayKey];
      const curVisits = currentDraft[arrayKey];
      const origVisit = Array.isArray(origVisits) ? origVisits[origVisitIdx] : undefined;
      const curVisit = Array.isArray(curVisits) ? curVisits[curVisitIdx] : undefined;
      const origCol =
        isRecord(origVisit) && Array.isArray(origVisit.collections)
          ? origVisit.collections[origColIdx]
          : undefined;
      const curCol =
        isRecord(curVisit) && Array.isArray(curVisit.collections)
          ? curVisit.collections[origColIdx]
          : undefined;
      const origAliquots =
        isRecord(origCol) && isRecord(origCol.routing) ? origCol.routing.aliquots : undefined;
      const curAliquots =
        isRecord(curCol) && isRecord(curCol.routing) ? curCol.routing.aliquots : undefined;
      const curAqIdx = resolveArrayItemIndex(
        "aliquots",
        origAliquots,
        curAliquots,
        origAqIdx,
        rest?.split(".")[0]
      );
      if (curAqIdx === null) {
        return {
          target,
          elementId: `review-visit-${curVisitIdx}`,
          highlightVisitIndex: curVisitIdx,
          highlightTubeIndex: null,
        };
      }
      rewritten = rewritten.replace(
        `.routing.aliquots[${origAqIdx}]`,
        `.routing.aliquots[${curAqIdx}]`
      );
    }

    return {
      target,
      elementId: fieldElementIdFromPath(rewritten) ?? `review-visit-${curVisitIdx}`,
      highlightVisitIndex: curVisitIdx,
      highlightTubeIndex: null,
    };
  }

  const tubeMatch = normalized.match(/^tubeTypes\[(\d+)\](?:\.(.+))?$/);
  if (tubeMatch) {
    const origTubeIdx = Number(tubeMatch[1]);
    const continuationKey = tubeMatch[2]?.split(".")[0];
    const curTubeIdx = resolveArrayItemIndex(
      "tubeTypes",
      originalDraft.tubeTypes,
      currentDraft.tubeTypes,
      origTubeIdx,
      continuationKey
    );
    if (curTubeIdx === null) {
      return {
        target,
        elementId: "review-tube-types",
        highlightVisitIndex: null,
        highlightTubeIndex: null,
      };
    }
    const rewritten = normalized.replace(`tubeTypes[${origTubeIdx}]`, `tubeTypes[${curTubeIdx}]`);
    return {
      target,
      elementId: fieldElementIdFromPath(rewritten) ?? `review-tube-${curTubeIdx}`,
      highlightVisitIndex: null,
      highlightTubeIndex: curTubeIdx,
    };
  }

  const popMatch = normalized.match(/^populations\.(arms|cohorts)\[(\d+)\](?:\.(.+))?$/);
  if (popMatch) {
    const subKey = popMatch[1];
    const origIdx = Number(popMatch[2]);
    const origPop = isRecord(originalDraft.populations) ? originalDraft.populations : undefined;
    const curPop = isRecord(currentDraft.populations) ? currentDraft.populations : undefined;
    const curIdx = resolveArrayItemIndex(
      subKey,
      origPop?.[subKey],
      curPop?.[subKey],
      origIdx,
      popMatch[3]?.split(".")[0]
    );
    if (curIdx === null) {
      return {
        target,
        elementId: "review-populations",
        highlightVisitIndex: null,
        highlightTubeIndex: null,
      };
    }
    const rewritten = normalized.replace(
      `populations.${subKey}[${origIdx}]`,
      `populations.${subKey}[${curIdx}]`
    );
    return {
      target,
      elementId: fieldElementIdFromPath(rewritten) ?? "review-populations",
      highlightVisitIndex: null,
      highlightTubeIndex: null,
    };
  }

  return {
    target,
    elementId: fieldElementIdFromPath(flagPath) ?? sectionElementIdForTarget(target),
    highlightVisitIndex: null,
    highlightTubeIndex: null,
  };
}

export function countOpenFlags(
  flags: readonly UncertainField[],
  editedPaths: readonly string[],
  acceptedKeys: ReadonlySet<string>,
  originalDraft?: unknown,
  currentDraft?: unknown
): number {
  return flags.filter(
    (flag) => resolveFlagStatus(flag, editedPaths, acceptedKeys, originalDraft, currentDraft) === "open"
  ).length;
}
