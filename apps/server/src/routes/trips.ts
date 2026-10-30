import type { FastifyInstance } from 'fastify';
import {
  createItemSchema,
  createSectionSchema,
  createTripSchema,
  optimizeOrder,
  optimizeSectionSchema,
  recommendationQuerySchema,
  reorderItemsSchema,
  routeQuerySchema,
  sectionAccepts,
  updateItemSchema,
  updateSectionSchema,
  updateTripSchema,
  effectiveLegMinutes,
  effectiveLegMode,
  type Item,
  type RecommendationCategory,
  type RouteSegment,
  type SectionRoute,
  type TravelMode,
} from '@itinera/shared';
import { GOOGLE_RATE_LIMIT, idParam, requireTrip, requireUser, ROUTE_RATE_LIMIT, tripResult, type AppContext } from '../context';
import { badRequest, notFound, parse } from '../http/errors';
import { toSnapshot } from '../places/service';
import { timeZoneAt } from '../trips/timezone';

const RECOMMENDATION_QUERIES: Record<RecommendationCategory, (place: string) => string> = {
  attractions: (p) => `Sehenswürdigkeiten in ${p}`,
  restaurants: (p) => `Beste Restaurants in ${p}`,
  cafes: (p) => `Cafés in ${p}`,
  bars: (p) => `Bars in ${p}`,
  museums: (p) => `Museen in ${p}`,
  nature: (p) => `Parks und Natur in ${p}`,
};

const ROUTE_CONCURRENCY = 4;

async function mapLimited<T, R>(values: T[], limit: number, fn: (value: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(values.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (next < values.length) {
      const index = next++;
      results[index] = await fn(values[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function tripRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const requireSection = (tripId: string, sectionId: string) => {
    const section = ctx.trips.findSection(tripId, sectionId);
    if (!section) throw notFound('Abschnitt');
    return section;
  };

  // ---------------------------------------------------------------- trips

  app.get('/api/trips', async (request) => ctx.trips.listTrips(requireUser(request).id));

  app.post('/api/trips', GOOGLE_RATE_LIMIT, async (request, reply) => {
    const user = requireUser(request);
    const input = parse(createTripSchema, request.body);
    const place = await ctx.places.requireSnapshot(input.destinationPlaceId, input.sessionToken);
    const id = ctx.trips.createTrip({
      ownerId: user.id,
      title: input.title || `Reise nach ${place.name}`,
      destination: { name: place.name, placeId: place.placeId, lat: place.lat, lng: place.lng },
      startDate: input.startDate,
      endDate: input.endDate,
      coverPhotoName: place.photoName,
      timeZone: timeZoneAt(place.lat, place.lng),
    });
    return reply.status(201).send(tripResult(ctx, id, id));
  });

  app.get('/api/trips/:tripId', async (request) => ctx.trips.getTripDetail(requireTrip(ctx, request).id));

  app.patch('/api/trips/:tripId', async (request) => {
    const trip = requireTrip(ctx, request);
    ctx.trips.updateTrip(trip.id, parse(updateTripSchema, request.body));
    return tripResult(ctx, trip.id);
  });

  app.delete('/api/trips/:tripId', async (request, reply) => {
    const trip = requireTrip(ctx, request);
    const keys = ctx.trips.deleteTrip(trip.id);
    await Promise.all(keys.map((key) => ctx.uploads.removeQuietly(key, request.log)));
    return reply.status(204).send();
  });

  app.get('/api/trips/:tripId/recommendations', GOOGLE_RATE_LIMIT, async (request) => {
    const trip = requireTrip(ctx, request);
    const { category } = parse(recommendationQuerySchema, request.query);
    const places = await ctx.places.textSearch(RECOMMENDATION_QUERIES[category](trip.destination.name), trip.destination);
    return places.map(toSnapshot);
  });

  // ------------------------------------------------------------- sections

  app.post('/api/trips/:tripId/sections', async (request, reply) => {
    const trip = requireTrip(ctx, request);
    const input = parse(createSectionSchema, request.body);
    const id = ctx.trips.createSection(trip.id, input.type, input.title);
    return reply.status(201).send(tripResult(ctx, trip.id, id));
  });

  app.patch('/api/trips/:tripId/sections/:sectionId', async (request) => {
    const trip = requireTrip(ctx, request);
    const section = requireSection(trip.id, idParam(request, 'sectionId'));
    ctx.trips.updateSection(section.id, parse(updateSectionSchema, request.body));
    return tripResult(ctx, trip.id);
  });

  app.delete('/api/trips/:tripId/sections/:sectionId', async (request) => {
    const trip = requireTrip(ctx, request);
    const section = requireSection(trip.id, idParam(request, 'sectionId'));
    if (section.type === 'day') throw badRequest('Tage entstehen aus dem Reisezeitraum; ändere stattdessen die Daten');
    ctx.trips.deleteSection(section.id);
    return tripResult(ctx, trip.id);
  });

  app.post('/api/trips/:tripId/sections/:sectionId/optimize', async (request) => {
    const trip = requireTrip(ctx, request);
    const section = requireSection(trip.id, idParam(request, 'sectionId'));
    const options = parse(optimizeSectionSchema, request.body ?? {});
    const places = section.items.filter((i): i is Item & { place: NonNullable<Item['place']> } => !!i.place);
    if (places.length > 2) {
      const order = optimizeOrder(
        places.map((i) => i.place),
        options,
      );
      // Notes stay at their slots; the places fill the remaining slots in the optimised order.
      const sorted = order.map((index) => places[index]!);
      const itemIds = section.items.map((item) => (item.place ? sorted.shift()!.id : item.id));
      ctx.trips.reorderItems(trip.id, { sections: [{ sectionId: section.id, itemIds }] });
    }
    return tripResult(ctx, trip.id);
  });

  /**
   * Travel legs between consecutive places. With ?items= the client names the places in the order
   * it shows them, and with ?modes= and ?minutes= the leg modes and hand-entered travel times it
   * shows; that keeps legs right while a reorder, a move or a mode or time change is still on its way
   * to the server (so places of the whole trip are accepted, each at most once). Without them, the
   * stored order, modes and times are used (a time only while it fits its leg).
   */
  app.get('/api/trips/:tripId/sections/:sectionId/route', ROUTE_RATE_LIMIT, async (request) => {
    const trip = requireTrip(ctx, request);
    const section = requireSection(trip.id, idParam(request, 'sectionId'));
    const { items, modes, minutes } = parse(routeQuerySchema, request.query);
    // Without ?items= the section's own places; capped like the query, so one request stays bounded.
    const places = (items ? ctx.trips.placesInOrder(trip.id, items) : section.items.filter((i) => i.place)).slice(0, 100);
    const legs = places.slice(1).map((to, i) => ({ from: places[i]!, to, index: i }));
    const segments = await mapLimited(legs, ROUTE_CONCURRENCY, async ({ from, to, index }): Promise<RouteSegment> => {
      const chosen = modes ? modes[index] || null : effectiveLegMode(from, to.id);
      const mode = chosen ?? section.travelMode;
      // A time entered by hand replaces the route's; distance and line stay the route's.
      const manual = minutes ? (minutes[index] ?? null) : effectiveLegMinutes(from, to.id, mode);
      const leg = await ctx.places.route(from.place!, to.place!, mode);
      return {
        fromItemId: from.id,
        toItemId: to.id,
        mode,
        durationSeconds: manual ? manual * 60 : leg.durationSeconds,
        distanceMeters: leg.distanceMeters,
        polyline: leg.polyline,
        estimated: leg.estimated,
        fallbackMode: leg.fallbackMode,
        manual: !!manual,
      };
    });
    return { sectionId: section.id, mode: section.travelMode, segments } satisfies SectionRoute;
  });

  // ---------------------------------------------------------------- items

  app.post('/api/trips/:tripId/sections/:sectionId/items', GOOGLE_RATE_LIMIT, async (request, reply) => {
    const trip = requireTrip(ctx, request);
    const section = requireSection(trip.id, idParam(request, 'sectionId'));
    const input = parse(createItemSchema, request.body);
    if (!sectionAccepts(section.type, input.type)) throw badRequest('Dieser Eintrag passt nicht in diesen Abschnitt');
    if (input.type === 'place' && input.startTime && input.endTime && input.endTime < input.startTime) {
      throw badRequest('Endzeit liegt vor der Startzeit');
    }
    const item =
      input.type === 'place'
        ? ctx.trips.createItem(trip.id, section.id, {
            type: 'place',
            notes: input.notes,
            startTime: input.startTime,
            endTime: input.endTime,
            place: await ctx.places.requireSnapshot(input.placeId, input.sessionToken),
          })
        : ctx.trips.createItem(trip.id, section.id, { type: input.type, text: input.text });
    return reply.status(201).send(tripResult(ctx, trip.id, item.id));
  });

  app.patch('/api/trips/:tripId/items/:itemId', async (request) => {
    const trip = requireTrip(ctx, request);
    const item = ctx.trips.findItem(trip.id, idParam(request, 'itemId'));
    if (!item) throw notFound('Eintrag');
    const patch = parse(updateItemSchema, request.body);
    const start = patch.startTime === undefined ? item.startTime : patch.startTime;
    const end = patch.endTime === undefined ? item.endTime : patch.endTime;
    if (start && end && end < start) throw badRequest('Endzeit liegt vor der Startzeit');
    if (patch.legMode) {
      // A leg starts at a place and goes to another place of this trip.
      const target = patch.legTo ? ctx.trips.findItem(trip.id, patch.legTo) : undefined;
      if (!item.place || !target?.place || target.id === item.id) {
        throw badRequest('Etappen gibt es nur zwischen zwei Orten dieser Reise');
      }
    }
    let leg: { to: string; mode: TravelMode } | undefined;
    if (patch.legMinutes) {
      // A travel time belongs to the leg as it is now: the place that follows, in the leg's mode
      // (including a mode set by this same request).
      const section = ctx.trips.findSection(trip.id, item.sectionId)!;
      const places = section.items.filter((i) => i.place);
      const next = item.place ? places[places.findIndex((i) => i.id === item.id) + 1] : undefined;
      if (!next) throw badRequest('Nach diesem Ort folgt in seinem Abschnitt kein weiterer Ort');
      const chosen = patch.legMode === undefined ? item : { legMode: patch.legMode, legTo: patch.legTo ?? null };
      leg = { to: next.id, mode: effectiveLegMode(chosen, next.id) ?? section.travelMode };
    }
    ctx.trips.updateItem(item.id, patch, leg);
    return tripResult(ctx, trip.id);
  });

  app.delete('/api/trips/:tripId/items/:itemId', async (request) => {
    const trip = requireTrip(ctx, request);
    const item = ctx.trips.findItem(trip.id, idParam(request, 'itemId'));
    if (!item) throw notFound('Eintrag');
    ctx.trips.deleteItem(item.id);
    return tripResult(ctx, trip.id);
  });

  app.post('/api/trips/:tripId/items/:itemId/restore', async (request) => {
    const trip = requireTrip(ctx, request);
    ctx.trips.restoreItem(trip.id, idParam(request, 'itemId'));
    return tripResult(ctx, trip.id);
  });

  app.put('/api/trips/:tripId/items/order', async (request) => {
    const trip = requireTrip(ctx, request);
    ctx.trips.reorderItems(trip.id, parse(reorderItemsSchema, request.body));
    return tripResult(ctx, trip.id);
  });
}
