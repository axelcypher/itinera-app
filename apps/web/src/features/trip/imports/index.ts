import {
  addDays,
  MAX_IMPORT_DAYS,
  MAX_IMPORT_TRACKS,
  MAX_IMPORT_VISITS,
  type ImportedDay,
  type ImportPayload,
  type ImportSource,
} from '@itinera/shared';
import { isFitCandidate, readFit } from './fit';
import { readSamsung, samsungFileKind } from './samsung';
import { isTimelineCandidate, readTimeline } from './timeline';
import { baseName, readExportFiles } from './zip';

export { parseGpx, type GpxWay } from './gpx';
export { readExportFiles, type ExportFile } from './zip';

export interface ImportRange {
  startDate: string;
  endDate: string;
  /** The trip's IANA zone: local times for exports that only have UTC; null keeps UTC. */
  timeZone: string | null;
}

/** What an import holds, for the preview before it is saved. */
export interface ImportSummary {
  /** Days with numbers (steps, distance or a night). */
  days: number;
  steps: number;
  tracks: number;
  /** Of the tracks, or of the days' own distances for health exports. */
  distanceMeters: number;
  visits: number;
  nights: number;
}

/**
 * The export these files come from, by their names; null when they do not tell (a "takeout.zip").
 * Names of zip entries (from readExportFiles) tell as much as loose files.
 */
export function detectSource(names: string[]): ImportSource | null {
  const bases = names.map(baseName);
  if (bases.some((n) => samsungFileKind(n) !== null || /^com\.samsung\.s?health\./i.test(n) || /samsung/i.test(n))) {
    return 'samsung';
  }
  if (names.some((n) => /daily activity metrics|tägliche aktivitätsmesswerte/i.test(n))) return 'fit';
  if (bases.some((n) => /^timeline\.json$|^location-history\.json$|^\d{4}_[A-Z]+\.json$/i.test(n))) return 'timeline';
  if (names.some((n) => /semantic location history|zeitachse/i.test(n))) return 'timeline';
  return null;
}

const EXPECTED: Record<ImportSource, string> = {
  samsung: 'Keine Samsung-Health-Dateien gefunden (erwartet: …pedometer_day_summary….csv oder …sleep….csv)',
  fit: 'Keine Google-Fit-Tageswerte gefunden (erwartet: „Daily activity metrics.csv“ bzw. „Tägliche Aktivitätsmesswerte.csv“ aus Google Takeout)',
  timeline:
    'Keine Google-Maps-Zeitachse gefunden (erwartet: Timeline.json vom Smartphone oder Monatsdateien wie 2024_MAY.json aus Google Takeout)',
};

/** Which zip entries each source reads: only these are inflated. */
const ACCEPT: Record<ImportSource, (name: string) => boolean> = {
  samsung: (name) => samsungFileKind(name) !== null,
  fit: isFitCandidate,
  timeline: isTimelineCandidate,
};

const byDate = (a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date);
const byStart = (a: { date: string; startAt: string | null }, b: { date: string; startAt: string | null }) =>
  (a.startAt ?? a.date).localeCompare(b.startAt ?? b.date);

/** Keeps the first of entries with the same key (the same file picked twice, months overlapping). */
function unique<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function checkCap(count: number, max: number, what: string) {
  if (count > max)
    throw new Error(`Zu viele ${what} für einen Import (${count}, höchstens ${max}) – bitte weniger Dateien wählen`);
}

/**
 * Reads the picked files (zips expanded) as an export of `source`, restricted to the trip: its days
 * and the day before, whose night leads into the trip. Throws a German message when no file fits or
 * the import is too large.
 */
export async function readImport(
  source: ImportSource,
  files: File[],
  range: ImportRange,
): Promise<{ payload: ImportPayload; summary: ImportSummary }> {
  const exportFiles = await readExportFiles(files, ACCEPT[source]);
  let days: ImportedDay[] = [];
  let payload: ImportPayload;
  if (source === 'timeline') {
    const result = await readTimeline(exportFiles, range.timeZone);
    if (!result) throw new Error(EXPECTED.timeline);
    payload = { source, days, ...result };
  } else {
    const read = source === 'samsung' ? await readSamsung(exportFiles, range.timeZone) : await readFit(exportFiles);
    if (!read) throw new Error(EXPECTED[source]);
    days = read;
    payload = { source, days, tracks: [], visits: [] };
  }

  const first = addDays(range.startDate, -1);
  const inRange = ({ date }: { date: string }) => date >= first && date <= range.endDate;
  payload = {
    source,
    days: payload.days.filter(inRange).sort(byDate),
    tracks: unique(payload.tracks.filter(inRange).sort(byStart), (t) => `${t.startAt}|${t.endAt}|${t.kind}`),
    visits: unique(payload.visits.filter(inRange).sort(byStart), (v) => `${v.startAt}|${v.endAt}|${v.lat}|${v.lng}`),
  };
  // What the server takes per field: a long name is cut, an id it would refuse is left out.
  payload.visits = payload.visits.map((v) => ({
    ...v,
    name: v.name.trim().slice(0, 200) || 'Aufenthalt',
    placeId: v.placeId && /^[A-Za-z0-9_-]{10,300}$/.test(v.placeId) ? v.placeId : null,
  }));
  checkCap(payload.days.length, MAX_IMPORT_DAYS, 'Tage');
  checkCap(payload.tracks.length, MAX_IMPORT_TRACKS, 'Wege');
  checkCap(payload.visits.length, MAX_IMPORT_VISITS, 'Aufenthalte');

  const sum = (values: (number | undefined)[]) => values.reduce<number>((total, v) => total + (v ?? 0), 0);
  const summary: ImportSummary = {
    days: payload.days.length,
    steps: sum(payload.days.map((d) => d.steps)),
    tracks: payload.tracks.length,
    distanceMeters: sum(payload.tracks.map((t) => t.distanceMeters)) + sum(payload.days.map((d) => d.distanceMeters)),
    visits: payload.visits.length,
    nights: payload.days.filter((d) => d.sleepStart).length,
  };
  // The server takes up to 16 MB per import; well before, the lines would be too many to show anyway.
  if (JSON.stringify(payload).length > MAX_PAYLOAD_CHARS) {
    throw new Error('Zu viele Daten für einen Import – bitte weniger Monate oder Dateien wählen');
  }
  return { payload, summary };
}

/** A little below the server's 16 MB limit for an import. */
export const MAX_PAYLOAD_CHARS = 15 * 1024 * 1024;
