import { encodePolyline, lineLength, type ImportedTrack, type ImportedVisit, type LatLng } from '@itinera/shared';
import { instant, isLatLng, isoOffsetMinutes, localAtOffset, localInZone, moveKind, simplifyPath, tripDay } from './common';
import { baseName, type ExportFile } from './zip';

// Google Maps Timeline in its two shapes: the export from the phone (Timeline.json, since 2024;
// `semanticSegments`, local offsets in every time; iOS writes a bare array of the same segments) and
// the older Takeout "Semantic Location History" (one file per month, 2024_MAY.json; `timelineObjects`,
// UTC only).

/** Ways shorter than this without a recorded line are noise (a few steps inside a building). */
const MIN_BARE_TRACK_METERS = 50;
/** Stays shorter than this are a stop at a traffic light rather than a visit. */
const MIN_VISIT_MS = 5 * 60_000;

export interface TimelineResult {
  tracks: ImportedTrack[];
  visits: ImportedVisit[];
}

/** Whether a zip entry may hold a Timeline; the raw location records (often gigabytes) never do. */
export const isTimelineCandidate = (name: string) =>
  /\.json$/i.test(name) &&
  !/^records/i.test(baseName(name)) &&
  (/^\d{4}_[A-Z]+\.json$/i.test(baseName(name)) || /timeline|zeitachse|location.history|standortverlauf/i.test(name));

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asNumber = (value: unknown): number | null => {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

/** "35.6812°, 139.7671°" (Android) or "geo:35.6812,139.7671" (iOS). */
function parsePoint(value: unknown): LatLng | null {
  const text = typeof value === 'string' ? value : asObject(value)?.latLng;
  if (typeof text !== 'string') return null;
  const match = /(-?\d+(?:\.\d+)?)°?\s*,\s*(-?\d+(?:\.\d+)?)/.exec(text);
  if (!match) return null;
  const point = { lat: Number(match[1]), lng: Number(match[2]) };
  return isLatLng(point) ? point : null;
}

/** A track from its line (ends included) and times; null if it is too short to tell anything. */
function toTrack(
  kind: unknown,
  line: LatLng[],
  recorded: boolean,
  exportDistance: number | null,
  start: { ms: number; local: string },
  end: { ms: number; local: string },
): ImportedTrack | null {
  const points = simplifyPath(line);
  if (points.length === 0) return null;
  const distanceMeters = Math.round(exportDistance ?? lineLength(line));
  if (!recorded && distanceMeters < MIN_BARE_TRACK_METERS) return null;
  return {
    date: tripDay(start.local),
    kind: moveKind(kind),
    polyline: encodePolyline(points),
    distanceMeters,
    durationSeconds: Math.max(0, Math.round((end.ms - start.ms) / 1000)),
    startAt: start.local,
    endAt: end.local,
  };
}

const VISIT_NAMES: Record<string, string> = {
  HOME: 'Zuhause',
  INFERRED_HOME: 'Zuhause',
  WORK: 'Arbeit',
  INFERRED_WORK: 'Arbeit',
  SEARCHED_ADDRESS: 'Gesucht',
};

function visitName(candidate: Json): string {
  const name = candidate.name ?? asObject(candidate.placeLocation)?.name;
  if (typeof name === 'string' && name.trim()) return name.trim();
  const type = String(candidate.semanticType ?? '')
    .toUpperCase()
    .replace(/[^A-Z]+/g, '_');
  return VISIT_NAMES[type] ?? 'Aufenthalt';
}

// ------------------------------------------------------- phone export

interface TimedPoint extends LatLng {
  ms: number;
}

/** The first index whose time is not before `ms` (points sorted by time). */
function lowerBound(points: TimedPoint[], ms: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]!.ms < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The tracks and visits of the phone's export. Lines come as their own segments covering time
 * windows, independent of the activities: each activity takes the points inside its own time.
 */
export function parseSemanticSegments(segments: unknown[], timeZone: string | null): TimelineResult {
  const at = (segment: Json, key: 'startTime' | 'endTime') => {
    const raw = segment[key];
    const ms = instant(raw);
    if (ms === null) return null;
    const offset =
      (typeof raw === 'string' ? isoOffsetMinutes(raw) : null) ??
      asNumber(segment[key === 'startTime' ? 'startTimeTimezoneUtcOffsetMinutes' : 'endTimeTimezoneUtcOffsetMinutes']);
    return { ms, local: offset !== null ? localAtOffset(ms, offset) : localInZone(ms, timeZone) };
  };

  const path: TimedPoint[] = [];
  for (const raw of segments) {
    const segment = asObject(raw);
    if (!segment) continue;
    const segmentStart = instant(segment.startTime);
    for (const entry of asArray(segment.timelinePath)) {
      const item = asObject(entry);
      const point = parsePoint(item?.point);
      // iOS gives minutes from the segment's start instead of a time.
      const offsetMinutes = asNumber(item?.durationMinutesOffsetFromStartTime);
      const ms =
        instant(item?.time) ?? (segmentStart !== null && offsetMinutes !== null ? segmentStart + offsetMinutes * 60_000 : null);
      if (point && ms !== null) path.push({ ...point, ms });
    }
  }
  path.sort((a, b) => a.ms - b.ms);

  const result: TimelineResult = { tracks: [], visits: [] };
  for (const raw of segments) {
    const segment = asObject(raw);
    if (!segment) continue;
    const start = at(segment, 'startTime');
    const end = at(segment, 'endTime');
    if (!start || !end) continue;

    const activity = asObject(segment.activity);
    if (activity) {
      const from = parsePoint(activity.start);
      const to = parsePoint(activity.end);
      const inside = path.slice(lowerBound(path, start.ms), lowerBound(path, end.ms + 1)).map(({ lat, lng }) => ({ lat, lng }));
      const line = [...(from ? [from] : []), ...inside, ...(to ? [to] : [])];
      const candidate = asObject(activity.topCandidate);
      const track = toTrack(candidate?.type, line, inside.length > 0, asNumber(activity.distanceMeters), start, end);
      if (track) result.tracks.push(track);
    }

    const visit = asObject(segment.visit);
    if (visit) {
      const level = asNumber(visit.hierarchyLevel);
      const candidate = asObject(visit.topCandidate);
      const point = parsePoint(candidate?.placeLocation);
      if ((level !== null && level !== 0) || !candidate || !point || end.ms - start.ms < MIN_VISIT_MS) continue;
      const placeId = candidate.placeId ?? candidate.placeID;
      result.visits.push({
        date: tripDay(start.local),
        name: visitName(candidate),
        ...point,
        placeId: typeof placeId === 'string' && placeId ? placeId : null,
        startAt: start.local,
        endAt: end.local,
      });
    }
  }
  return result;
}

// ------------------------------------------------- Takeout month files

const e7 = (lat: unknown, lng: unknown): LatLng | null => {
  const a = asNumber(lat);
  const b = asNumber(lng);
  if (a === null || b === null) return null;
  const point = { lat: a / 1e7, lng: b / 1e7 };
  return isLatLng(point) ? point : null;
};

/** The times of a Takeout `duration`; local in `timeZone`, since the file has no offsets. */
function takeoutTimes(duration: unknown, timeZone: string | null) {
  const d = asObject(duration);
  const startMs = instant(d?.startTimestamp) ?? instant(d?.startTimestampMs);
  const endMs = instant(d?.endTimestamp) ?? instant(d?.endTimestampMs);
  if (startMs === null || endMs === null) return null;
  return {
    start: { ms: startMs, local: localInZone(startMs, timeZone) },
    end: { ms: endMs, local: localInZone(endMs, timeZone) },
  };
}

/** The tracks and visits of Takeout's monthly Semantic Location History. */
export function parseTimelineObjects(objects: unknown[], timeZone: string | null): TimelineResult {
  const result: TimelineResult = { tracks: [], visits: [] };
  for (const raw of objects) {
    const object = asObject(raw);
    const activity = asObject(object?.activitySegment);
    if (activity) {
      const times = takeoutTimes(activity.duration, timeZone);
      if (!times) continue;
      const start = asObject(activity.startLocation);
      const end = asObject(activity.endLocation);
      const from = e7(start?.latitudeE7, start?.longitudeE7);
      const to = e7(end?.latitudeE7, end?.longitudeE7);
      // The road-snapped waypoints draw better than the raw path; the raw path where there are none.
      const waypoints = asArray(asObject(activity.waypointPath)?.waypoints);
      const rawPoints = asArray(asObject(activity.simplifiedRawPath)?.points);
      const inside = (waypoints.length ? waypoints : rawPoints)
        .map((p) => e7(asObject(p)?.latE7, asObject(p)?.lngE7))
        .filter((p): p is LatLng => p !== null);
      const line = [...(from ? [from] : []), ...inside, ...(to ? [to] : [])];
      const distance = asNumber(activity.distance) ?? asNumber(asObject(activity.waypointPath)?.distanceMeters);
      const track = toTrack(activity.activityType, line, inside.length > 0, distance, times.start, times.end);
      if (track) result.tracks.push(track);
      continue;
    }
    const visit = asObject(object?.placeVisit);
    if (visit) {
      const times = takeoutTimes(visit.duration, timeZone);
      const location = asObject(visit.location);
      const point = e7(location?.latitudeE7, location?.longitudeE7) ?? e7(visit.centerLatE7, visit.centerLngE7);
      if (!times || !location || !point || times.end.ms - times.start.ms < MIN_VISIT_MS) continue;
      const name = [location.name, location.address].find((v): v is string => typeof v === 'string' && v.trim() !== '');
      result.visits.push({
        date: tripDay(times.start.local),
        name: name?.trim().split('\n')[0] ?? 'Aufenthalt',
        ...point,
        placeId: typeof location.placeId === 'string' && location.placeId ? location.placeId : null,
        startAt: times.start.local,
        endAt: times.end.local,
      });
    }
  }
  return result;
}

/** A Timeline file's tracks and visits; null if the text is no Timeline (or no JSON at all). */
export function parseTimeline(text: string, timeZone: string | null): TimelineResult | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (Array.isArray(data)) {
    // iOS: the segments without a wrapper; an empty array tells nothing.
    const looksLikeSegments = data.some((s) => asObject(s)?.startTime !== undefined);
    return looksLikeSegments ? parseSemanticSegments(data, timeZone) : null;
  }
  const root = asObject(data);
  if (Array.isArray(root?.semanticSegments)) return parseSemanticSegments(root.semanticSegments, timeZone);
  if (Array.isArray(root?.timelineObjects)) return parseTimelineObjects(root.timelineObjects, timeZone);
  return null;
}

/** The tracks and visits of all Timeline files among `files`; null if there is none. */
export async function readTimeline(files: ExportFile[], timeZone: string | null): Promise<TimelineResult | null> {
  const result: TimelineResult = { tracks: [], visits: [] };
  let usable = false;
  for (const file of files) {
    if (!/\.json$/i.test(file.name)) continue;
    const parsed = parseTimeline(await file.text(), timeZone);
    if (!parsed) continue;
    usable = true;
    result.tracks.push(...parsed.tracks);
    result.visits.push(...parsed.visits);
  }
  return usable ? result : null;
}
