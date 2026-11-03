import { addDays, type ImportedDay } from '@itinera/shared';
import { cellNumber, columnIndex, instant, localAtOffset, localInZone, parseCsv } from './common';
import { baseName, type ExportFile } from './zip';

// Samsung Health's "Persönliche Daten herunterladen": one CSV per data type, a metadata line
// ("com.samsung.shealth.tracker.pedometer_day_summary,6305001,4") above the header, often a trailing
// comma on every row, headers bare or namespaced ("com.samsung.health.sleep.start_time").

const STEPS_FILE = /^com\.samsung\.s?health\.tracker\.pedometer_day_summary\.[\d_]+\.csv$/i;
const SLEEP_FILE = /^com\.samsung\.s?health\.sleep\.[\d_]+\.csv$/i;

export function samsungFileKind(name: string): 'steps' | 'sleep' | null {
  const base = baseName(name);
  if (STEPS_FILE.test(base)) return 'steps';
  if (SLEEP_FILE.test(base)) return 'sleep';
  return null;
}

/** Header and data rows; the header is whichever of the first two rows has the `required` columns. */
function table(text: string, required: string[]): { header: string[]; rows: string[][] } | null {
  const rows = parseCsv(text);
  for (const at of [0, 1]) {
    const header = rows[at];
    if (header && required.every((name) => columnIndex(header, [name]) >= 0)) return { header, rows: rows.slice(at + 1) };
  }
  return null;
}

/** The calendar date of a day_time: epoch ms of the day's UTC midnight, or a written date. */
function dayDate(cell: string | undefined): string | null {
  const value = cell?.trim() ?? '';
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const ms = instant(value);
  return ms === null ? null : new Date(ms).toISOString().slice(0, 10);
}

/**
 * Steps and distance per day. Each device (and their combination) has its own row per day: the row
 * with the most steps counts, with its distance. Null if the text is not a pedometer day summary.
 */
export function parseSamsungSteps(text: string): ImportedDay[] | null {
  const parsed = table(text, ['day_time', 'step_count']);
  if (!parsed) return null;
  const { header, rows } = parsed;
  const dayCol = columnIndex(header, ['day_time']);
  const stepsCol = columnIndex(header, ['step_count']);
  const distanceCol = columnIndex(header, ['distance']);
  const days = new Map<string, ImportedDay>();
  for (const row of rows) {
    const date = dayDate(row[dayCol]);
    const steps = cellNumber(row, stepsCol);
    if (!date || steps === null) continue;
    const known = days.get(date);
    if (known && (known.steps ?? 0) >= steps) continue;
    const distance = cellNumber(row, distanceCol);
    days.set(date, {
      date,
      steps: Math.round(steps),
      ...(distance !== null ? { distanceMeters: Math.round(distance) } : {}),
    });
  }
  return [...days.values()];
}

/** One stretch of sleep, local times. */
export interface SleepSpan {
  start: string;
  end: string;
}

const UTC_OFFSET = /([+-])(\d{2}):?(\d{2})/;

/** "UTC+0900" in minutes; null if missing. */
function offsetMinutes(cell: string | undefined): number | null {
  const match = cell ? UTC_OFFSET.exec(cell) : null;
  if (!match) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}

/** "2024-05-01 14:30:00.000" (UTC) or epoch ms. */
const utcInstant = (cell: string | undefined) => {
  const value = cell?.trim() ?? '';
  return /^\d{4}-\d{2}-\d{2} /.test(value) ? instant(`${value.replace(' ', 'T')}Z`) : instant(value);
};

/**
 * The sleep stretches of a sleep file, converted to local time with each row's `time_offset` (with
 * `timeZone` where a row has none). Null if the text is not a sleep file.
 */
export function parseSamsungSleep(text: string, timeZone: string | null): SleepSpan[] | null {
  const parsed = table(text, ['start_time', 'end_time']);
  if (!parsed) return null;
  const { header, rows } = parsed;
  const startCol = columnIndex(header, ['start_time']);
  const endCol = columnIndex(header, ['end_time']);
  const offsetCol = columnIndex(header, ['time_offset']);
  const spans: SleepSpan[] = [];
  for (const row of rows) {
    const start = utcInstant(row[startCol]);
    const end = utcInstant(row[endCol]);
    if (start === null || end === null || end <= start) continue;
    const offset = offsetMinutes(row[offsetCol]);
    const local = (ms: number) => (offset !== null ? localAtOffset(ms, offset) : localInZone(ms, timeZone));
    spans.push({ start: local(start), end: local(end) });
  }
  return spans;
}

const NAP_MAX_MS = 3 * 3_600_000;

/**
 * Nights from sleep stretches: a stretch starting at noon or later belongs to that day's night, an
 * earlier one to the night before. Stretches of one night merge (earliest start, latest end); a
 * daytime nap (under 3 h, starting 10–18 h) is no night.
 */
export function sleepNights(spans: SleepSpan[]): ImportedDay[] {
  const nights = new Map<string, SleepSpan>();
  for (const span of spans) {
    const hour = Number(span.start.slice(11, 13));
    const length = Date.parse(`${span.end}Z`) - Date.parse(`${span.start}Z`);
    if (length < NAP_MAX_MS && hour >= 10 && hour < 18) continue;
    const date = span.start.slice(0, 10);
    const night = hour >= 12 ? date : addDays(date, -1);
    const known = nights.get(night);
    nights.set(
      night,
      known
        ? { start: span.start < known.start ? span.start : known.start, end: span.end > known.end ? span.end : known.end }
        : span,
    );
  }
  return [...nights].map(([date, { start, end }]) => ({ date, sleepStart: start, sleepEnd: end }));
}

/**
 * The days of a Samsung Health export: steps, distance and the night that starts on the day. Null if
 * none of the files is a pedometer day summary or sleep file.
 */
export async function readSamsung(files: ExportFile[], timeZone: string | null): Promise<ImportedDay[] | null> {
  const days = new Map<string, ImportedDay>();
  const spans: SleepSpan[] = [];
  let usable = false;
  for (const file of files) {
    const kind = samsungFileKind(file.name);
    if (kind === 'steps') {
      const parsed = parseSamsungSteps(await file.text());
      if (!parsed) continue;
      usable = true;
      // Two exports of the same days: the larger count wins, as for two devices.
      for (const day of parsed) if ((days.get(day.date)?.steps ?? -1) < day.steps!) days.set(day.date, day);
    } else if (kind === 'sleep') {
      const parsed = parseSamsungSleep(await file.text(), timeZone);
      if (!parsed) continue;
      usable = true;
      spans.push(...parsed);
    }
  }
  if (!usable) return null;
  for (const night of sleepNights(spans)) days.set(night.date, { ...days.get(night.date), ...night });
  return [...days.values()];
}
