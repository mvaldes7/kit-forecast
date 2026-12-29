import type { StorageCondition } from "./types.js";

const MAX_VISITS = 60;
const MAX_COLLECTIONS = 30;
const MAX_ALIQUOTS = 12;

export const STORAGE_OPTIONS: readonly StorageCondition[] = [
  "ambient",
  "refrigerated",
  "frozen_20",
  "ultra_low_80",
];

export function isDraftRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseDraftRecord(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return isDraftRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export function stringifyDraft(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function applyDraftUpdate(
  text: string,
  updater: (draft: Record<string, unknown>) => void
): string | null {
  const draft = parseDraftRecord(text);
  if (!draft) return null;
  updater(draft);
  return stringifyDraft(draft);
}

function asArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

function recordAt(list: unknown[] | null, index: number): Record<string, unknown> | null {
  if (!list || index < 0 || index >= list.length) return null;
  const item = list[index];
  return isDraftRecord(item) ? item : null;
}

export function visitList(draft: Record<string, unknown>): unknown[] | null {
  return asArray(draft.visits);
}

export function tubeTypeList(draft: Record<string, unknown>): unknown[] | null {
  return asArray(draft.tubeTypes);
}

function collectionList(visit: Record<string, unknown>): unknown[] | null {
  return asArray(visit.collections);
}

export function readNamedIds(
  list: unknown[] | null,
  idKey: "id" | "code"
): Array<{ id: string; name: string }> {
  if (!list) return [];
  const out: Array<{ id: string; name: string }> = [];
  for (const item of list) {
    if (!isDraftRecord(item)) continue;
    const id = item[idKey];
    if (typeof id !== "string" || id.trim() === "") continue;
    const name =
      typeof item.name === "string" && item.name.trim()
        ? item.name
        : typeof item.label === "string" && item.label.trim()
          ? item.label
          : id;
    out.push({ id, name });
  }
  return out;
}

export function readDestinationOptions(
  draft: Record<string, unknown>
): Array<{ id: string; name: string }> {
  return readNamedIds(asArray(draft.destinations), "id");
}

export function readTubeTypeOptions(
  draft: Record<string, unknown>
): Array<{ id: string; name: string; defaultStorage?: string; defaultStabilityHours?: number }> {
  const list = tubeTypeList(draft);
  if (!list) return [];
  return list.flatMap((item) => {
    if (!isDraftRecord(item) || typeof item.code !== "string" || item.code.trim() === "") {
      return [];
    }
    return [
      {
        id: item.code,
        name: typeof item.label === "string" && item.label.trim() ? item.label : item.code,
        defaultStorage: typeof item.defaultStorage === "string" ? item.defaultStorage : undefined,
        defaultStabilityHours:
          typeof item.defaultStabilityHours === "number" ? item.defaultStabilityHours : undefined,
      },
    ];
  });
}

function uniqueSuffix(prefix: string, existing: Set<string>): string {
  let n = existing.size + 1;
  let candidate = `${prefix}${n}`;
  while (existing.has(candidate)) {
    n += 1;
    candidate = `${prefix}${n}`;
  }
  return candidate;
}

function visitIds(draft: Record<string, unknown>): Set<string> {
  const ids = new Set<string>();
  for (const visit of visitList(draft) ?? []) {
    if (isDraftRecord(visit) && typeof visit.id === "string") ids.add(visit.id);
  }
  return ids;
}

export function defaultCollection(draft: Record<string, unknown>): Record<string, unknown> {
  const tubes = readTubeTypeOptions(draft);
  const dests = readDestinationOptions(draft);
  const tube = tubes[0];
  return {
    tubeCode: tube?.id ?? "TUBE",
    tubesPerVisit: 1,
    storageCondition: tube?.defaultStorage ?? "refrigerated",
    stabilityHours: tube?.defaultStabilityHours ?? 24,
    routing: {
      mode: "direct",
      destinationId: dests[0]?.id ?? "",
    },
  };
}

export function setVisitField(
  draft: Record<string, unknown>,
  visitIndex: number,
  key: "id" | "name" | "dayOffset" | "isScreening",
  value: string | number | boolean
): void {
  const visit = recordAt(visitList(draft), visitIndex);
  if (!visit) return;
  visit[key] = value;
}

export function addVisit(draft: Record<string, unknown>): void {
  const visits = visitList(draft);
  if (!visits || visits.length >= MAX_VISITS) return;
  visits.push({
    id: uniqueSuffix("V", visitIds(draft)),
    name: "New visit",
    dayOffset: 0,
    isScreening: false,
    collections: [defaultCollection(draft)],
  });
}

export function removeVisit(draft: Record<string, unknown>, visitIndex: number): void {
  const visits = visitList(draft);
  if (!visits || visits.length <= 1) return;
  if (visitIndex < 0 || visitIndex >= visits.length) return;
  visits.splice(visitIndex, 1);
}

function collectionAt(
  draft: Record<string, unknown>,
  visitIndex: number,
  collectionIndex: number
): Record<string, unknown> | null {
  const visit = recordAt(visitList(draft), visitIndex);
  if (!visit) return null;
  return recordAt(collectionList(visit), collectionIndex);
}

export function setCollectionField(
  draft: Record<string, unknown>,
  visitIndex: number,
  collectionIndex: number,
  key: "tubeCode" | "tubesPerVisit" | "storageCondition" | "stabilityHours",
  value: string | number
): void {
  const collection = collectionAt(draft, visitIndex, collectionIndex);
  if (!collection) return;
  collection[key] = value;
}

export function addCollection(draft: Record<string, unknown>, visitIndex: number): void {
  const visit = recordAt(visitList(draft), visitIndex);
  if (!visit) return;
  const collections = collectionList(visit);
  if (!collections || collections.length >= MAX_COLLECTIONS) return;
  collections.push(defaultCollection(draft));
}

export function removeCollection(
  draft: Record<string, unknown>,
  visitIndex: number,
  collectionIndex: number
): void {
  const visit = recordAt(visitList(draft), visitIndex);
  if (!visit) return;
  const collections = collectionList(visit);
  if (!collections || collections.length <= 1) return;
  if (collectionIndex < 0 || collectionIndex >= collections.length) return;
  collections.splice(collectionIndex, 1);
}

function firstDestinationId(draft: Record<string, unknown>, fallback = ""): string {
  return readDestinationOptions(draft)[0]?.id ?? fallback;
}

export function setCollectionRoutingMode(
  draft: Record<string, unknown>,
  visitIndex: number,
  collectionIndex: number,
  mode: "direct" | "split"
): void {
  const collection = collectionAt(draft, visitIndex, collectionIndex);
  if (!collection) return;
  const dests = readDestinationOptions(draft);
  const current = collection.routing;

  if (mode === "direct") {
    let destinationId = dests[0]?.id ?? "";
    if (isDraftRecord(current) && current.mode === "direct" && typeof current.destinationId === "string") {
      destinationId = current.destinationId;
    } else if (isDraftRecord(current) && Array.isArray(current.aliquots)) {
      const first = current.aliquots[0];
      if (isDraftRecord(first) && typeof first.destinationId === "string") {
        destinationId = first.destinationId;
      }
    }
    collection.routing = { mode: "direct", destinationId };
    return;
  }

  if (
    isDraftRecord(current) &&
    current.mode === "split" &&
    Array.isArray(current.aliquots) &&
    current.aliquots.length >= 2
  ) {
    return;
  }

  const d0 = dests[0]?.id ?? "";
  const d1 = dests[1]?.id ?? d0;
  collection.routing = {
    mode: "split",
    aliquots: [
      { id: "alq-1", label: "Aliquot 1", destinationId: d0 },
      { id: "alq-2", label: "Aliquot 2", destinationId: d1 },
    ],
  };
}

export function setDirectDestination(
  draft: Record<string, unknown>,
  visitIndex: number,
  collectionIndex: number,
  destinationId: string
): void {
  const collection = collectionAt(draft, visitIndex, collectionIndex);
  if (!collection) return;
  collection.routing = { mode: "direct", destinationId };
}

function aliquotList(
  draft: Record<string, unknown>,
  visitIndex: number,
  collectionIndex: number
): unknown[] | null {
  const collection = collectionAt(draft, visitIndex, collectionIndex);
  if (!collection || !isDraftRecord(collection.routing)) return null;
  return asArray(collection.routing.aliquots);
}

export function setAliquotField(
  draft: Record<string, unknown>,
  visitIndex: number,
  collectionIndex: number,
  aliquotIndex: number,
  key: "id" | "label" | "destinationId" | "volumeMl" | "storageOverride" | "stabilityHoursOverride",
  value: string | number | undefined
): void {
  const aliquot = recordAt(aliquotList(draft, visitIndex, collectionIndex), aliquotIndex);
  if (!aliquot) return;
  if (value === undefined) {
    delete aliquot[key];
    return;
  }
  aliquot[key] = value;
}

export function addAliquot(
  draft: Record<string, unknown>,
  visitIndex: number,
  collectionIndex: number
): void {
  const aliquots = aliquotList(draft, visitIndex, collectionIndex);
  if (!aliquots || aliquots.length >= MAX_ALIQUOTS) return;
  const existing = new Set<string>();
  for (const item of aliquots) {
    if (isDraftRecord(item) && typeof item.id === "string") existing.add(item.id);
  }
  aliquots.push({
    id: uniqueSuffix("alq-", existing),
    label: `Aliquot ${aliquots.length + 1}`,
    destinationId: firstDestinationId(draft),
  });
}

export function removeAliquot(
  draft: Record<string, unknown>,
  visitIndex: number,
  collectionIndex: number,
  aliquotIndex: number
): void {
  const aliquots = aliquotList(draft, visitIndex, collectionIndex);
  if (!aliquots || aliquots.length <= 2) return;
  if (aliquotIndex < 0 || aliquotIndex >= aliquots.length) return;
  aliquots.splice(aliquotIndex, 1);
}

export function setTubeTypeField(
  draft: Record<string, unknown>,
  tubeIndex: number,
  key: "code" | "label" | "volumeMl" | "matrix" | "defaultStorage" | "defaultStabilityHours",
  value: string | number
): void {
  const tube = recordAt(tubeTypeList(draft), tubeIndex);
  if (!tube) return;
  if (key === "code") {
    if (typeof value !== "string" || value.trim() === "") return;
    const nextCode = value.trim();
    const previous = typeof tube.code === "string" ? tube.code : "";
    if (previous !== nextCode) {
      renameTubeCode(draft, previous, nextCode);
    }
    tube.code = nextCode;
    return;
  }
  tube[key] = value;
}

/**
 * Retarget collections and optional loss overrides from one committed tube code
 * to another. Callers must pass complete codes (not keystroke prefixes).
 */
export function renameTubeCode(draft: Record<string, unknown>, from: string, to: string): void {
  if (!from || !to || from === to) return;
  for (const visit of visitList(draft) ?? []) {
    if (!isDraftRecord(visit)) continue;
    for (const collection of collectionList(visit) ?? []) {
      if (isDraftRecord(collection) && collection.tubeCode === from) {
        collection.tubeCode = to;
      }
    }
  }
  if (
    isDraftRecord(draft.defaultAssumptions) &&
    isDraftRecord(draft.defaultAssumptions.tubeLossOverrides)
  ) {
    const overrides = draft.defaultAssumptions.tubeLossOverrides;
    if (!Object.prototype.hasOwnProperty.call(overrides, from)) return;
    if (!Object.prototype.hasOwnProperty.call(overrides, to)) {
      overrides[to] = overrides[from];
    }
    delete overrides[from];
  }
}

export function canAddVisit(draft: Record<string, unknown>): boolean {
  const visits = visitList(draft);
  return Boolean(visits && visits.length < MAX_VISITS);
}

export function canAddCollection(draft: Record<string, unknown>, visitIndex: number): boolean {
  const visit = recordAt(visitList(draft), visitIndex);
  if (!visit) return false;
  const collections = collectionList(visit);
  return Boolean(collections && collections.length < MAX_COLLECTIONS);
}

export function canAddAliquot(
  draft: Record<string, unknown>,
  visitIndex: number,
  collectionIndex: number
): boolean {
  const aliquots = aliquotList(draft, visitIndex, collectionIndex);
  return Boolean(aliquots && aliquots.length < MAX_ALIQUOTS);
}
