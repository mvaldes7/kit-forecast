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

export function isFlagCorrected(flagPath: string, editedPaths: readonly string[]): boolean {
  return editedPaths.some((path) => pathsOverlap(flagPath, path));
}

export function resolveFlagStatus(
  flag: Pick<UncertainField, "path" | "severity" | "reason">,
  editedPaths: readonly string[],
  acceptedKeys: ReadonlySet<string>
): FlagStatus {
  if (isFlagCorrected(flag.path, editedPaths)) return "corrected";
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
  acceptedKeys: ReadonlySet<string>
): number {
  return flags.filter((flag) => resolveFlagStatus(flag, editedPaths, acceptedKeys) === "open")
    .length;
}
