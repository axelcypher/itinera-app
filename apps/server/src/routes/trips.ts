import type { FastifyInstance } from 'fastify';
import {
  createItemSchema,
  createSectionSchema,
  createTripSchema,
  effectiveLegMinutes,
  effectiveLegMode,
  effectiveLodgingLegMinutes,
  effectiveLodgingLegMode,
  fitsSection,
  hasFoodRating,
  hasPlace,
  isLodgingStop,
  isTransit,
  lodgingLegs,
  NO_DAY_LODGINGS,
  optimizeDayWithStops,
  optimizeSectionSchema,
  recommendationQuerySchema,
  reorderItemsSchema,
  routeQuerySchema,
  sectionLodgings,
  updateItemSchema,
  updateSectionSchema,
  updateTripSchema,
  type DayLodgings,
  type LatLng,
  type LegRoute,
  type LodgingLegChoice,
  type LodgingLegEnds,
  type LodgingLegPatch,
  type LodgingSegment,
  type RecommendationCategory,
  type RouteSegment,
  type Section,
  type SectionRoute,
  type TravelMode,
} from '@itinera/shared';
import { GOOGLE_RATE_LIMIT, idParam, requireTrip, requireUser, ROUTE_RATE_LIMIT, tripResult, type AppContext } from '../context';
import { badRequest, notFound, parse } from '../http/errors';
import { toSnapshot } from '../places/service';
import { planTransit, transitArea } from '../transit';
import { listLegLines, listLegTracks } from '../trips/activity-store';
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
const NO_STAY = 'Transit-Stationen haben keine Aufenthaltsdauer (nur eine Zeit)';
const NO_TRANSIT_RESTAURANT = 'Transit-Stationen sind keine Restaurants';
const NO_TRANSIT_RATING = 'Transit-Stationen werden nicht bewertet';
const NO_STOP_MARKS = 'Ein Zwischenstopp in der Unterkunft hat keine Art, Bewertung oder Restaurant-Markierung';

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

  /** The lodgings a day starts and ends at (none for lists). */
  const lodgingsOf = (tripId: string, section: Section): DayLodgings =>
    section.type === 'day' ? sectionLodgings(ctx.extras.listReservations(tripId), section) : NO_DAY_LODGINGS;

  /**
   * A lodging leg's choice names a leg that can exist: from a lodging with a place to a place of the
   * trip (start), or from a place or a lodging to a lodging (end). Like a leg between places, it is
   * stored for the leg the client shows; while the day does not have that leg, it has no effect.
   */
  const checkLodgingLeg = (tripId: string, side: 'start' | 'end', { from, to }: LodgingLegPatch) => {
    const lodging = (id: string) => {
      const reservation = ctx.extras.findReservation(tripId, id);
      return reservation?.type === 'lodging' && !!reservation.place;
    };
    const place = (id: string) => !!ctx.trips.findItem(tripId, id)?.place;
    if (side === 'start' && !(lodging(from!) && place(to!))) {
      throw badRequest('Die Strecke von der Unterkunft führt von einer Unterkunft mit Ort zu einem Ort dieser Reise');
    }
    if (side === 'end' && !((place(from!) || lodging(from!)) && lodging(to!))) {
      throw badRequest(
        'Die Strecke zur Unterkunft führt von einem Ort oder einer Unterkunft dieser Reise zu einer Unterkunft mit Ort',
      );
    }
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
      coverCredit: (place.photoName && ctx.places.cachedPhoto(input.destinationPlaceId, place.photoName)?.attributions) || [],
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
    const patch = parse(updateSectionSchema, request.body);
    if (patch.stageTitle !== undefined && section.type !== 'day') throw badRequest('Etappen beginnen nur an Tagen');
    if (patch.color !== undefined && section.type !== 'day') throw badRequest('Farben gibt es nur für Tage');
    // A scheme belongs to a stage: the day must start one (now, or with this change).
    const startsStage = patch.stageTitle !== undefined ? patch.stageTitle !== null : section.stageTitle !== null;
    if (patch.stageScheme && !startsStage) throw badRequest('Ein Farbschema gibt es nur für Etappen');
    for (const [side, leg] of [
      ['start', patch.startLeg],
      ['end', patch.endLeg],
    ] as const) {
      if (!leg) continue;
      if (section.type !== 'day') throw badRequest('Strecken zu Unterkünften gibt es nur an Tagen');
      if (leg.legMode || leg.legMinutes) checkLodgingLeg(trip.id, side, leg);
    }
    ctx.trips.updateSection(section.id, patch);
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
    const places = section.items.filter(hasPlace);
    // The day runs from the lodging of the night before to the one of the night after: fixed ends, like
    // the stops at a lodging between its places.
    const lodgings = lodgingsOf(trip.id, section);
    const order = optimizeDayWithStops(
      places.map((i) => ({ ...i.place, stop: isLodgingStop(i) })),
      { start: lodgings.start?.place ?? null, end: lodgings.end?.place ?? null },
      options,
    );
    if (order.some((index, i) => index !== i)) {
      // Notes stay at their slots; the places fill the remaining slots in the optimised order.
      const sorted = order.map((index) => places[index]!);
      const itemIds = section.items.map((item) => (item.place ? sorted.shift()!.id : item.id));
      ctx.trips.reorderItems(trip.id, { sections: [{ sectionId: section.id, itemIds }] });
    }
    return tripResult(ctx, trip.id);
  });

  /**
   * Travel legs between consecutive places, and from and to the lodgings the day starts and ends at
   * (see lodgingLegs). With ?items= the client names the places in the order it shows them, with
   * ?modes= and ?minutes= the leg modes and hand-entered travel times it shows, and with
   * ?startLodging=, ?endLodging=, ?startMode= … the lodging legs as it shows them; that keeps legs
   * right while a reorder, a move or a mode or time change is still on its way to the server (so
   * places of the whole trip are accepted, each at most once). Without them, the stored order,
   * lodgings, modes and times are used (a time only while it fits its leg).
   */
  app.get('/api/trips/:tripId/sections/:sectionId/route', ROUTE_RATE_LIMIT, async (request) => {
    const trip = requireTrip(ctx, request);
    const section = requireSection(trip.id, idParam(request, 'sectionId'));
    const query = parse(routeQuerySchema, request.query);
    const { items, modes, minutes } = query;
    // Without ?items= the section's own places; capped like the query, so one request stays bounded.
    const places = (items ? ctx.trips.placesInOrder(trip.id, items) : section.items.filter(hasPlace)).slice(0, 100);

    const own = lodgingsOf(trip.id, section);
    const shownLodging = (id: string | undefined, stored: DayLodgings['start']) => {
      if (id === undefined) return stored;
      if (id === '') return null;
      const lodging = ctx.extras.findReservation(trip.id, id);
      if (lodging?.type !== 'lodging') throw notFound('Unterkunft');
      return lodging;
    };
    // Only days start and end at a lodging.
    const ends =
      section.type === 'day'
        ? lodgingLegs(places, {
            start: shownLodging(query.startLodging, own.start),
            end: shownLodging(query.endLodging, own.end),
          })
        : lodgingLegs(places, NO_DAY_LODGINGS);

    // A leg's own way (drawn, from a GPX file, a typed length) replaces the route's length, and its line
    // where it has one; a time entered by hand replaces the route's (or the way's recorded) time.
    const legTracks = new Map(listLegTracks(ctx.db, trip.id).map((track) => [`${track.fromId}|${track.toId}`, track]));
    const legLines = new Map(listLegLines(ctx.db, trip.id).map((choice) => [`${choice.fromId}|${choice.toId}`, choice.lineIds]));
    const timing = async (
      from: LatLng & { id: string },
      to: LatLng & { id: string },
      mode: TravelMode,
      manual: number | null,
    ): Promise<LegRoute> => {
      const google = await ctx.places.route(from, to, mode);
      // Where Google has no public transport (Japan: Tokyo, Kansai, the Shinkansen), the network of our own stands in for its car
      // route or estimate: lines (the ones chosen for the leg, if any), transfers and an estimated time.
      const lineChoice = legLines.get(`${from.id}|${to.id}`) ?? null;
      const transit =
        mode === 'TRANSIT' && (google.estimated || google.fallbackMode) && transitArea(from) && transitArea(to)
          ? planTransit(from, to, lineChoice)
          : null;
      const leg = transit
        ? { ...google, durationSeconds: transit.minutes * 60, distanceMeters: transit.distanceMeters, polyline: transit.polyline }
        : google;
      const track = legTracks.get(`${from.id}|${to.id}`);
      // A way of the leg's own (typed, drawn, GPX) replaces the network's plan along with Google's.
      const ownWay = !!track?.polyline;
      const shownTransit = ownWay ? null : transit;
      return {
        mode,
        durationSeconds: manual ? manual * 60 : (track?.durationSeconds ?? leg.durationSeconds),
        distanceMeters: track ? track.distanceMeters : leg.distanceMeters,
        polyline: track?.polyline ?? leg.polyline,
        estimated: ownWay || shownTransit ? false : leg.estimated,
        fallbackMode: ownWay || shownTransit ? null : leg.fallbackMode,
        manual: !!manual,
        track: track ? { id: track.id, source: track.source } : null,
        transit: shownTransit,
        lineChoice,
      };
    };
    const lodgingLeg = async (
      leg: LodgingLegEnds | null,
      choice: LodgingLegChoice,
      shownMode: TravelMode | '' | undefined,
      shownMinutes: number | null | undefined,
    ): Promise<LodgingSegment | null> => {
      if (!leg) return null;
      const mode = (shownMode !== undefined ? shownMode || null : effectiveLodgingLegMode(choice, leg)) ?? section.travelMode;
      const manual = shownMinutes !== undefined ? shownMinutes : effectiveLodgingLegMinutes(choice, leg, mode);
      return {
        from: { type: leg.from.type, id: leg.from.id },
        to: { type: leg.to.type, id: leg.to.id },
        ...(await timing({ ...leg.from.place, id: leg.from.id }, { ...leg.to.place, id: leg.to.id }, mode, manual)),
      };
    };

    const legs = places.slice(1).map((to, i) => ({ from: places[i]!, to, index: i }));
    // The (at most two) lodging legs run beside the bounded place legs.
    const [segments, start, end] = await Promise.all([
      mapLimited(legs, ROUTE_CONCURRENCY, async ({ from, to, index }): Promise<RouteSegment> => {
        const chosen = modes ? modes[index] || null : effectiveLegMode(from, to.id);
        const mode = chosen ?? section.travelMode;
        const manual = minutes ? (minutes[index] ?? null) : effectiveLegMinutes(from, to.id, mode);
        return {
          fromItemId: from.id,
          toItemId: to.id,
          ...(await timing({ ...from.place, id: from.id }, { ...to.place, id: to.id }, mode, manual)),
        };
      }),
      lodgingLeg(ends.start, section.startLeg, query.startMode, query.startMinutes),
      lodgingLeg(ends.end, section.endLeg, query.endMode, query.endMinutes),
    ]);
    return { sectionId: section.id, mode: section.travelMode, segments, start, end } satisfies SectionRoute;
  });

  // ---------------------------------------------------------------- items

  app.post('/api/trips/:tripId/sections/:sectionId/items', GOOGLE_RATE_LIMIT, async (request, reply) => {
    const trip = requireTrip(ctx, request);
    const section = requireSection(trip.id, idParam(request, 'sectionId'));
    const input = parse(createItemSchema, request.body);
    // A stop at the lodging becomes a place item that points at its booking.
    const created =
      input.type === 'lodgingStop'
        ? { type: 'place' as const, lodgingId: input.reservationId }
        : { type: input.type, lodgingId: null };
    if (!fitsSection(section.type, created)) throw badRequest('Dieser Eintrag passt nicht in diesen Abschnitt');
    if (created.type === 'place' && 'startTime' in input && input.startTime && input.endTime && input.endTime < input.startTime) {
      throw badRequest('Endzeit liegt vor der Startzeit');
    }
    if (input.type === 'lodgingStop') {
      const lodging = ctx.extras.findReservation(trip.id, input.reservationId);
      if (lodging?.type !== 'lodging') throw notFound('Unterkunft');
      if (!hasPlace(lodging)) throw badRequest('Die Unterkunft hat keinen Ort');
      const stop = ctx.trips.createItem(trip.id, section.id, {
        type: 'place',
        notes: input.notes,
        startTime: input.startTime,
        endTime: input.endTime,
        place: lodging.place,
        lodgingId: lodging.id,
      });
      return reply.status(201).send(tripResult(ctx, trip.id, stop.id));
    }
    const transitPlace = input.type === 'place' && !!input.placeKind && isTransit(input.placeKind);
    if (transitPlace && input.endTime) throw badRequest(NO_STAY);
    if (transitPlace && input.restaurant) throw badRequest(NO_TRANSIT_RESTAURANT);
    const item =
      input.type === 'place'
        ? ctx.trips.createItem(trip.id, section.id, {
            type: 'place',
            notes: input.notes,
            startTime: input.startTime,
            endTime: input.endTime,
            placeKind: input.placeKind,
            restaurant: input.restaurant,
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
    if (patch.placeKind && !item.place) throw badRequest('Eine Art haben nur Orte');
    if (isLodgingStop(item) && (patch.placeKind || patch.rating || patch.restaurant || hasFoodRating(patch.foodRating ?? {}))) {
      throw badRequest(NO_STOP_MARKS);
    }
    const transit = isTransit(patch.placeKind ?? item.placeKind);
    // Not even clearing it: the end a transit station kept is left alone until it is an ordinary place again.
    if (transit && patch.endTime !== undefined) throw badRequest(NO_STAY);
    if (transit && patch.rating) throw badRequest(NO_TRANSIT_RATING);
    // Food stars are given, not only cleared: clearing is allowed wherever stars are kept, unseen.
    const foodRated = hasFoodRating(patch.foodRating ?? {});
    if ((patch.restaurant || foodRated) && !item.place) throw badRequest('Restaurants gibt es nur unter den Orten');
    if (transit && patch.restaurant) throw badRequest(NO_TRANSIT_RESTAURANT);
    if (transit && foodRated) throw badRequest(NO_TRANSIT_RATING);
    if (foodRated && !(patch.restaurant ?? item.restaurant))
      throw badRequest('Das Essen lässt sich nur bei Restaurants bewerten');
    const start = patch.startTime === undefined ? item.startTime : patch.startTime;
    const end = patch.endTime === undefined ? item.endTime : patch.endTime;
    const reversed = !!(start && end && end < start);
    // A transit station keeps the end time it had as an ordinary one, unseen and unchecked: moving its
    // time leaves that end alone. It counts again only when the place becomes an ordinary one; an end
    // that by then lies before the start can be no stay, so it goes with that change of kind.
    const becomesOrdinary = !transit && isTransit(item) && patch.endTime === undefined;
    if (reversed && !transit && !becomesOrdinary) throw badRequest('Endzeit liegt vor der Startzeit');
    if (patch.rating && !item.place) throw badRequest('Bewerten lassen sich nur Orte');
    if (patch.legMode) {
      // A leg starts at a place and goes to another place of this trip.
      const target = patch.legTo ? ctx.trips.findItem(trip.id, patch.legTo) : undefined;
      if (!item.place || !target?.place || target.id === item.id) {
        throw badRequest('Strecken gibt es nur zwischen zwei Orten dieser Reise');
      }
    }
    if (patch.legMinutes) {
      // Like a leg mode: stored for the leg the client names (the pair as it showed it, and its mode).
      // If that is no longer the leg, the time stays without effect until it is again.
      const target = ctx.trips.findItem(trip.id, patch.legMinutesTo!);
      if (!item.place || !target?.place || target.id === item.id) {
        throw badRequest('Fahrzeiten gibt es nur für Strecken zwischen zwei Orten dieser Reise');
      }
    }
    ctx.trips.updateItem(item.id, reversed && becomesOrdinary ? { ...patch, endTime: null } : patch);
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
