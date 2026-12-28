const intFmt = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

const pctFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const shortDateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const fullDateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function formatInt(value: number): string {
  return intFmt.format(Math.round(value));
}

export function formatPct(value: number): string {
  return `${pctFmt.format(value)}%`;
}

const hoursFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function formatHours(value: number): string {
  return `${hoursFmt.format(value)} h`;
}

export function formatShortUtcDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return shortDateFmt.format(new Date(Date.UTC(y, m - 1, d)));
}

export function formatFullUtcDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return fullDateFmt.format(new Date(Date.UTC(y, m - 1, d)));
}
