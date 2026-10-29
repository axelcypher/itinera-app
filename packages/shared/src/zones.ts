// IANA time zones: validation and local-time ↔ instant conversion, for the server's calendar export
// and the client's forms alike (both only need Intl).

const formats = new Map<string, Intl.DateTimeFormat>();

/** Only region names ("Europe/Lisbon", "UTC", "Etc/GMT+1"); Intl would also take offsets like "+01:00". */
const ZONE_NAME = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;

function zoneFormat(zone: string): Intl.DateTimeFormat {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formats.set(zone, format);
  }
  return format;
}

/** The zone's canonical name ("europe/lisbon" → "Europe/Lisbon"), or null if the runtime does not know it. */
export function canonicalTimeZone(zone: string | null | undefined): string | null {
  const name = zone?.trim();
  if (!name || name.length > 64 || !ZONE_NAME.test(name)) return null;
  try {
    return zoneFormat(name).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export const isTimeZone = (zone: string | null | undefined): zone is string => canonicalTimeZone(zone) !== null;

/** The wall clock in a zone at an instant, as numbers (from parts, not from a locale's format string). */
function wallParts(zone: string, instant: number): Record<string, number> {
  const parts: Record<string, number> = {};
  for (const part of zoneFormat(zone).formatToParts(new Date(instant))) parts[part.type] = Number(part.value);
  return parts;
}

/** The zone's UTC offset in milliseconds at an instant. */
function zoneOffset(zone: string, instant: number): number {
  const parts = wallParts(zone, instant);
  const wall = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  return wall - Math.floor(instant / 1000) * 1000;
}

/** The local date ("YYYY-MM-DD") in a zone at an instant. */
export function zonedDate(instant: Date, zone: string): string {
  const { year, month, day } = wallParts(zone, instant.getTime());
  const pad = (n: number | undefined) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * The instant a local date and time in a zone stands for. When clocks fall back the earlier of the
 * two moments is taken; a time skipped when clocks spring forward is moved on by the gap (as calendar
 * apps and Temporal's "compatible" mode do).
 */
export function zonedToUtc(date: string, time: string, zone: string): Date {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const day = 86_400_000;
  const before = zoneOffset(zone, wall - day);
  const after = zoneOffset(zone, wall + day);
  const valid = [before, after].map((offset) => wall - offset).filter((utc) => wall - zoneOffset(zone, utc) === utc);
  return new Date(valid.length > 0 ? Math.min(...valid) : wall - before);
}

export interface ReservationZones {
  start: string | null;
  end: string | null;
}

/**
 * The zones of a reservation's start and end: its own `startZone` / `endZone`, else the fallback
 * (the place's or the trip's zone). One known zone serves both ends, so a start and an end are
 * either both real instants or both "floating" local times.
 */
export function reservationZones(details: Record<string, string>, fallback: string | null): ReservationZones {
  const start = canonicalTimeZone(details.startZone) ?? fallback;
  const end = canonicalTimeZone(details.endZone) ?? fallback;
  return { start: start ?? end, end: end ?? start };
}

/** A local "YYYY-MM-DDTHH:MM" as a comparable number: the real instant in a zone, else as if UTC. */
export function localInstant(dateTime: string, zone: string | null): number {
  const [date, time] = dateTime.split('T') as [string, string];
  return zone ? zonedToUtc(date, time, zone).getTime() : Date.parse(`${date}T${time}:00Z`);
}

/** Whether a reservation would end before it starts (across zones: a flight west may land "earlier"). */
export function endsBeforeStart(startAt: string | null, endAt: string | null, zones: ReservationZones): boolean {
  if (!startAt || !endAt) return false;
  return localInstant(endAt, zones.end) < localInstant(startAt, zones.start);
}
