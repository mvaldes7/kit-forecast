import type { UncertainField } from "./extraction.js";

export type FlagEditorTarget = "visits" | "tubeTypes" | "json";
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
function identityFieldForArrayKey(key: string): "id" | "code" | null {
  if (key === "visits" || key === "aliquots") return "id";
  if (key === "tubeTypes") return "code";
  return null;
}

function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Follow `path` on `original`, then find the same entity on `current`
 * (visit/aliquot by `id`, tube type by `code`, collections by index when
 * that visit's collection count is unchanged). Returns not-found when the
 * original item was removed or an unkeyed list was spliced.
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
    if (next?.kind === "index") {
      if (!isRecord(orig) || !isRecord(cur)) return { found: false };
      const origArr = orig[seg.key];
      const curArr = cur[seg.key];
      if (!Array.isArray(origArr) || !Array.isArray(curArr)) return { found: false };
      const origItem = origArr[next.index];
      if (origItem === undefined) return { found: false };
      const field = identityFieldForArrayKey(seg.key);
      if (field && isRecord(origItem) && typeof origItem[field] === "string" && origItem[field]) {
        const id = origItem[field];
        const match = curArr.find((item) => isRecord(item) && item[field] === id);
        if (match !== undefined) {
          orig = origItem;
          cur = match;
        } else if (
          field === "code" &&
          origArr.length === curArr.length &&
          curArr[next.index] !== undefined
        ) {
          orig = origItem;
          cur = curArr[next.index];
        } else {
          return { found: false };
        }
      } else {
        if (origArr.length !== curArr.length) return { found: false };
        const curItem = curArr[next.index];
        if (curItem === undefined) return { found: false };
        orig = origItem;
        cur = curItem;
      }
      i += 1;
      continue;
    }
    if (!isRecord(orig) || !isRecord(cur) || !(seg.key in orig) || !(seg.key in cur)) {
      return { found: false };
    }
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
  for (const seg of tokenizePath(path)) {
    if (seg.kind === "key") {
      if (!isRecord(cur) || !(seg.key in cur)) return { found: false };
      cur = cur[seg.key];
    } else {
      if (!Array.isArray(cur) || seg.index >= cur.length) return { found: false };
      cur = cur[seg.index];
    }
  }
  return { found: true, value: cur };
}

/**
 * A flag is corrected when the flagged field (or a nested field under it) changed
 * on the same entity. Bare array-slot diffs such as `visits[2]` from an
 * add/remove/reorder do not count. When original and current drafts are
 * provided, matching is by visit/aliquot `id` (and tube `code`) so a splice
 * cannot mark a later index's leaf as corrected.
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
    normalized === "visits" ||
    normalized.startsWith("visits[") ||
    normalized.startsWith("visits.")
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
  return "json";
}

export function visitIndexFromPath(path: string): number | null {
  const match = normalizeStudyPath(path).match(/^visits\[(\d+)\]/);
  if (!match) return null;
  const index = Number(match[1]);
  return Number.isInteger(index) ? index : null;
}

/**
 * DOM id of the structured editor control that best matches a flag path.
 * Falls back to the visit/tube card when the leaf is not a dedicated input.
 */
export function fieldElementIdFromPath(path: string): string | null {
  const normalized = normalizeStudyPath(path);
  const visitMatch = normalized.match(
    /^visits\[(\d+)\](?:\.collections\[(\d+)\])?(?:\.routing\.aliquots\[(\d+)\])?(?:\.(.+))?$/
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
    if (rest === "dayOffset") return `review-visit-${visitIndex}-day`;
    if (rest === "name") return `review-visit-${visitIndex}-name`;
    if (rest === "id") return `review-visit-${visitIndex}-id`;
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
