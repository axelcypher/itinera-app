import type { ImportedDay } from '@itinera/shared';
import { cellNumber, columnIndex, parseCsv } from './common';
import { baseName, type ExportFile } from './zip';

// Google Fit's daily metrics from Google Takeout: one row per day ("Fit/Daily activity metrics/Daily
// activity metrics.csv", in a German Takeout "Fit/Tägliche Aktivitätsmesswerte/…"). The folder's
// per-day files (2024-05-01.csv) hold 15-minute intervals without a date column and are skipped.

const DATE_COLUMNS = ['Date', 'Datum'];
const STEP_COLUMNS = ['Step count', 'Schrittzahl', 'Anzahl der Schritte'];
const DISTANCE_COLUMNS = ['Distance (m)', 'Distanz (m)'];

/** Whether a file (or zip entry) may be the daily metrics; the header decides. */
export const isFitCandidate = (name: string) => /\.csv$/i.test(name) && !/^\d{4}-\d{2}-\d{2}/.test(baseName(name));

/** Steps and distance per day; null if the header is not the daily metrics'. */
export function parseFitDaily(text: string): ImportedDay[] | null {
  const [header, ...rows] = parseCsv(text);
  if (!header) return null;
  const dateCol = columnIndex(header, DATE_COLUMNS);
  const stepsCol = columnIndex(header, STEP_COLUMNS);
  const distanceCol = columnIndex(header, DISTANCE_COLUMNS);
  if (dateCol < 0 || (stepsCol < 0 && distanceCol < 0)) return null;
  const days: ImportedDay[] = [];
  for (const row of rows) {
    const date = row[dateCol]?.trim().slice(0, 10) ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const steps = cellNumber(row, stepsCol);
    const distance = cellNumber(row, distanceCol);
    if (steps === null && distance === null) continue;
    days.push({
      date,
      ...(steps !== null ? { steps: Math.round(steps) } : {}),
      ...(distance !== null ? { distanceMeters: Math.round(distance) } : {}),
    });
  }
  return days;
}

/** The days of the daily metrics files among `files`; null if there is none. */
export async function readFit(files: ExportFile[]): Promise<ImportedDay[] | null> {
  const days = new Map<string, ImportedDay>();
  let usable = false;
  for (const file of files) {
    if (!isFitCandidate(file.name)) continue;
    const parsed = parseFitDaily(await file.text());
    if (!parsed) continue;
    usable = true;
    // The same day in two files (two Takeouts picked together): the one with more steps.
    for (const day of parsed) if ((days.get(day.date)?.steps ?? -1) < (day.steps ?? 0)) days.set(day.date, day);
  }
  return usable ? [...days.values()] : null;
}
