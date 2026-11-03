import { haversineMeters, type LatLng, type TransitLineMatch } from '@itinera/shared';
import { hopOnTrack, inJapan, inWholeNetwork, transitArea, transitGraph, type Network } from './network';

// Which lines a recorded way (a Google Maps Timeline activity by train, subway or tram) ran along:
// the way sampled every 200 m, each sample near the tracks of some lines, each stretch given to the
// line that stays near the way the longest.

const SAMPLE_METERS = 200;
const NEAR_METERS = 150;
/**
 * A line stays matched over up to a kilometre away from it: a sparse recording cuts curves short
 * (Ikebukuro → Mejiro drawn station to station runs 400 m off the Yamanote tracks).
 */
const MAX_GAP_SAMPLES = 5;
const MIN_STRETCH_METERS = 500;

const CELL_LAT = 0.002;
const CELL_LNG = 0.0025;

interface Segment {
  line: number;
  a: LatLng;
  b: LatLng;
}

interface SegmentIndex {
  segments: Segment[];
  cells: Map<string, number[]>;
}

let index: SegmentIndex | null = null;

/** The tracks of all lines (station to station where a service has no usable track), by grid cell. */
function segmentIndex(network: Network): SegmentIndex {
  if (index) return index;
  const segments: Segment[] = [];
  const seen = new Set<string>();
  const add = (line: number, a: LatLng, b: LatLng) => {
    const key = `${line}:${a.lat},${a.lng}:${b.lat},${b.lng}`;
    if (seen.has(key)) return;
    seen.add(key);
    segments.push({ line, a, b });
  };
  for (const service of network.services) {
    if (service.track) {
      const { points } = service.track;
      for (let i = 1; i < points.length; i++) add(service.line, points[i - 1]!, points[i]!);
    }
    for (let k = 0; k + 1 < service.stations.length; k++) {
      if (!hopOnTrack(network, service, k)) {
        add(service.line, network.stations[service.stations[k]!]!, network.stations[service.stations[k + 1]!]!);
      }
    }
  }
  const cells = new Map<string, number[]>();
  segments.forEach((segment, i) => {
    const y0 = Math.floor(Math.min(segment.a.lat, segment.b.lat) / CELL_LAT);
    const y1 = Math.floor(Math.max(segment.a.lat, segment.b.lat) / CELL_LAT);
    const x0 = Math.floor(Math.min(segment.a.lng, segment.b.lng) / CELL_LNG);
    const x1 = Math.floor(Math.max(segment.a.lng, segment.b.lng) / CELL_LNG);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const key = `${y}:${x}`;
        const list = cells.get(key);
        if (list) list.push(i);
        else cells.set(key, [i]);
      }
    }
  });
  index = { segments, cells };
  return index;
}

// Local plane in metres around the point: precise enough over a few hundred metres.
function distanceToSegment(p: LatLng, a: LatLng, b: LatLng): number {
  const kx = 111_320 * Math.cos((p.lat * Math.PI) / 180);
  const ky = 110_574;
  const ax = (a.lng - p.lng) * kx;
  const ay = (a.lat - p.lat) * ky;
  const dx = (b.lng - a.lng) * kx;
  const dy = (b.lat - a.lat) * ky;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Points every SAMPLE_METERS along the way (its ends included), with the distance along it. */
function sample(points: LatLng[]): { point: LatLng; along: number }[] {
  const samples = [{ point: points[0]!, along: 0 }];
  let along = 0;
  let next = SAMPLE_METERS;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const length = haversineMeters(a, b);
    while (next <= along + length) {
      const t = length > 0 ? (next - along) / length : 0;
      samples.push({ point: { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }, along: next });
      next += SAMPLE_METERS;
    }
    along += length;
  }
  if (along > samples[samples.length - 1]!.along) samples.push({ point: points[points.length - 1]!, along });
  return samples;
}

/** A recorded ride outside Tokyo and Kansai is a Shinkansen ride only this fast (the data has no other line there). */
const SHINKANSEN_RIDE_KMH = 100;

/**
 * The lines a recorded way ran along, longest first, with the metres travelled on each. Parts shorter
 * than 500 m are left out; empty when the way lies outside the network. Outside the areas with a
 * whole network only the Shinkansen is known: a ride there counts only at Shinkansen speed (`kmh`,
 * its average; unknown counts as not), so a local train beside it is not taken for it.
 */
export function matchLines(points: LatLng[], kmh: number | null = null): TransitLineMatch[] {
  const fast = kmh !== null && kmh >= SHINKANSEN_RIDE_KMH;
  if (points.length < 2 || !points.some(transitArea)) return [];
  const { network } = transitGraph();
  const { segments, cells } = segmentIndex(network);
  const samples = sample(points);

  // Per sample: the lines near it and how near.
  const near = samples.map(({ point }) => {
    const found = new Map<number, number>();
    // Every sample along the way, not only near stations: the grid decides what is near a line.
    if (!inJapan(point) || (!fast && !inWholeNetwork(point))) return found;
    const cy = Math.floor(point.lat / CELL_LAT);
    const cx = Math.floor(point.lng / CELL_LNG);
    const checked = new Set<number>();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const i of cells.get(`${cy + dy}:${cx + dx}`) ?? []) {
          if (checked.has(i)) continue;
          checked.add(i);
          const segment = segments[i]!;
          const d = distanceToSegment(point, segment.a, segment.b);
          if (d <= NEAR_METERS && d < (found.get(segment.line) ?? Infinity)) found.set(segment.line, d);
        }
      }
    }
    return found;
  });

  // Per line: its runs of samples near the way, short gaps bridged.
  const runs: { line: number; start: number; end: number; meters: number }[] = [];
  const lineSamples = new Map<number, number[]>();
  near.forEach((found, i) => {
    for (const line of found.keys()) {
      const list = lineSamples.get(line);
      if (list) list.push(i);
      else lineSamples.set(line, [i]);
    }
  });
  for (const [line, list] of lineSamples) {
    let start = list[0]!;
    let end = start;
    for (const i of list.slice(1)) {
      if (i - end <= MAX_GAP_SAMPLES + 1) {
        end = i;
        continue;
      }
      runs.push({ line, start, end, meters: samples[end]!.along - samples[start]!.along });
      start = end = i;
    }
    runs.push({ line, start, end, meters: samples[end]!.along - samples[start]!.along });
  }

  // Each stretch between two samples goes to the line whose run over it is longest (parallel tracks:
  // the line that stays with the way), ties to the nearer one. A limited express sharing the tracks
  // (踊り子 on the Tōkaidō Line) is the less likely ride: its run counts a little shorter.
  const weight = (run: (typeof runs)[number]) => run.meters * (network.lines[run.line]!.express ? 0.85 : 1);
  const nearness = (line: number, i: number) => (near[i]!.get(line) ?? NEAR_METERS) + (near[i + 1]!.get(line) ?? NEAR_METERS);
  const parts: { line: number; meters: number }[] = [];
  for (let i = 0; i + 1 < samples.length; i++) {
    let best: (typeof runs)[number] | null = null;
    for (const run of runs) {
      if (run.start > i || run.end < i + 1) continue;
      if (
        !best ||
        weight(run) > weight(best) ||
        (weight(run) === weight(best) && nearness(run.line, i) < nearness(best.line, i))
      ) {
        best = run;
      }
    }
    const meters = samples[i + 1]!.along - samples[i]!.along;
    const last = parts[parts.length - 1];
    const line = best ? best.line : -1;
    if (last && last.line === line) last.meters += meters;
    else parts.push({ line, meters });
  }

  const total = new Map<number, number>();
  for (const part of parts) {
    if (part.line < 0 || part.meters < MIN_STRETCH_METERS) continue;
    total.set(part.line, (total.get(part.line) ?? 0) + part.meters);
  }
  return [...total]
    .sort((a, b) => b[1] - a[1])
    .map(([lineIndex, meters]) => {
      const line = network.lines[lineIndex]!;
      return {
        lineId: line.id,
        lineName: line.name,
        lineNameEn: line.nameEn,
        operator: line.operator,
        lineRef: line.ref,
        lineKind: line.kind,
        color: line.color,
        meters: Math.round(meters),
      };
    });
}
