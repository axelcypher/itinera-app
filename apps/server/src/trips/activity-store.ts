import { randomUUID } from 'node:crypto';
import type {
  DayMetrics,
  DayMetricsInput,
  ImportInput,
  ImportSource,
  MetricSource,
  MoveKind,
  Track,
  TrackSource,
  LegLines,
  TransitLineMatch,
  TripActivity,
  Visit,
} from '@itinera/shared';
import type { Db } from '../db/database';

const now = () => new Date().toISOString();

interface TrackRow {
  id: string;
  trip_id: string;
  date: string | null;
  from_id: string | null;
  to_id: string | null;
  kind: MoveKind;
  source: TrackSource;
  name: string;
  polyline: string | null;
  distance_meters: number;
  duration_seconds: number | null;
  start_at: string | null;
  end_at: string | null;
  lines_json: string | null;
  created_at: string;
}

interface DayMetricsRow {
  trip_id: string;
  date: string;
  steps: number | null;
  distance_meters: number | null;
  sleep_start: string | null;
  sleep_end: string | null;
  source: MetricSource;
  updated_at: string;
}

interface VisitRow {
  id: string;
  trip_id: string;
  date: string;
  name: string;
  lat: number;
  lng: number;
  place_id: string | null;
  item_id: string | null;
  at_lodging: number;
  start_at: string;
  end_at: string;
  created_at: string;
}

const toTrack = (row: TrackRow): Track => ({
  id: row.id,
  date: row.date,
  fromId: row.from_id,
  toId: row.to_id,
  kind: row.kind,
  source: row.source,
  name: row.name,
  polyline: row.polyline,
  distanceMeters: row.distance_meters,
  durationSeconds: row.duration_seconds,
  startAt: row.start_at,
  endAt: row.end_at,
  // Imported before lines had codes: lineRef and lineKind missing (the route adds them from the network).
  lines: row.lines_json
    ? (JSON.parse(row.lines_json) as TransitLineMatch[]).map((line) => ({
        ...line,
        lineRef: line.lineRef ?? null,
        lineKind: line.lineKind ?? null,
      }))
    : null,
  createdAt: row.created_at,
});

const toVisit = (row: VisitRow): Visit => ({
  id: row.id,
  date: row.date,
  name: row.name,
  lat: row.lat,
  lng: row.lng,
  placeId: row.place_id,
  itemId: row.item_id,
  atLodging: row.at_lodging === 1,
  startAt: row.start_at,
  endAt: row.end_at,
});

/** The legs' own ways (few, and small): part of every trip answer. */
export const listLegTracks = (db: Db, tripId: string): Track[] =>
  (
    db.prepare('SELECT * FROM tracks WHERE trip_id = ? AND from_id IS NOT NULL ORDER BY created_at').all(tripId) as TrackRow[]
  ).map(toTrack);

/** The lines chosen by hand for the trip's legs (see LegLines). */
export const listLegLines = (db: Db, tripId: string): LegLines[] =>
  (
    db.prepare('SELECT from_id, to_id, line_ids_json FROM leg_lines WHERE trip_id = ? ORDER BY created_at').all(tripId) as {
      from_id: string;
      to_id: string;
      line_ids_json: string;
    }[]
  ).map((row) => ({ fromId: row.from_id, toId: row.to_id, lineIds: JSON.parse(row.line_ids_json) as string[] }));

/** The fields of a day's numbers, in the order a source's row has them. */
type MetricValues = Pick<DayMetrics, 'steps' | 'distanceMeters' | 'sleepStart' | 'sleepEnd'>;
const valuesOf = (row: DayMetricsRow): MetricValues => ({
  steps: row.steps,
  distanceMeters: row.distance_meters,
  sleepStart: row.sleep_start,
  sleepEnd: row.sleep_end,
});

/**
 * Each day's numbers, merged from its sources field by field: typed values first, then the newest
 * import. A night is taken whole from one source, never its start from one and its end from another.
 */
export function listDayMetrics(db: Db, tripId: string): DayMetrics[] {
  const rows = db
    .prepare(
      `SELECT * FROM day_metrics WHERE trip_id = ?
       ORDER BY date, source = 'manual' DESC, updated_at DESC`,
    )
    .all(tripId) as DayMetricsRow[];
  const byDate = new Map<string, DayMetricsRow[]>();
  for (const row of rows) byDate.set(row.date, [...(byDate.get(row.date) ?? []), row]);
  return [...byDate].map(([date, ranked]) => {
    const first = <K extends 'steps' | 'distance_meters'>(key: K) => ranked.find((r) => r[key] !== null);
    const steps = first('steps');
    const distance = first('distance_meters');
    const night = ranked.find((r) => r.sleep_start !== null && r.sleep_end !== null);
    const manual = ranked.find((r) => r.source === 'manual');
    return {
      date,
      steps: steps?.steps ?? null,
      distanceMeters: distance?.distance_meters ?? null,
      sleepStart: night?.sleep_start ?? null,
      sleepEnd: night?.sleep_end ?? null,
      sources: ranked.map((r) => r.source),
      typed: manual ? valuesOf(manual) : null,
    };
  });
}

/** A way to store: what the client sent, with the length worked out from the line where it gave none. */
export interface TrackValues {
  date: string | null;
  fromId: string | null;
  toId: string | null;
  kind: MoveKind;
  source: TrackSource;
  name: string;
  polyline: string | null;
  distanceMeters: number;
  durationSeconds: number | null;
  startAt: string | null;
  endAt: string | null;
  /** Lines a recorded ride ran along (Timeline imports in Tokyo, Kansai, by Shinkansen). */
  lines?: TransitLineMatch[] | null;
}

/** A stay to store, with what it matched: a planned place, or one of the trip's lodgings. */
export interface VisitMatch {
  itemId: string | null;
  atLodging: boolean;
}

/** Ways, day numbers and stays of a trip: what happened beyond the plan. */
export class TripActivityStore {
  constructor(private readonly db: Db) {}

  /** The ways of days and the stays: the heavy part, loaded on its own (see TripActivity). */
  getActivity(tripId: string): TripActivity {
    const tracks = (
      this.db
        .prepare('SELECT * FROM tracks WHERE trip_id = ? AND from_id IS NULL ORDER BY date, start_at, created_at')
        .all(tripId) as TrackRow[]
    ).map(toTrack);
    const visits = (this.db.prepare('SELECT * FROM visits WHERE trip_id = ? ORDER BY start_at').all(tripId) as VisitRow[]).map(
      toVisit,
    );
    return { tracks, visits };
  }

  findTrack(tripId: string, id: string): Track | undefined {
    const row = this.db.prepare('SELECT * FROM tracks WHERE id = ? AND trip_id = ?').get(id, tripId) as TrackRow | undefined;
    return row ? toTrack(row) : undefined;
  }

  /** A leg has one way: a new one replaces the one before. */
  createTrack(tripId: string, values: TrackValues): Track {
    const id = randomUUID();
    this.db.transaction(() => {
      if (values.fromId) {
        this.db
          .prepare('DELETE FROM tracks WHERE trip_id = ? AND from_id = ? AND to_id = ?')
          .run(tripId, values.fromId, values.toId);
      }
      this.insertTrack(tripId, id, values);
    })();
    return this.findTrack(tripId, id)!;
  }

  private insertTrack(tripId: string, id: string, values: TrackValues): void {
    this.db
      .prepare(
        `INSERT INTO tracks (id, trip_id, date, from_id, to_id, kind, source, name, polyline, distance_meters, duration_seconds,
           start_at, end_at, lines_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        tripId,
        values.date,
        values.fromId,
        values.toId,
        values.kind,
        values.source,
        values.name,
        values.polyline,
        values.distanceMeters,
        values.durationSeconds,
        values.startAt,
        values.endAt,
        values.lines?.length ? JSON.stringify(values.lines) : null,
        now(),
      );
  }

  deleteTrack(id: string): void {
    this.db.prepare('DELETE FROM tracks WHERE id = ?').run(id);
  }

  /** Forgets the ways and chosen lines of legs that end at a place or lodging which is gone for good. */
  deleteLegTracksAt(tripId: string, endId: string): void {
    this.db.prepare('DELETE FROM tracks WHERE trip_id = ? AND ? IN (from_id, to_id)').run(tripId, endId);
    this.db.prepare('DELETE FROM leg_lines WHERE trip_id = ? AND ? IN (from_id, to_id)').run(tripId, endId);
  }

  /** Chooses the lines of a leg by public transport; null goes back to the automatic connection. */
  setLegLines(tripId: string, fromId: string, toId: string, lineIds: string[] | null): void {
    if (lineIds === null) {
      this.db.prepare('DELETE FROM leg_lines WHERE trip_id = ? AND from_id = ? AND to_id = ?').run(tripId, fromId, toId);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO leg_lines (trip_id, from_id, to_id, line_ids_json, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (trip_id, from_id, to_id) DO UPDATE SET line_ids_json = excluded.line_ids_json`,
      )
      .run(tripId, fromId, toId, JSON.stringify(lineIds), now());
  }

  private row(tripId: string, date: string, source: MetricSource): DayMetricsRow | undefined {
    return this.db
      .prepare('SELECT * FROM day_metrics WHERE trip_id = ? AND date = ? AND source = ?')
      .get(tripId, date, source) as DayMetricsRow | undefined;
  }

  /** Writes a source's numbers for a day; a row left without any is removed. */
  private putDay(tripId: string, date: string, source: MetricSource, v: MetricValues): void {
    if (Object.values(v).every((value) => value === null)) {
      this.db.prepare('DELETE FROM day_metrics WHERE trip_id = ? AND date = ? AND source = ?').run(tripId, date, source);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO day_metrics (trip_id, date, steps, distance_meters, sleep_start, sleep_end, source, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (trip_id, date, source) DO UPDATE SET steps = excluded.steps, distance_meters = excluded.distance_meters,
           sleep_start = excluded.sleep_start, sleep_end = excluded.sleep_end, updated_at = excluded.updated_at`,
      )
      .run(tripId, date, v.steps, v.distanceMeters, v.sleepStart, v.sleepEnd, source, now());
  }

  /** What was typed by hand for a day, if anything. */
  typedDay(tripId: string, date: string): MetricValues | undefined {
    const row = this.row(tripId, date, 'manual');
    return row ? valuesOf(row) : undefined;
  }

  /** Numbers typed for a day: they replace those fields of what was typed before (null clears one). */
  setDayMetrics(tripId: string, date: string, input: DayMetricsInput): void {
    this.db.transaction(() => {
      const before = this.row(tripId, date, 'manual');
      const kept = before ? valuesOf(before) : { steps: null, distanceMeters: null, sleepStart: null, sleepEnd: null };
      this.putDay(tripId, date, 'manual', {
        steps: input.steps !== undefined ? input.steps : kept.steps,
        distanceMeters: input.distanceMeters !== undefined ? input.distanceMeters : kept.distanceMeters,
        sleepStart: input.sleepStart !== undefined ? input.sleepStart : kept.sleepStart,
        sleepEnd: input.sleepEnd !== undefined ? input.sleepEnd : kept.sleepEnd,
      });
    })();
  }

  /**
   * Stores an import. Day numbers (Samsung Health, Google Fit) go to that source's own rows, replacing
   * the fields the export has and keeping the others (a later file with only the sleep). A Timeline
   * import replaces the trip's earlier Timeline ways and stays, so importing again never doubles
   * anything. matchVisit links a stay to the plan's place or a lodging it matches; linesOf names the
   * lines a recorded ride ran along.
   */
  importData(
    tripId: string,
    input: ImportInput,
    matchVisit: (visit: ImportInput['visits'][number]) => VisitMatch,
    linesOf: (track: ImportInput['tracks'][number]) => TransitLineMatch[] | null = () => null,
  ): void {
    this.db.transaction(() => {
      if (input.source !== 'timeline') {
        for (const day of input.days) {
          const before = this.row(tripId, day.date, input.source);
          this.putDay(tripId, day.date, input.source, {
            steps: day.steps ?? before?.steps ?? null,
            distanceMeters: day.distanceMeters ?? before?.distance_meters ?? null,
            sleepStart: day.sleepStart ?? (day.sleepEnd ? null : (before?.sleep_start ?? null)),
            sleepEnd: day.sleepEnd ?? (day.sleepStart ? null : (before?.sleep_end ?? null)),
          });
        }
        return;
      }
      this.clearTimeline(tripId);
      for (const track of input.tracks) {
        this.insertTrack(tripId, randomUUID(), {
          ...track,
          fromId: null,
          toId: null,
          source: 'timeline',
          name: '',
          lines: linesOf(track),
        });
      }
      const insertVisit = this.db.prepare(
        `INSERT INTO visits (id, trip_id, date, name, lat, lng, place_id, item_id, at_lodging, start_at, end_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const visit of input.visits) {
        const match = matchVisit(visit);
        insertVisit.run(
          randomUUID(),
          tripId,
          visit.date,
          visit.name,
          visit.lat,
          visit.lng,
          visit.placeId,
          match.itemId,
          match.atLodging ? 1 : 0,
          visit.startAt,
          visit.endAt,
          now(),
        );
      }
    })();
  }

  private clearTimeline(tripId: string): void {
    this.db.prepare("DELETE FROM tracks WHERE trip_id = ? AND source = 'timeline'").run(tripId);
    this.db.prepare('DELETE FROM visits WHERE trip_id = ?').run(tripId);
  }

  /** Forgets what an import brought: a source's day numbers, or the Timeline's ways and stays. */
  clearImport(tripId: string, source: ImportSource): void {
    if (source === 'timeline') this.db.transaction(() => this.clearTimeline(tripId))();
    else this.db.prepare('DELETE FROM day_metrics WHERE trip_id = ? AND source = ?').run(tripId, source);
  }
}
