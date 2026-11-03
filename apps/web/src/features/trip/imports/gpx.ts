import { lineLength, type LatLng } from '@itinera/shared';
import { instant, isLatLng, localInZone } from './common';

/** A day's recording at one point per second is a few MB; beyond this the browser would choke on it. */
export const MAX_GPX_CHARS = 50 * 1024 * 1024;

/** One way of a GPX file: a track (its segments joined) or a route. */
export interface GpxWay {
  /** The track's or route's own name; empty if it has none. */
  name: string;
  points: LatLng[];
  /** Along each segment, without the gaps between segments. */
  distanceMeters: number;
  /** From the first to the last timed point; null without times. */
  durationSeconds: number | null;
  /** Local date-times (YYYY-MM-DDTHH:mm) in `timeZone`, UTC without one. */
  startAt: string | null;
  endAt: string | null;
}

/** Direct children by local name, whatever namespace prefix the file uses. */
const children = (parent: Element, name: string) => Array.from(parent.children).filter((c) => c.localName === name);

/**
 * The tracks and routes of a GPX file. GPX times are UTC; they come back as local times in
 * `timeZone` (the trip's).
 */
export function parseGpx(text: string, timeZone: string | null = null): GpxWay[] {
  if (text.length > MAX_GPX_CHARS) throw new Error('Die GPX-Datei ist zu groß (höchstens 50 MB)');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const root = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length > 0 || root?.localName !== 'gpx') {
    throw new Error('Keine gültige GPX-Datei');
  }

  const way = (element: Element, segments: Element[][]): GpxWay | null => {
    let distanceMeters = 0;
    const points: LatLng[] = [];
    let first: number | null = null;
    let last: number | null = null;
    for (const segment of segments) {
      const line: LatLng[] = [];
      for (const pt of segment) {
        const point = { lat: Number(pt.getAttribute('lat')), lng: Number(pt.getAttribute('lon')) };
        if (pt.getAttribute('lat') === null || pt.getAttribute('lon') === null || !isLatLng(point)) continue;
        line.push(point);
        const time = instant(children(pt, 'time')[0]?.textContent?.trim());
        if (time === null) continue;
        // Not spread into Math.min: a long recording has more points than a call takes arguments.
        if (first === null || time < first) first = time;
        if (last === null || time > last) last = time;
      }
      distanceMeters += lineLength(line);
      for (const point of line) points.push(point);
    }
    if (points.length === 0) return null;
    return {
      name: children(element, 'name')[0]?.textContent?.trim() ?? '',
      points,
      distanceMeters: Math.round(distanceMeters),
      durationSeconds: first !== null && last !== null ? Math.round((last - first) / 1000) : null,
      startAt: first !== null ? localInZone(first, timeZone) : null,
      endAt: last !== null ? localInZone(last, timeZone) : null,
    };
  };

  const ways: GpxWay[] = [];
  for (const trk of children(root, 'trk')) {
    const found = way(
      trk,
      children(trk, 'trkseg').map((seg) => children(seg, 'trkpt')),
    );
    if (found) ways.push(found);
  }
  for (const rte of children(root, 'rte')) {
    const found = way(rte, [children(rte, 'rtept')]);
    if (found) ways.push(found);
  }
  if (ways.length === 0) throw new Error('Die GPX-Datei enthält keinen Weg');
  return ways;
}
