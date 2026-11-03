import { encodePolyline, haversineMeters, lineLength, type LatLng, type TransitPlan, type TransitRide } from '@itinera/shared';
import {
  ALIGHT_MINUTES,
  DWELL_MINUTES,
  EdgeKind,
  hopOnTrack,
  stationsNear,
  transitGraph,
  walkMinutes,
  transitArea,
  WALK_DETOUR,
  type Graph,
  type Service,
} from './network';

// Public transport between two points on the Tokyo network: walk to a station, ride (and change),
// walk on. Times are estimates from distances and average speeds, not timetables.

/** No station within this distance of an end: no plan (the caller keeps its own estimate). */
const STATION_RADIUS_METERS = 1500;
/** Stations considered at each end, nearest first. */
const MAX_END_STATIONS = 20;
const MEMO_LIMIT = 5000;

/** A binary min-heap of nodes by cost (stale entries are skipped by the caller). */
class Heap {
  private nodes: number[] = [];
  private costs: number[] = [];
  get size() {
    return this.nodes.length;
  }
  push(node: number, cost: number) {
    const { nodes, costs } = this;
    let i = nodes.length;
    nodes.push(node);
    costs.push(cost);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (costs[parent]! <= cost) break;
      nodes[i] = nodes[parent]!;
      costs[i] = costs[parent]!;
      i = parent;
    }
    nodes[i] = node;
    costs[i] = cost;
  }
  pop(): [number, number] {
    const { nodes, costs } = this;
    const top: [number, number] = [nodes[0]!, costs[0]!];
    const lastNode = nodes.pop()!;
    const lastCost = costs.pop()!;
    if (nodes.length > 0) {
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        if (left >= nodes.length) break;
        const right = left + 1;
        const child = right < nodes.length && costs[right]! < costs[left]! ? right : left;
        if (costs[child]! >= lastCost) break;
        nodes[i] = nodes[child]!;
        costs[i] = costs[child]!;
        i = child;
      }
      nodes[i] = lastNode;
      costs[i] = lastCost;
    }
    return top;
  }
}

/** The points along a service between two of its stops: the track where it is usable, else the stations. */
function ridePoints(graph: Graph, service: Service, from: number, to: number): LatLng[] {
  const { stations } = graph.network;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const points: LatLng[] = [];
  const push = (p: LatLng) => {
    const last = points[points.length - 1];
    if (!last || last.lat !== p.lat || last.lng !== p.lng) points.push(p);
  };
  let k = lo;
  while (k < hi) {
    if (hopOnTrack(graph.network, service, k)) {
      let m = k + 1;
      while (m < hi && hopOnTrack(graph.network, service, m)) m++;
      for (const p of cutTrack(service.track!, service.at[k]!, service.at[m]!)) push(p);
      k = m;
    } else {
      push(stations[service.stations[k]!]!);
      push(stations[service.stations[k + 1]!]!);
      k++;
    }
  }
  return from <= to ? points : points.reverse();
}

/** The part of a track between two distances along it. */
function cutTrack(track: NonNullable<Service['track']>, from: number, to: number): LatLng[] {
  const { points, along } = track;
  const segmentAt = (m: number) => {
    let lo = 0;
    let hi = along.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (along[mid]! <= m) lo = mid;
      else hi = mid - 1;
    }
    return Math.max(0, lo);
  };
  const pointAt = (i: number, m: number): LatLng => {
    const a = points[i]!;
    const b = points[Math.min(i + 1, points.length - 1)]!;
    const span = (along[i + 1] ?? along[i]!) - along[i]!;
    const t = span > 0 ? Math.max(0, Math.min(1, (m - along[i]!) / span)) : 0;
    return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
  };
  const i = segmentAt(from);
  const j = segmentAt(to);
  const out = [pointAt(i, from)];
  for (let n = i + 1; n <= j; n++) out.push(points[n]!);
  out.push(pointAt(j, to));
  return out;
}

const stationName = (graph: Graph, station: number) => {
  const s = graph.network.stations[station]!;
  return s.nameEn ?? s.name;
};

interface RidePart {
  service: number;
  from: number;
  to: number;
  /** Getting to the platform and waiting. */
  board: number;
  /** On the train. */
  minutes: number;
}

function search(graph: Graph, from: LatLng, to: LatLng): TransitPlan | null {
  const starts = stationsNear(graph, from, STATION_RADIUS_METERS).slice(0, MAX_END_STATIONS);
  const ends = stationsNear(graph, to, STATION_RADIUS_METERS).slice(0, MAX_END_STATIONS);
  if (starts.length === 0 || ends.length === 0) return null;
  const walkAll = walkMinutes(haversineMeters(from, to));

  const { nodeCount, first, target, cost, kind } = graph;
  const dist = new Float64Array(nodeCount).fill(Infinity);
  const prev = new Int32Array(nodeCount).fill(-1);
  const prevKind = new Uint8Array(nodeCount);
  const endWalk = new Map<number, number>();
  for (const end of ends) endWalk.set(end.station, walkMinutes(end.meters));
  const heap = new Heap();
  for (const start of starts) {
    const minutes = walkMinutes(start.meters);
    if (minutes < dist[start.station]!) {
      dist[start.station] = minutes;
      heap.push(start.station, minutes);
    }
  }
  let best = walkAll;
  let bestEnd = -1;
  while (heap.size > 0) {
    const [node, d] = heap.pop();
    if (d > dist[node]!) continue;
    if (d >= best) break;
    const walk = endWalk.get(node);
    if (walk !== undefined && d + walk < best) {
      best = d + walk;
      bestEnd = node;
    }
    for (let e = first[node]!; e < first[node + 1]!; e++) {
      const next = target[e]!;
      const nd = d + cost[e]!;
      if (nd < dist[next]!) {
        dist[next] = nd;
        prev[next] = node;
        prevKind[next] = kind[e]!;
        heap.push(next, nd);
      }
    }
  }
  if (bestEnd < 0) return null;

  // Back along the path: rides between boarding and getting off, walks between stations.
  const path: number[] = [];
  for (let n = bestEnd; n >= 0; n = prev[n]!) path.push(n);
  path.reverse();
  const steps: ({ ride: RidePart } | { walk: [number, number] })[] = [];
  let ride: RidePart | null = null;
  for (let i = 1; i < path.length; i++) {
    const node = path[i]!;
    const via = prevKind[node]!;
    if (via === EdgeKind.Board) {
      const stop = graph.nodeStop[node]!;
      ride = { service: graph.nodeService[node]!, from: stop, to: stop, board: dist[node]! - dist[path[i - 1]!]!, minutes: 0 };
    } else if (via === EdgeKind.Ride && ride) {
      ride.to = graph.nodeStop[node]!;
      ride.minutes += dist[node]! - dist[path[i - 1]!]!;
    } else if (via === EdgeKind.Alight && ride) {
      steps.push({ ride });
      ride = null;
    } else if (via === EdgeKind.Walk) {
      steps.push({ walk: [path[i - 1]!, node] });
    }
  }
  if (!steps.some((step) => 'ride' in step)) return null;

  const { network } = graph;
  const startStation = path[0]!;
  const walkStart = haversineMeters(from, network.stations[startStation]!);
  const walkEnd = haversineMeters(network.stations[bestEnd]!, to);
  let walkStraight = walkStart + walkEnd;
  let minutes = walkMinutes(walkStart) + walkMinutes(walkEnd);
  const points: LatLng[] = [from];
  // Rides on one line in a row (changed from a local to a rapid train) are one ride, the change in its time.
  const merged: { line: number; from: number; to: number; stops: number; minutes: number; track: LatLng[] }[] = [];
  let afterWalk = true;
  for (const step of steps) {
    if ('walk' in step) {
      const meters = haversineMeters(network.stations[step.walk[0]]!, network.stations[step.walk[1]]!);
      walkStraight += meters;
      minutes += walkMinutes(meters);
      afterWalk = true;
      continue;
    }
    const part = step.ride;
    const service = network.services[part.service]!;
    const rideMinutes = part.minutes - DWELL_MINUTES;
    const track = ridePoints(graph, service, part.from, part.to);
    points.push(...track);
    minutes += part.board + ALIGHT_MINUTES + rideMinutes;
    const previous = merged[merged.length - 1];
    if (previous && !afterWalk && previous.line === service.line) {
      previous.to = service.stations[part.to]!;
      previous.stops += Math.abs(part.to - part.from);
      previous.minutes += part.board + ALIGHT_MINUTES + rideMinutes;
      previous.track.push(...track);
    } else {
      merged.push({
        line: service.line,
        from: service.stations[part.from]!,
        to: service.stations[part.to]!,
        stops: Math.abs(part.to - part.from),
        minutes: rideMinutes,
        track,
      });
    }
    afterWalk = false;
  }
  points.push(to);
  const rides: TransitRide[] = merged.map((ride) => {
    const line = network.lines[ride.line]!;
    return {
      lineId: line.id,
      lineName: line.name,
      lineNameEn: line.nameEn,
      operator: line.operator,
      color: line.color,
      kind: line.kind,
      fromStation: stationName(graph, ride.from),
      toStation: stationName(graph, ride.to),
      stops: ride.stops,
      minutes: Math.max(1, Math.round(ride.minutes)),
      polyline: encodePolyline(ride.track),
    };
  });
  if (minutes >= walkAll) return null;
  return {
    network: 'tokyo',
    minutes: Math.round(minutes),
    walkMeters: Math.round(walkStraight * WALK_DETOUR),
    rides,
    polyline: encodePolyline(points),
    distanceMeters: Math.round(lineLength(points)),
  };
}

const memo = new Map<string, TransitPlan | null>();
const memoKey = (from: LatLng, to: LatLng) =>
  `${from.lat.toFixed(4)},${from.lng.toFixed(4)};${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;

/**
 * Public transport from one point to another on the Tokyo rail network, door to door. Null when an
 * end lies outside the network, has no station within 1.5 km, or walking is as fast: the caller keeps
 * its own estimate then.
 */
export function planTransit(from: LatLng, to: LatLng): TransitPlan | null {
  if (!transitArea(from) || !transitArea(to)) return null;
  const key = memoKey(from, to);
  let plan = memo.get(key);
  if (plan === undefined) {
    plan = search(transitGraph(), from, to);
    if (memo.size >= MEMO_LIMIT) memo.delete(memo.keys().next().value!);
    memo.set(key, plan);
  }
  // A copy: the caller may change what it gets without changing the next answer.
  return plan && structuredClone(plan);
}
