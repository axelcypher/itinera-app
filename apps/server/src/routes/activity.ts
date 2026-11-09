import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  addDays,
  createTrackSchema,
  dayMetricsSchema,
  decodePolyline,
  haversineMeters,
  IMPORT_SOURCES,
  importSchema,
  isoDateSchema,
  isStation,
  legLinesSchema,
  lineLength,
  type ImportInput,
  type Trip,
} from '@itinera/shared';
import { idParam, requireTrip, requireUser, ROUTE_RATE_LIMIT, tripResult, type AppContext } from '../context';
import { linesNear, matchLines, transitArea, transitLine, transitLines, transitOptions } from '../transit';
import { badRequest, notFound, parse } from '../http/errors';

/** A Timeline import of a long trip with its paths: well above the default body limit. */
const IMPORT_BODY_LIMIT = 16 * 1024 * 1024;
/** A stay this close to a planned place of its day is that place. */
const VISIT_MATCH_METERS = 150;
/** Recorded kinds that ride on rails (or may: plain transit), worth matching to lines. */
const RAIL_KINDS = new Set(['train', 'subway', 'tram', 'transit']);
/** Closer than to a place: in a city the restaurant next door is no night at the hotel. */
const LODGING_MATCH_METERS = 50;

const latitude = z.coerce.number().min(-90).max(90);
const longitude = z.coerce.number().min(-180).max(180);
const transitEndsQuerySchema = z.object({ fromLat: latitude, fromLng: longitude, toLat: latitude, toLng: longitude });
/** Lines stopping this close to a leg's ends are offered first. */
const NEAR_END_METERS = 2000;

/** The days numbers may belong to: the trip's, and the night before it (sleep before the first day). */
const inRange = (trip: Trip, date: string) => date >= addDays(trip.startDate, -1) && date <= trip.endDate;

export async function activityRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const result = (tripId: string, id?: string) => tripResult(ctx, tripId, id);

  /** A leg end: a place of the trip (its item id) or a lodging (its reservation id). */
  const isLegEnd = (tripId: string, id: string) =>
    !!ctx.trips.findItem(tripId, id)?.place || ctx.extras.findReservation(tripId, id)?.type === 'lodging';

  /** The ways of days and the stays, apart from the trip (Timeline lines can be large). */
  app.get('/api/trips/:tripId/activity', async (request) => {
    const trip = requireTrip(ctx, request);
    const activity = ctx.activity.getActivity(trip.id);
    // Rides matched before lines had codes get them (and the line's kind) from the network; in place,
    // as getActivity builds fresh objects on every call.
    for (const track of activity.tracks) {
      for (const line of track.lines ?? []) {
        if (line.lineKind) continue;
        const known = transitLine(line.lineId);
        line.lineRef ??= known?.ref ?? null;
        line.lineKind = known?.kind ?? null;
      }
    }
    return activity;
  });

  // ------------------------------- lines of public transport (Tokyo, Kansai, Shinkansen)

  /**
   * The network's lines, to choose a leg's lines from. With the leg's ends, the lines stopping near
   * them come first (marked `near`), so a Kyoto leg does not list Tokyo's first.
   */
  app.get('/api/transit/lines', async (request) => {
    requireUser(request);
    const q = parse(transitEndsQuerySchema.partial(), request.query);
    const lines = transitLines();
    if (q.fromLat === undefined || q.fromLng === undefined || q.toLat === undefined || q.toLng === undefined) return lines;
    const near = new Set([
      ...linesNear({ lat: q.fromLat, lng: q.fromLng }, NEAR_END_METERS),
      ...linesNear({ lat: q.toLat, lng: q.toLng }, NEAR_END_METERS),
    ]);
    const marked = lines.map((line) => ({ ...line, near: near.has(line.id) }));
    return [...marked.filter((line) => line.near), ...marked.filter((line) => !line.near)];
  });

  /** Connections to choose from between two points (where the network covers both). */
  app.get('/api/transit/options', ROUTE_RATE_LIMIT, async (request) => {
    requireUser(request);
    const q = parse(transitEndsQuerySchema, request.query);
    return transitOptions({ lat: q.fromLat, lng: q.fromLng }, { lat: q.toLat, lng: q.toLng });
  });

  /** Plans a leg on chosen lines; null goes back to the automatic connection. */
  app.put('/api/trips/:tripId/leg-lines', async (request) => {
    const trip = requireTrip(ctx, request);
    const input = parse(legLinesSchema, request.body);
    if (!isLegEnd(trip.id, input.fromId) || !isLegEnd(trip.id, input.toId) || input.fromId === input.toId) {
      throw badRequest('Die Strecke gehört nicht zu dieser Reise');
    }
    const lineIds = input.lineIds && [...new Set(input.lineIds)];
    if (lineIds?.some((id) => !transitLine(id))) throw badRequest('Diese Linie gibt es im Netz nicht');
    ctx.activity.setLegLines(trip.id, input.fromId, input.toId, lineIds);
    return result(trip.id);
  });

  // ---------------------------------------------------------------- ways

  app.post('/api/trips/:tripId/tracks', async (request, reply) => {
    const trip = requireTrip(ctx, request);
    const input = parse(createTrackSchema, request.body);
    if (input.fromId && (!isLegEnd(trip.id, input.fromId) || !isLegEnd(trip.id, input.toId!))) {
      throw badRequest('Die Strecke gehört nicht zu dieser Reise');
    }
    if (input.date && !inRange(trip, input.date)) throw badRequest('Der Tag liegt nicht in der Reise');
    const points = input.polyline ? decodePolyline(input.polyline) : [];
    if (input.polyline && points.length < 2) throw badRequest('Eine Linie braucht mindestens zwei Punkte');
    const track = ctx.activity.createTrack(trip.id, {
      date: input.date ?? null,
      fromId: input.fromId ?? null,
      toId: input.toId ?? null,
      kind: input.kind,
      source: input.source,
      name: input.name ?? '',
      polyline: input.polyline ?? null,
      distanceMeters: input.distanceMeters ?? Math.round(lineLength(points)),
      durationSeconds: input.durationSeconds ?? null,
      startAt: input.startAt ?? null,
      endAt: input.endAt ?? null,
    });
    return reply.status(201).send(result(trip.id, track.id));
  });

  app.delete('/api/trips/:tripId/tracks/:trackId', async (request) => {
    const trip = requireTrip(ctx, request);
    const track = ctx.activity.findTrack(trip.id, idParam(request, 'trackId'));
    if (!track) throw notFound('Weg');
    ctx.activity.deleteTrack(track.id);
    return result(trip.id);
  });

  // ---------------------------------------------------------- day numbers

  app.put('/api/trips/:tripId/days/:date/metrics', async (request) => {
    const trip = requireTrip(ctx, request);
    const date = parse(z.object({ date: isoDateSchema }), request.params).date;
    if (!inRange(trip, date)) throw badRequest('Der Tag liegt nicht in der Reise');
    const input = parse(dayMetricsSchema, request.body);
    // The night as it will be stored (what is sent, else what was typed before): whole, and in order.
    const typed = ctx.activity.typedDay(trip.id, date);
    const sleepStart = input.sleepStart !== undefined ? input.sleepStart : (typed?.sleepStart ?? null);
    const sleepEnd = input.sleepEnd !== undefined ? input.sleepEnd : (typed?.sleepEnd ?? null);
    if ((sleepStart === null) !== (sleepEnd === null)) throw badRequest('Bitte Einschlafen und Aufwachen angeben');
    if (sleepStart && sleepEnd && sleepEnd <= sleepStart) throw badRequest('Das Aufwachen liegt vor dem Einschlafen');
    ctx.activity.setDayMetrics(trip.id, date, input);
    return result(trip.id);
  });

  // -------------------------------------------------------------- imports

  app.post('/api/trips/:tripId/imports', { bodyLimit: IMPORT_BODY_LIMIT }, async (request) => {
    const trip = requireTrip(ctx, request);
    const input = parse(importSchema, request.body);
    // The browser already keeps to the trip; anything outside is dropped here as well.
    const kept: ImportInput = {
      source: input.source,
      days: input.days.filter((d) => inRange(trip, d.date)),
      tracks: input.tracks.filter((t) => inRange(trip, t.date)),
      visits: input.visits.filter((v) => inRange(trip, v.date)),
    };
    const detail = ctx.trips.getTripDetail(trip.id);
    // Stations only: a stay at the hotel is one at the lodging, also where a stop there is planned.
    const places = detail.sections.flatMap((section) =>
      section.items.filter(isStation).map((item) => ({ item, date: section.type === 'day' ? section.date : null })),
    );
    const lodgings = detail.reservations.flatMap((r) =>
      r.type === 'lodging' && r.place && r.startAt
        ? [{ place: r.place, from: r.startAt.slice(0, 10), to: (r.endAt ?? r.startAt).slice(0, 10) }]
        : [],
    );
    // A stay is the planned place with its Google id (on its day first), else the nearest place planned
    // that day within VISIT_MATCH_METERS; a stay at a lodging is marked as such (its nights are no activity).
    const matchVisit = (visit: ImportInput['visits'][number]) => {
      // At a lodging: one booked for that day (check-in to check-out), by its Google id or very close.
      let lodgingMeters: number | null = null;
      for (const { place, from, to } of lodgings) {
        if (visit.date < from || visit.date > to) continue;
        const meters = visit.placeId && place.placeId === visit.placeId ? 0 : haversineMeters(visit, place);
        if (meters <= LODGING_MATCH_METERS && (lodgingMeters === null || meters < lodgingMeters)) lodgingMeters = meters;
      }
      const sameId = visit.placeId ? places.filter((p) => p.item.place.placeId === visit.placeId) : [];
      const byId = sameId.find((p) => p.date === visit.date) ?? sameId[0];
      // A planned place it matched by its Google id is what the stay was: no night at the lodging.
      if (byId) return { itemId: byId.item.id, atLodging: false };
      let best: { id: string; meters: number } | null = null;
      for (const p of places) {
        if (p.date !== visit.date) continue;
        const meters = haversineMeters(visit, p.item.place);
        if (meters <= VISIT_MATCH_METERS && (!best || meters < best.meters)) best = { id: p.item.id, meters };
      }
      // Nearer the lodging than any planned place: back at the hotel, not at the café down the road.
      if (lodgingMeters !== null && (!best || lodgingMeters <= best.meters)) return { itemId: null, atLodging: true };
      return { itemId: best?.id ?? null, atLodging: false };
    };
    // Rides on rails in a network of ours (Tokyo, Kansai, Shinkansen): the lines they ran along, for the statistics.
    const linesOf = (track: ImportInput['tracks'][number]) => {
      if (!RAIL_KINDS.has(track.kind)) return null;
      const points = decodePolyline(track.polyline);
      if (!points.some((p) => transitArea(p))) return null;
      // The average speed tells a Shinkansen ride from a local train beside it (see matchLines).
      const seconds =
        track.durationSeconds ??
        (track.startAt && track.endAt ? (Date.parse(`${track.endAt}Z`) - Date.parse(`${track.startAt}Z`)) / 1000 : null);
      const kmh = seconds && seconds > 0 ? track.distanceMeters / 1000 / (seconds / 3600) : null;
      const lines = matchLines(points, kmh);
      return lines.length > 0 ? lines : null;
    };
    ctx.activity.importData(trip.id, kept, matchVisit, linesOf);
    return result(trip.id);
  });

  app.delete('/api/trips/:tripId/imports/:source', async (request) => {
    const trip = requireTrip(ctx, request);
    const { source } = parse(z.object({ source: z.enum(IMPORT_SOURCES) }), request.params);
    ctx.activity.clearImport(trip.id, source);
    return result(trip.id);
  });
}
