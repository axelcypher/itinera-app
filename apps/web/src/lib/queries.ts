import { useCallback, useMemo } from 'react';
import { keepPreviousData, queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  effectiveLegMinutes,
  effectiveLegMode,
  effectiveLodgingLegMinutes,
  effectiveLodgingLegMode,
  hasPlace,
  lodgingLegs,
  sectionLodgings,
  type LatLng,
  type LegLines,
  type LegStop,
  type LodgingLegChoice,
  type LodgingLegEnds,
  type RecommendationCategory,
  type Section,
  type Track,
  type TripDetail,
  type TripMutationResult,
} from '@itinera/shared';
import { useToast } from '../components/ui/Toast';
import { api, errorMessage } from './api';

export const keys = {
  config: ['config'] as const,
  me: ['me'] as const,
  trips: ['trips'] as const,
  trip: (id: string) => ['trip', id] as const,
  activity: (tripId: string) => ['activity', tripId] as const,
  place: (placeId: string) => ['place', placeId] as const,
  route: (tripId: string, signature: string) => ['route', tripId, signature] as const,
  recommendations: (tripId: string, category: RecommendationCategory) => ['recommendations', tripId, category] as const,
  photoAlbums: ['photo-albums'] as const,
  savedPlaces: ['saved-places'] as const,
  apiTokens: ['api-tokens'] as const,
  albumPhotos: (albumId: string) => ['album-photos', albumId] as const,
  tripStats: (tripId: string, albumId: string | null) => ['trip-stats', tripId, albumId] as const,
  weather: (tripId: string, startDate: string, endDate: string) => ['weather', tripId, startDate, endDate] as const,
  transitLines: (from: LatLng, to: LatLng) => ['transit-lines', from.lat, from.lng, to.lat, to.lng] as const,
  transitOptions: (from: LatLng, to: LatLng) => ['transit-options', from.lat, from.lng, to.lat, to.lng] as const,
};

/** The lines of the rail network (Tokyo, Kansai, Shinkansen) to choose a leg's lines from, those near its ends first. */
export const useTransitLines = (from: LatLng, to: LatLng, enabled: boolean) =>
  useQuery({
    queryKey: keys.transitLines(from, to),
    queryFn: () => api.transitLines(from, to),
    staleTime: Infinity,
    enabled,
  });

/** Connections to choose from between two points, fastest first. */
export const useTransitOptions = (from: LatLng, to: LatLng, enabled: boolean) =>
  useQuery({
    queryKey: keys.transitOptions(from, to),
    queryFn: () => api.transitOptions(from, to),
    staleTime: Infinity,
    enabled,
  });

export const useConfig = () => useQuery({ queryKey: keys.config, queryFn: api.config, staleTime: Infinity });

export const useTrip = (tripId: string) => useQuery({ queryKey: keys.trip(tripId), queryFn: () => api.trip(tripId) });

/** Ways of days and stays: loaded apart from the trip (Timeline lines can be large), when needed. */
export const useTripActivity = (tripId: string) =>
  useQuery({ queryKey: keys.activity(tripId), queryFn: () => api.tripActivity(tripId), staleTime: Infinity });

export const usePlaceDetails = (placeId: string | null, enabled: boolean) =>
  useQuery({
    queryKey: keys.place(placeId ?? ''),
    queryFn: () => api.placeDetails(placeId!),
    enabled: enabled && !!placeId,
    staleTime: 60 * 60 * 1000,
  });

const placesOf = (section: Section) => section.items.filter(hasPlace);
const placeIds = (section: Section) => placesOf(section).map((i) => i.id);
/** The leg mode each place's leg has as the client shows it (null = day's mode). */
const legModes = (section: Section) => placesOf(section).map((p, i, all) => effectiveLegMode(p, all[i + 1]?.id));
/** The travel time entered by hand for each place's leg as the client shows it (null = the route's). */
const legMinutes = (section: Section) => {
  const modes = legModes(section);
  return placesOf(section).map((p, i, all) => effectiveLegMinutes(p, all[i + 1]?.id, modes[i] ?? section.travelMode));
};

/** The legs to and from a day's lodgings as the client shows them: their ends, own modes and times. */
function shownLodgingLegs(trip: Pick<TripDetail, 'reservations'>, section: Section) {
  const lodgings = sectionLodgings(trip.reservations, section);
  const legs = lodgingLegs(placesOf(section), lodgings);
  const shown = (leg: LodgingLegEnds | null, choice: LodgingLegChoice) => {
    if (!leg) return null;
    const mode = effectiveLodgingLegMode(choice, leg);
    return { leg, mode, minutes: effectiveLodgingLegMinutes(choice, leg, mode ?? section.travelMode) };
  };
  return { lodgings, start: shown(legs.start, section.startLeg), end: shown(legs.end, section.endLeg) };
}

/** What the legs of a day depend on beyond the day itself: its lodgings, and the ways set for legs. */
type RouteTrip = Pick<TripDetail, 'reservations'> & { tracks?: Track[]; legLines?: LegLines[] };

/**
 * Changes whenever the legs of a day would change: travel modes and times, which places follow each
 * other, and the legs to and from its lodgings (their ends and where those are).
 */
export function routeSignature(trip: RouteTrip, section: Section): string {
  const modes = legModes(section);
  const minutes = legMinutes(section);
  const places = placesOf(section).map((p, i) => `${p.id}@${p.place.lat},${p.place.lng}:${modes[i] ?? ''}:${minutes[i] ?? ''}`);
  const { start, end } = shownLodgingLegs(trip, section);
  const stop = ({ id, place }: LegStop) => `${id}@${place.lat},${place.lng}`;
  const lodging = (shown: ReturnType<typeof shownLodgingLegs>['start']) =>
    shown ? `${stop(shown.leg.from)}>${stop(shown.leg.to)}:${shown.mode ?? ''}:${shown.minutes ?? ''}` : '';
  // A leg's own way (drawn, GPX, typed length) changes its length and line: the legs of this day that have one.
  // Both ends of both lodging legs: on a day of moving on without places, the leg runs lodging to lodging.
  const ends = new Set([
    ...placesOf(section).map((p) => p.id),
    start?.leg.from.id,
    start?.leg.to.id,
    end?.leg.from.id,
    end?.leg.to.id,
  ]);
  const ways = (trip.tracks ?? [])
    .filter((t) => t.fromId && ends.has(t.fromId))
    .map((t) => `${t.fromId}>${t.toId}:${t.id}`)
    .sort();
  // So do the lines chosen for a leg by public transport.
  const lines = (trip.legLines ?? [])
    .filter((l) => ends.has(l.fromId))
    .map((l) => `${l.fromId}>${l.toId}:${l.lineIds.join(',')}`)
    .sort();
  return `${section.id}|${section.travelMode}|${places.join(';')}|${lodging(start)}|${lodging(end)}|${ways.join(';')}|${lines.join(';')}`;
}

/**
 * Legs of a day as the client shows it. The place order travels with the request, so a route asked
 * for right after an optimistic move never describes the order the server had a moment ago; so do
 * the lodgings it starts and ends at, and the modes and times of the legs there.
 */
export const routeQueryOptions = (trip: RouteTrip & Pick<TripDetail, 'id'>, section: Section) => {
  const tripId = trip.id;
  const lodging = shownLodgingLegs(trip, section);
  // Legs between places, or one to or from a lodging (a day with one place, or none, has those).
  const enabled = section.type === 'day' && (placeIds(section).length > 1 || !!lodging.start || !!lodging.end);
  return queryOptions({
    queryKey: keys.route(tripId, routeSignature(trip, section)),
    // Order, lodgings, modes and times travel with the request, so the answer always matches this key.
    queryFn: () =>
      api.sectionRoute(tripId, section.id, placeIds(section), legModes(section), legMinutes(section), {
        start: lodging.lodgings.start?.id ?? null,
        end: lodging.lodgings.end?.id ?? null,
        startMode: lodging.start?.mode ?? null,
        startMinutes: lodging.start?.minutes ?? null,
        endMode: lodging.end?.mode ?? null,
        endMinutes: lodging.end?.minutes ?? null,
      }),
    enabled,
    // The server caches legs, and the key changes with every relevant edit.
    staleTime: Infinity,
    // Show the old legs until the new ones arrive (legsByItem drops pairs that no longer follow each
    // other), so a mode change or a reorder does not make every leg of the day blink out. Not for a
    // day that has no route any more (TanStack would keep the old data even for a disabled query).
    placeholderData: enabled ? keepPreviousData : undefined,
  });
};

export const useSectionRoute = (trip: RouteTrip & Pick<TripDetail, 'id'>, section: Section) =>
  useQuery(routeQueryOptions(trip, section));

/** In-flight trip mutations per query client and trip, to keep their responses in order. */
interface Sequencer {
  pending: number;
  /** A response was dropped while others were in flight; refetch once all settle. */
  dirty: boolean;
  /** A mutation failed; restore `base` once all settle. */
  failed: boolean;
  /** The last confirmed trip, taken before the first optimistic change of a batch. */
  base?: TripDetail;
}
const sequencers = new WeakMap<QueryClient, Map<string, Sequencer>>();
function sequencerFor(queryClient: QueryClient, tripId: string): Sequencer {
  let byTrip = sequencers.get(queryClient);
  if (!byTrip) sequencers.set(queryClient, (byTrip = new Map()));
  let sequencer = byTrip.get(tripId);
  if (!sequencer) byTrip.set(tripId, (sequencer = { pending: 0, dirty: false, failed: false }));
  return sequencer;
}

/**
 * Runs a trip mutation. Each answer carries the whole trip, but answers of overlapping mutations can
 * arrive in any order: only an answer with nothing else in flight is written to the cache; otherwise
 * the trip is refetched once everything has settled. A failure shows a toast, puts the last confirmed
 * trip back (works offline, where a refetch would fail too) and then refetches.
 */
export function useTripMutation(tripId: string) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useCallback(
    async <T extends TripMutationResult>(call: () => Promise<T>): Promise<T | undefined> => {
      const sequencer = sequencerFor(queryClient, tripId);
      sequencer.pending++;
      // A refetch already on its way would land on top of this change with older data.
      void queryClient.cancelQueries({ queryKey: keys.trip(tripId) });
      try {
        const result = await call();
        if (sequencer.pending === 1 && !sequencer.dirty && !sequencer.failed) {
          queryClient.setQueryData(keys.trip(tripId), result.trip);
        } else {
          sequencer.dirty = true;
        }
        return result;
      } catch (error) {
        toast.error(errorMessage(error));
        sequencer.failed = true;
        return undefined;
      } finally {
        sequencer.pending--;
        if (sequencer.pending === 0) {
          if (sequencer.failed && sequencer.base) queryClient.setQueryData(keys.trip(tripId), sequencer.base);
          if (sequencer.failed || sequencer.dirty) void queryClient.invalidateQueries({ queryKey: keys.trip(tripId) });
          sequencer.base = undefined;
          sequencer.dirty = false;
          sequencer.failed = false;
        }
        void queryClient.invalidateQueries({ queryKey: keys.trips });
      }
    },
    [queryClient, toast, tripId],
  );
}

/** Applies a change to the cached trip right away, before the server confirms it. */
export function useOptimisticTrip(tripId: string) {
  const queryClient = useQueryClient();
  return useMemo(
    () => (update: (trip: TripDetail) => TripDetail) => {
      void queryClient.cancelQueries({ queryKey: keys.trip(tripId) });
      const sequencer = sequencerFor(queryClient, tripId);
      // Remember the confirmed state once per batch of overlapping changes, for the rollback.
      sequencer.base ??= queryClient.getQueryData<TripDetail>(keys.trip(tripId));
      queryClient.setQueryData<TripDetail>(keys.trip(tripId), (trip) => (trip ? update(trip) : trip));
    },
    [queryClient, tripId],
  );
}
