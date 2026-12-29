import { normalizeStudyPath } from "./flagHandling.js";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function walkDiff(a: unknown, b: unknown, path: string, out: string[]): void {
  if (Object.is(a, b)) return;

  if (Array.isArray(a) && Array.isArray(b)) {
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i++) {
      const childPath = path ? `${path}[${i}]` : `[${i}]`;
      if (i >= a.length || i >= b.length) {
        out.push(childPath);
      } else {
        walkDiff(a[i], b[i], childPath, out);
      }
    }
    return;
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      const childPath = path ? `${path}.${key}` : key;
      if (!(key in a) || !(key in b)) {
        out.push(childPath);
      } else {
        walkDiff(a[key], b[key], childPath, out);
      }
    }
    return;
  }

  out.push(path || "$");
}

/**
 * Returns sorted semantic leaf paths that differ between two parsed JSON values.
 * Whitespace, indentation, or key-order formatting differences return an empty array.
 */
export function diffStudyValues(original: unknown, current: unknown): string[] {
  const changed: string[] = [];
  walkDiff(original, current, "", changed);
  return changed.sort();
}

/**
 * Returns true if any edited path matches a prefix/target path (e.g. citation path "visits[0]"
 * matches edited path "visits[0].dayOffset").
 */
export function isPathEdited(targetPath: string, editedPaths: readonly string[]): boolean {
  if (!targetPath || editedPaths.length === 0) return false;
  const target = normalizeStudyPath(targetPath);
  return editedPaths.some((raw) => {
    const path = normalizeStudyPath(raw);
    return (
      path === target ||
      path.startsWith(`${target}.`) ||
      path.startsWith(`${target}[`) ||
      target.startsWith(`${path}.`) ||
      target.startsWith(`${path}[`)
    );
  });
}
