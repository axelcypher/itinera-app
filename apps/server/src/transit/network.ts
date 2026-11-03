import {
  decodePolyline,
  haversineMeters,
  TRANSIT_LINE_KINDS,
  type LatLng,
  type TransitLine,
  type TransitLineKind,
} from '@itinera/shared';
import { z } from 'zod';
import networkFile from './japan-network.json';

// The rail networks of greater Tokyo and Kansai and the Shinkansen lines of Japan from OpenStreetMap
// (scripts/build-japan-transit.mjs builds the data file), and the graph public transport is routed
// over: stations, the stops of every service, rides between consecutive stops, boarding and getting
// off, and short walks between stations.

/** Walking speed: 4.8 km/h. */
export const WALK_METERS_PER_MINUTE = 80;
/** Streets are not straight lines: walks are this much longer than the straight line. */
export const WALK_DETOUR = 1.3;
/** Getting to the platform and waiting for the train. */
export const BOARD_MINUTES = 3;
/** Getting off and out of the station (with BOARD_MINUTES the penalty of a transfer: 5 minutes). */
export const ALIGHT_MINUTES = 2;
/** The time a train stands at each stop (counted on arrival: the last one is the getting off). */
export const DWELL_MINUTES = 0.5;
/** Stations of different names this close are one transfer apart (e.g. 三越前 and 新日本橋). */
const TRANSFER_METERS = 250;
/**
 * Parts of one big station the data keeps apart (東京's Keiyō Line platforms lie 500 m from the
 * others) are one transfer apart too.
 */
const SAME_NAME_TRANSFER_METERS = 800;

/**
 * How a train runs from stop to stop, by line kind: minutes lost starting and braking per hop, and
 * the speed in between by the service's speed class (0 local, 1 rapid/express, 2 surcharged limited
 * express, 3 Shinkansen, 4 the commuter lines' specials such as 新快速). Tuned on timetables:
 * Ginza Line Shibuya → Asakusa 32 min, Yamanote loop 62 min, Yokosuka Line Kamakura → Tokyo 56 min,
 * Chūō Rapid Tokyo → Shinjuku 14 min, Midōsuji Line Namba → Umeda 8 min, JR Special Rapid Kyoto →
 * Osaka 29 min, Nozomi Tokyo → Shin-Osaka 2 h 27 min, Hayabusa Tokyo → Sendai 1 h 30 min.
 */
const RUNNING: Record<TransitLineKind, { hopMinutes: number; kmh: readonly [number, number, number, number, number] }> = {
  subway: { hopMinutes: 0.5, kmh: [60, 70, 70, 70, 80] },
  train: { hopMinutes: 0.7, kmh: [70, 80, 100, 260, 100] },
  monorail: { hopMinutes: 0.5, kmh: [50, 60, 60, 60, 60] },
  light_rail: { hopMinutes: 0.5, kmh: [35, 40, 40, 40, 40] },
  tram: { hopMinutes: 0.5, kmh: [22, 22, 22, 22, 22] },
};
const SHINKANSEN = 3;
/** Limited expresses and Shinkansen run a few times an hour and want a reserved seat: a longer wait. */
const EXTRA_WAIT_MINUTES = [0, 0, 8, 8, 0] as const;
/** A Shinkansen takes minutes to reach its 260–320 km/h and to stop again. */
const SHINKANSEN_HOP_MINUTES = 5.5;
/** Points this close to a Shinkansen station are worth a plan outside the areas with a whole network. */
export const SHINKANSEN_REACH_METERS = 3000;

export const walkMinutes = (straightMeters: number) => (straightMeters * WALK_DETOUR) / WALK_METERS_PER_MINUTE;

export interface Station extends LatLng {
  name: string;
  nameEn: string | null;
}

export interface Line {
  id: string;
  name: string;
  nameEn: string | null;
  operator: string | null;
  color: string | null;
  kind: TransitLineKind;
  /** The code on station signs ("G", "JY"), where it has one. */
  ref: string | null;
  /** Only limited expresses or Shinkansen run as this line (成田エクスプレス, 踊り子, のぞみ). */
  express: boolean;
}

export interface Service {
  line: number;
  stations: number[];
  /** Where each stop lies along `track`, in metres (-1: not placed on it). */
  at: number[];
  /** The track from the first to the last stop, with the distance along it per point. */
  track: { points: LatLng[]; along: number[] } | null;
  /** Minutes per hop besides the distance: starting, braking, standing at the stop. */
  hopMinutes: number;
  /** Metres per minute between stops. */
  metersPerMinute: number;
  /** Getting to the platform and waiting for this train. */
  boardMinutes: number;
}

export interface Bbox {
  south: number;
  west: number;
  north: number;
  east: number;
}

const bboxSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]);
const fileSchema = z.object({
  v: z.literal(2),
  osm: z.string().nullable(),
  attribution: z.string(),
  areas: z.array(z.object({ id: z.string(), bbox: bboxSchema, osm: z.string().nullable() })),
  stations: z.array(z.tuple([z.string(), z.string(), z.number(), z.number()])),
  lines: z.array(z.tuple([z.string(), z.string(), z.string(), z.string(), z.string(), z.enum(TRANSIT_LINE_KINDS), z.string()])),
  services: z.array(
    z.tuple([
      z.number().int(),
      z.number().int(),
      z.number().int(),
      z.array(z.number().int()),
      z.array(z.number()),
      z.number().int(),
    ]),
  ),
  geometries: z.array(z.string()),
});

export interface Network {
  osmTimestamp: string | null;
  stations: Station[];
  lines: Line[];
  services: Service[];
}

/** The cumulative distance along a line, per point. */
function alongLine(points: LatLng[]): number[] {
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + haversineMeters(points[i - 1]!, points[i]!));
  return along;
}

function readNetwork(): Network {
  const file = fileSchema.parse(networkFile);
  const tracks = file.geometries.map((encoded) => {
    const points = decodePolyline(encoded);
    return { points, along: alongLine(points) };
  });
  const lines: Line[] = file.lines.map(([id, name, nameEn, operator, color, kind, ref], index) => ({
    id,
    name,
    nameEn: nameEn || null,
    operator: operator || null,
    color: color || null,
    kind,
    ref: ref || null,
    express:
      file.services.some(([line]) => line === index) &&
      file.services.every(([line, , speed]) => line !== index || speed === 2 || speed === SHINKANSEN),
  }));
  return {
    osmTimestamp: file.osm,
    stations: file.stations.map(([name, nameEn, lat, lng]) => ({ name, nameEn: nameEn || null, lat, lng })),
    lines,
    services: file.services.map(([line, , speed, stations, at, geometry]) => {
      const speedClass = Math.min(4, Math.max(0, speed)) as 0 | 1 | 2 | 3 | 4;
      const running = RUNNING[lines[line]!.kind];
      return {
        line,
        stations,
        at,
        track: geometry >= 0 ? tracks[geometry]! : null,
        hopMinutes: (speedClass === SHINKANSEN ? SHINKANSEN_HOP_MINUTES : running.hopMinutes) + DWELL_MINUTES,
        metersPerMinute: (running.kmh[speedClass] * 1000) / 60,
        boardMinutes: BOARD_MINUTES + EXTRA_WAIT_MINUTES[speedClass],
      };
    }),
  };
}

/**
 * Whether the hop from stop k to k+1 can follow the track: both stops placed on it, in order, and
 * the track between them no wild detour (a route whose ways are out of order in OpenStreetMap).
 */
export function hopOnTrack(network: Network, service: Service, k: number): boolean {
  if (!service.track) return false;
  const a = service.at[k]!;
  const b = service.at[k + 1]!;
  if (a < 0 || b < 0 || b < a) return false;
  const straight = haversineMeters(network.stations[service.stations[k]!]!, network.stations[service.stations[k + 1]!]!);
  return b - a <= 3 * straight + 500;
}

/** The distance a hop runs: along the track where it can, else the straight line with some curve to it. */
export function hopMeters(network: Network, service: Service, k: number): number {
  if (hopOnTrack(network, service, k)) return service.at[k + 1]! - service.at[k]!;
  return haversineMeters(network.stations[service.stations[k]!]!, network.stations[service.stations[k + 1]!]!) * 1.15;
}

// ---------- the graph ----------

export const EdgeKind = { Walk: 0, Board: 1, Alight: 2, Ride: 3 } as const;
export type EdgeKind = (typeof EdgeKind)[keyof typeof EdgeKind];

/**
 * Nodes are the stations (0 … stations-1), then one node per stop of each service. Edges in
 * compressed rows: the edges of node n are first[n] … first[n+1]-1.
 */
export interface Graph {
  network: Network;
  nodeCount: number;
  /** The first stop node of each service. */
  serviceBase: Int32Array;
  /** Per stop node: its service and stop index (-1 for stations). */
  nodeService: Int32Array;
  nodeStop: Int32Array;
  first: Int32Array;
  target: Int32Array;
  cost: Float64Array;
  kind: Uint8Array;
  /** Stations by grid cell, for the stations near a point. */
  cells: Map<string, number[]>;
}

const CELL_DEGREES = 0.01;
const cellKey = (lat: number, lng: number) => `${Math.floor(lat / CELL_DEGREES)}:${Math.floor(lng / CELL_DEGREES)}`;

/** Stations within `radius` metres of the point, nearest first. */
export function stationsNear(graph: Graph, point: LatLng, radius: number): { station: number; meters: number }[] {
  const reach = Math.ceil(radius / 111_000 / CELL_DEGREES / Math.cos((point.lat * Math.PI) / 180)) + 1;
  const cy = Math.floor(point.lat / CELL_DEGREES);
  const cx = Math.floor(point.lng / CELL_DEGREES);
  const found: { station: number; meters: number }[] = [];
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      for (const station of graph.cells.get(`${cy + dy}:${cx + dx}`) ?? []) {
        const meters = haversineMeters(point, graph.network.stations[station]!);
        if (meters <= radius) found.push({ station, meters });
      }
    }
  }
  return found.sort((a, b) => a.meters - b.meters);
}

function buildGraph(network: Network): Graph {
  const { stations, services } = network;
  const serviceBase = new Int32Array(services.length);
  let nodeCount = stations.length;
  services.forEach((service, s) => {
    serviceBase[s] = nodeCount;
    nodeCount += service.stations.length;
  });
  const nodeService = new Int32Array(nodeCount).fill(-1);
  const nodeStop = new Int32Array(nodeCount).fill(-1);

  const from: number[] = [];
  const to: number[] = [];
  const costs: number[] = [];
  const kinds: number[] = [];
  const add = (a: number, b: number, c: number, k: EdgeKind) => {
    from.push(a);
    to.push(b);
    costs.push(c);
    kinds.push(k);
  };

  services.forEach((service, s) => {
    const base = serviceBase[s]!;
    service.stations.forEach((station, k) => {
      nodeService[base + k] = s;
      nodeStop[base + k] = k;
      add(station, base + k, service.boardMinutes, EdgeKind.Board);
      add(base + k, station, ALIGHT_MINUTES, EdgeKind.Alight);
      if (k + 1 < service.stations.length) {
        // Rides run both ways along the stops: the opposite direction is the same track.
        const minutes = service.hopMinutes + hopMeters(network, service, k) / service.metersPerMinute;
        add(base + k, base + k + 1, minutes, EdgeKind.Ride);
        add(base + k + 1, base + k, minutes, EdgeKind.Ride);
      }
    });
  });

  const cells = new Map<string, number[]>();
  stations.forEach((station, i) => {
    const key = cellKey(station.lat, station.lng);
    const list = cells.get(key);
    if (list) list.push(i);
    else cells.set(key, [i]);
  });
  const graph: Graph = {
    network,
    nodeCount,
    serviceBase,
    nodeService,
    nodeStop,
    first: new Int32Array(0),
    target: new Int32Array(0),
    cost: new Float64Array(0),
    kind: new Uint8Array(0),
    cells,
  };
  stations.forEach((station, i) => {
    for (const near of stationsNear(graph, station, SAME_NAME_TRANSFER_METERS)) {
      if (near.station === i) continue;
      if (near.meters <= TRANSFER_METERS || stations[near.station]!.name === station.name) {
        add(i, near.station, walkMinutes(near.meters), EdgeKind.Walk);
      }
    }
  });

  const first = new Int32Array(nodeCount + 1);
  for (const a of from) first[a + 1]!++;
  for (let n = 0; n < nodeCount; n++) first[n + 1]! += first[n]!;
  const fill = first.slice(0, nodeCount);
  const target = new Int32Array(from.length);
  const cost = new Float64Array(from.length);
  const kind = new Uint8Array(from.length);
  for (let e = 0; e < from.length; e++) {
    const slot = fill[from[e]!]!++;
    target[slot] = to[e]!;
    cost[slot] = costs[e]!;
    kind[slot] = kinds[e]!;
  }
  return { ...graph, first, target, cost, kind };
}

let graph: Graph | null = null;

/** The network and its graph, read and built on first use (a few hundred milliseconds, once). */
export function transitGraph(): Graph {
  graph ??= buildGraph(readNetwork());
  return graph;
}

/** The network's lines, for choosing a leg's lines by hand. */
export function transitLines(): TransitLine[] {
  return transitGraph().network.lines.map(({ id, ref, name, nameEn, operator, color, kind }) => ({
    id,
    ref,
    name,
    nameEn,
    operator,
    color,
    kind,
  }));
}

/** A line by its id, or null when the network has none of that id (any more). */
export function transitLine(id: string): Line | null {
  const graph = transitGraph();
  lineIndex ??= new Map(graph.network.lines.map((line, i) => [line.id, i]));
  const index = lineIndex.get(id);
  return index === undefined ? null : graph.network.lines[index]!;
}
let lineIndex: Map<string, number> | null = null;

/** The data file as imported, typed only as far as the area test needs it (no parsing, no graph). */
const rawFile = networkFile as unknown as {
  areas: { bbox: [number, number, number, number] }[];
  stations: [string, string, number, number][];
  services: [number, number, number, number[], number[], number][];
};

/** The areas whose whole rail network the data holds (greater Tokyo, Kansai). */
export const TRANSIT_AREAS: Bbox[] = rawFile.areas.map(({ bbox: [south, west, north, east] }) => ({ south, west, north, east }));

/** The Shinkansen stations by grid cell (about 1 km): read from the data file on first use. */
let shinkansenCells: Map<string, LatLng[]> | null = null;
function shinkansenStationsNear(point: LatLng): LatLng[] {
  if (!shinkansenCells) {
    const cells = new Map<string, LatLng[]>();
    const seen = new Set<number>();
    for (const [, , speed, stations] of rawFile.services) {
      if (speed !== SHINKANSEN) continue;
      for (const index of stations) {
        if (seen.has(index)) continue;
        seen.add(index);
        const [, , lat, lng] = rawFile.stations[index]!;
        const key = cellKey(lat, lng);
        cells.set(key, [...(cells.get(key) ?? []), { lat, lng }]);
      }
    }
    shinkansenCells = cells;
  }
  const reach = Math.ceil(SHINKANSEN_REACH_METERS / 111_000 / CELL_DEGREES / Math.cos((point.lat * Math.PI) / 180)) + 1;
  const cy = Math.floor(point.lat / CELL_DEGREES);
  const cx = Math.floor(point.lng / CELL_DEGREES);
  const found: LatLng[] = [];
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) found.push(...(shinkansenCells.get(`${cy + dy}:${cx + dx}`) ?? []));
  }
  return found;
}

/** Whether the point lies in an area whose whole rail network the data holds (greater Tokyo, Kansai). */
export const inWholeNetwork = (point: LatLng) =>
  TRANSIT_AREAS.some((b) => point.lat >= b.south && point.lat <= b.north && point.lng >= b.west && point.lng <= b.east);

/** Whether the point lies in Japan, roughly: no line of the data runs further out. */
export const inJapan = (point: LatLng) => point.lat >= 30 && point.lat <= 46 && point.lng >= 128 && point.lng <= 146;

/**
 * Whether the network may have a plan from or to the point: inside an area with a whole network
 * (greater Tokyo, Kansai), or within 3 km of a Shinkansen station anywhere in Japan. Cheap: the graph
 * is not built for it.
 */
export function transitArea(point: LatLng): boolean {
  if (inWholeNetwork(point)) return true;
  if (!inJapan(point)) return false;
  return shinkansenStationsNear(point).some((station) => haversineMeters(point, station) <= SHINKANSEN_REACH_METERS);
}

/** Which lines stop at each station (by index), built on first use. */
let stationLines: Map<number, Set<number>> | null = null;

/** The ids of the lines with a stop within `radius` metres of the point. */
export function linesNear(point: LatLng, radius: number): Set<string> {
  const graph = transitGraph();
  if (!stationLines) {
    stationLines = new Map();
    for (const service of graph.network.services) {
      for (const station of service.stations) {
        const lines = stationLines.get(station) ?? new Set<number>();
        lines.add(service.line);
        stationLines.set(station, lines);
      }
    }
  }
  const ids = new Set<string>();
  for (const { station } of stationsNear(graph, point, radius)) {
    for (const line of stationLines.get(station) ?? []) ids.add(graph.network.lines[line]!.id);
  }
  return ids;
}
