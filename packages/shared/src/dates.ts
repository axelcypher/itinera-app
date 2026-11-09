// Calendar-date helpers working on plain ISO dates (YYYY-MM-DD) in UTC, so no time zone can shift a day.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export const MAX_TRIP_DAYS = 90;

export function isIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d);
}

function toUtcMs(value: string): number {
  if (!isIsoDate(value)) throw new RangeError(`Invalid ISO date: ${value}`);
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return fromUtcMs(toUtcMs(date) + days * DAY_MS);
}

/** Number of calendar days from start to end, both included. */
export function tripLength(startDate: string, endDate: string): number {
  return Math.round((toUtcMs(endDate) - toUtcMs(startDate)) / DAY_MS) + 1;
}

/** Days from one date to another: 1 to the next day, negative backwards. */
export const daysBetween = (from: string, to: string): number => tripLength(from, to) - 1;

export function eachDate(startDate: string, endDate: string): string[] {
  const length = tripLength(startDate, endDate);
  if (length < 1) return [];
  return Array.from({ length }, (_, i) => addDays(startDate, i));
}
