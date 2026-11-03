import { addDays, DAY_START_HOUR, type LatLng, type MoveKind } from '@itinera/shared';

// Helpers the export parsers share: CSV cells, local wall-clock times, lines and travel kinds.

// ---------------------------------------------------------------- CSV

/** Rows of a CSV text: quoted fields (with commas, quotes and line breaks inside), CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}

/**
 * The index of the first column named like one of `names`, -1 if none: case and surrounding space
 * do not matter, and namespaced headers ("com.samsung.health.sleep.start_time") match by their last
 * dot-segment.
 */
export function columnIndex(header: string[], names: string[]): number {
  const wanted = names.map((n) => n.toLowerCase());
  const bare = header.map((h) => h.trim().toLowerCase());
  const exact = bare.findIndex((h) => wanted.includes(h));
  if (exact >= 0) return exact;
  return bare.findIndex((h) => wanted.includes(h.slice(h.lastIndexOf('.') + 1)));
}

/** A cell as a number; null when empty or not a number. */
export function cellNumber(row: string[], index: number): number | null {
  if (index < 0) return null;
  const cell = row[index]?.trim();
  if (!cell) return null;
  const value = Number(cell);
  return Number.isFinite(value) ? value : null;
}

// ------------------------------------------------------------- times

/** Formats an instant shifted to local wall-clock time (ms + offset) as YYYY-MM-DDTHH:mm. */
const wallClock = (shiftedMs: number) => new Date(shiftedMs).toISOString().slice(0, 16);

const zoneFormats = new Map<string, Intl.DateTimeFormat | null>();

function zoneFormat(timeZone: string): Intl.DateTimeFormat | null {
  if (!zoneFormats.has(timeZone)) {
    let format: Intl.DateTimeFormat | null = null;
    try {
      format = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
    } catch {
      // An unknown zone: such times stay in UTC, as without a zone.
    }
    zoneFormats.set(timeZone, format);
  }
  return zoneFormats.get(timeZone)!;
}

/** An instant as local time in `timeZone` (YYYY-MM-DDTHH:mm); UTC without a (known) zone. */
export function localInZone(ms: number, timeZone: string | null): string {
  const format = timeZone ? zoneFormat(timeZone) : null;
  if (!format) return wallClock(ms);
  const part: Record<string, string> = {};
  for (const { type, value } of format.formatToParts(new Date(ms))) part[type] = value;
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
}

/** An instant as local time at a fixed UTC offset in minutes. */
export const localAtOffset = (ms: number, offsetMinutes: number) => wallClock(ms + offsetMinutes * 60_000);

const OFFSET = /([+-])(\d{2}):?(\d{2})$/;

/** The UTC offset an ISO date-time states ("+09:00", "-0500"), in minutes; null for "Z" or none. */
export function isoOffsetMinutes(iso: string): number | null {
  const match = OFFSET.exec(iso.trim());
  if (!match || !/T\d/.test(iso)) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}

/** An instant from an ISO string or epoch milliseconds (number or digits); null if unreadable. */
export function instant(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  if (/^\d{10,}$/.test(value.trim())) return Number(value.trim());
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

// ------------------------------------------------------------- lines

/** The most points a way keeps: plenty for a map, small enough for many ways in one import. */
export const MAX_TRACK_POINTS = 500;

/**
 * A line fit for storing: consecutive repeats dropped (at polyline precision), then evenly sampled
 * down to `max` points, keeping the first and the last.
 */
export function simplifyPath(points: LatLng[], max = MAX_TRACK_POINTS): LatLng[] {
  const same = (a: LatLng, b: LatLng) =>
    Math.round(a.lat * 1e5) === Math.round(b.lat * 1e5) && Math.round(a.lng * 1e5) === Math.round(b.lng * 1e5);
  const distinct = points.filter((p, i) => i === 0 || !same(points[i - 1]!, p));
  if (distinct.length <= max) return distinct;
  const step = (distinct.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => distinct[Math.round(i * step)]!);
}

export const isLatLng = (p: { lat: number; lng: number }) =>
  Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

// ------------------------------------------------------------- kinds

const KINDS: [MoveKind, string[]][] = [
  ['walk', ['WALKING', 'ON_FOOT', 'WALK']],
  ['run', ['RUNNING']],
  ['bicycle', ['CYCLING', 'ON_BICYCLE']],
  ['car', ['IN_PASSENGER_VEHICLE', 'IN_VEHICLE', 'DRIVING', 'IN_TAXI', 'MOTORCYCLING', 'IN_CAR']],
  ['bus', ['IN_BUS']],
  ['train', ['IN_TRAIN']],
  ['subway', ['IN_SUBWAY']],
  ['tram', ['IN_TRAM']],
  ['ferry', ['IN_FERRY', 'BOATING', 'SAILING']],
  ['flight', ['FLYING', 'IN_FLIGHT']],
];

/** The kind of a Google activity type; iOS writes them in lower case with spaces ("in passenger vehicle"). */
export function moveKind(type: unknown): MoveKind {
  if (typeof type !== 'string') return 'other';
  const name = type
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]+/g, '_');
  return KINDS.find(([, names]) => names.includes(name))?.[0] ?? 'other';
}

/**
 * The trip day a local date-time belongs to: days start at DAY_START_HOUR, so the ride home at 00:30
 * still ends the evening before.
 */
export function tripDay(local: string): string {
  const date = local.slice(0, 10);
  return Number(local.slice(11, 13)) < DAY_START_HOUR ? addDays(date, -1) : date;
}
