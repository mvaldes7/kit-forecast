const MS_PER_DAY = 86_400_000;

/**
 * Parses YYYY-MM-DD strictly in UTC midnight so daylight saving time never shifts dates.
 */
export function parseIsoDateUtc(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function addDaysUtc(utcMs: number, days: number): number {
  return utcMs + days * MS_PER_DAY;
}

/**
 * Returns the Monday 00:00 UTC timestamp for the ISO week containing utcMs.
 */
export function startOfWeekUtc(utcMs: number): number {
  const dt = new Date(utcMs);
  const day = dt.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return utcMs + diffToMonday * MS_PER_DAY;
}

export function formatIsoDateUtc(utcMs: number): string {
  const dt = new Date(utcMs);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function diffWeeksUtc(startWeekUtcMs: number, targetWeekUtcMs: number): number {
  return Math.round((targetWeekUtcMs - startWeekUtcMs) / (7 * MS_PER_DAY));
}
