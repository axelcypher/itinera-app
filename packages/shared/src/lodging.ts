import { addDays } from './dates';
import { haversineMeters, optimizeOrder, type LatLng, type OptimizeOptions } from './geo';
import { hasPlace } from './rules';
import type { Item, LegStopRef, LodgingLegChoice, PlaceSnapshot, Reservation, Section, TravelMode } from './types';

// A day starts at the lodging where the night before was spent and ends at the one where the next
// night is: the ways there belong to the day like the legs between its places. The rule lives here,
// so the planner's "Übernachtung", the legs, the route, the optimizer and the assistant agree.

export interface DayLodgings {
  /** Where the night before the day was spent; none on the day of arrival. */
  start: Reservation | null;
  /** Where the night after the day is spent; none on the day of the journey home. */
  end: Reservation | null;
}

export const NO_DAY_LODGINGS: DayLodgings = { start: null, end: null };

/** Which of two lodgings booked for the same night is where one sleeps (negative: `a`). */
function compareStays(a: Reservation, b: Reservation): number {
  // A stay booked inside another (a night in Hakone during a week in Tokyo) checks in later; on the
  // same check-in the shorter stay is the more specific one.
  return (
    b.startAt!.localeCompare(a.startAt!) ||
    a.endAt!.localeCompare(b.endAt!) ||
    b.createdAt.localeCompare(a.createdAt) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * The lodging booked for the night that begins on `night` (YYYY-MM-DD): one from its check-in date up
 * to the night before its check-out date. Dates are compared as written, each local at its lodging,
 * as the planner shows them: a check-in after midnight (01:30 on the 9th) belongs to the 9th, so that
 * stay starts with the night from the 9th to the 10th. A lodging without both dates covers no night.
 * Where stays overlap, the later check-in wins (see compareStays).
 */
export function lodgingForNight(reservations: Reservation[], night: string): Reservation | null {
  let best: Reservation | null = null;
  for (const reservation of reservations) {
    if (reservation.type !== 'lodging' || !reservation.startAt || !reservation.endAt) continue;
    const checkIn = reservation.startAt.slice(0, 10);
    const checkOut = reservation.endAt.slice(0, 10);
    if (checkIn <= night && night < checkOut && (!best || compareStays(reservation, best) < 0)) best = reservation;
  }
  return best;
}

/**
 * The lodgings a day starts and ends at: the one of the night before and the one of the night after.
 * A day of moving on (check-out in Tokyo, check-in in Kyoto) starts at the one and ends at the other.
 */
export function dayLodgings(reservations: Reservation[], date: string): DayLodgings {
  return { start: lodgingForNight(reservations, addDays(date, -1)), end: lodgingForNight(reservations, date) };
}

/** The lodgings a section starts and ends at: a day's (see dayLodgings), none for a list. */
export const sectionLodgings = (reservations: Reservation[], section: Pick<Section, 'type' | 'date'>): DayLodgings =>
  section.type === 'day' && section.date ? dayLodgings(reservations, section.date) : NO_DAY_LODGINGS;

/** A lodging's name as the plan shows it: its title, else its place's name. */
export const lodgingName = (lodging: Reservation & { place: PlaceSnapshot }) => lodging.title || lodging.place.name;

/**
 * The lodging a stop is at (see Item.lodgingId), with its place; undefined for every other item, and
 * where the trip's bookings are not at hand.
 */
export function stopLodging(
  item: Pick<Item, 'lodgingId'>,
  reservations: Reservation[],
): (Reservation & { place: PlaceSnapshot }) | undefined {
  const lodging = item.lodgingId === null ? undefined : reservations.find((r) => r.id === item.lodgingId);
  return lodging && hasPlace(lodging) ? lodging : undefined;
}

/** An item's place as the plan shows it: a stop at a lodging under the lodging's name (see lodgingName), every other under its own. */
export function shownPlace(item: Pick<Item, 'lodgingId'> & { place: PlaceSnapshot }, reservations: Reservation[]): PlaceSnapshot {
  const lodging = stopLodging(item, reservations);
  return lodging ? { ...item.place, name: lodgingName(lodging) } : item.place;
}

/**
 * The lodgings a day can stop at between its places: the one it starts at and the one it ends at, each
 * once and only with a place (a day of moving on has both: luggage left at the old one, an early
 * check-in at the new).
 */
export function stopLodgings({ start, end }: DayLodgings): (Reservation & { place: PlaceSnapshot })[] {
  const withPlace = [start, end].filter((lodging) => lodging !== null).filter(hasPlace);
  return withPlace.filter((lodging, index) => withPlace.findIndex((other) => other.id === lodging.id) === index);
}

/** Closer than this, two places are one spot: the hotel added as a place, or its entrance. */
export const SAME_SPOT_METERS = 50;

/** Whether two places are one spot: the same Google place, or no more than SAME_SPOT_METERS apart. */
export function isSameSpot(a: PlaceSnapshot, b: PlaceSnapshot): boolean {
  return (!!a.placeId && a.placeId === b.placeId) || haversineMeters(a, b) <= SAME_SPOT_METERS;
}

/** One end of a leg to or from a lodging, with what routing and showing it need. */
export interface LegStop extends LegStopRef {
  place: PlaceSnapshot;
  /** The place's name, or the lodging's (see lodgingName). */
  name: string;
}

export interface LodgingLegEnds {
  from: LegStop;
  to: LegStop;
}

export interface DayLodgingLegs {
  /** From the lodging of the night before to the day's first place. */
  start: LodgingLegEnds | null;
  /**
   * From the day's last place to the lodging of the night after; on a day without places that moves
   * on to another lodging, straight from the one to the other.
   */
  end: LodgingLegEnds | null;
}

const placeLegStop = (item: Pick<Item, 'id'> & { place: PlaceSnapshot }): LegStop => ({
  type: 'place',
  id: item.id,
  place: item.place,
  name: item.place.name,
});

const lodgingLegStop = (lodging: Reservation | null): LegStop | null =>
  lodging && hasPlace(lodging) ? { type: 'lodging', id: lodging.id, place: lodging.place, name: lodgingName(lodging) } : null;

/**
 * The legs between a day and its lodgings, for its places in plan order (notes left out, places
 * hidden on the map included, like the legs between places). A lodging without a place has no leg,
 * and none leads to a place that is the lodging itself (see isSameSpot). A day without places has at
 * most the way from one lodging to the next, never back to the same one.
 */
export function lodgingLegs(places: (Pick<Item, 'id'> & { place: PlaceSnapshot })[], lodgings: DayLodgings): DayLodgingLegs {
  const start = lodgingLegStop(lodgings.start);
  const end = lodgingLegStop(lodgings.end);
  const first = places[0];
  const last = places[places.length - 1];
  if (!first || !last) {
    const moving = start && end && start.id !== end.id && !isSameSpot(start.place, end.place);
    return { start: null, end: moving ? { from: start, to: end } : null };
  }
  return {
    start: start && !isSameSpot(start.place, first.place) ? { from: start, to: placeLegStop(first) } : null,
    end: end && !isSameSpot(last.place, end.place) ? { from: placeLegStop(last), to: end } : null,
  };
}

/** Whether a route's lodging leg is the one between these ends (an answer for another order or lodging is not). */
export function isSameLeg(segment: { from: LegStopRef; to: LegStopRef }, ends: LodgingLegEnds): boolean {
  const same = (a: LegStopRef, b: LegStopRef) => a.type === b.type && a.id === b.id;
  return same(segment.from, ends.from) && same(segment.to, ends.to);
}

export const NO_LODGING_LEG_CHOICE: LodgingLegChoice = {
  legMode: null,
  legFrom: null,
  legTo: null,
  legMinutes: null,
  legMinutesFrom: null,
  legMinutesTo: null,
  legMinutesMode: null,
};

type LegIds = { from: Pick<LegStopRef, 'id'>; to: Pick<LegStopRef, 'id'> };

/**
 * The mode chosen for a lodging leg, while the day still has the leg it was chosen for (the same
 * lodging and the same first or last place); null means "the day's mode". Like effectiveLegMode.
 */
export function effectiveLodgingLegMode(choice: LodgingLegChoice, leg: LegIds): TravelMode | null {
  return choice.legMode && choice.legFrom === leg.from.id && choice.legTo === leg.to.id ? choice.legMode : null;
}

/**
 * The travel time entered by hand for a lodging leg, while the day still has that leg and the leg
 * still has `mode` (its effective mode), else null. Like effectiveLegMinutes.
 */
export function effectiveLodgingLegMinutes(choice: LodgingLegChoice, leg: LegIds, mode: TravelMode): number | null {
  return choice.legMinutes &&
    choice.legMinutesFrom === leg.from.id &&
    choice.legMinutesTo === leg.to.id &&
    choice.legMinutesMode === mode
    ? choice.legMinutes
    : null;
}

/**
 * The order of a day's places (indices) for the shortest path between the day's fixed ends: the
 * lodging it starts at and the one it ends at, where they exist. `fixStart` keeps the first place
 * first instead (the default without a start lodging, as before lodgings counted), `fixEnd` the last
 * place last; a pinned place is then the fixed end and its lodging plays no part.
 */
export function optimizeDayOrder(
  places: LatLng[],
  lodgings: { start: LatLng | null; end: LatLng | null },
  options: OptimizeOptions = {},
): number[] {
  const { fixStart = !lodgings.start, fixEnd = false } = options;
  const start = fixStart ? null : lodgings.start;
  const end = fixEnd ? null : lodgings.end;
  const offset = start ? 1 : 0;
  const points = [...(start ? [start] : []), ...places, ...(end ? [end] : [])];
  return optimizeOrder(points, { fixStart: fixStart || !!start, fixEnd: fixEnd || !!end })
    .filter((index) => index >= offset && index < offset + places.length)
    .map((index) => index - offset);
}

/**
 * Like optimizeDayOrder, for a day whose places include stops at the lodging (`stop`): those stay
 * where they are, as the times between them were planned so. The places between two stops, or between
 * a stop and an end of the day, are ordered on their own, the stop beside them as their fixed end;
 * `fixStart` and `fixEnd` apply to the day's first and last run.
 */
export function optimizeDayWithStops(
  places: (LatLng & { stop: boolean })[],
  lodgings: { start: LatLng | null; end: LatLng | null },
  options: OptimizeOptions = {},
): number[] {
  const order: number[] = [];
  let run: number[] = [];
  let start = lodgings.start;
  const flush = (end: LatLng | null, last: boolean) => {
    if (run.length === 0) return;
    const first = order.length === 0;
    const sorted = optimizeDayOrder(
      run.map((index) => places[index]!),
      { start, end },
      { fixStart: first ? options.fixStart : false, fixEnd: last ? options.fixEnd : false },
    );
    order.push(...sorted.map((index) => run[index]!));
    run = [];
  };
  places.forEach((place, index) => {
    if (place.stop) {
      flush(place, false);
      order.push(index);
      start = place;
    } else {
      run.push(index);
    }
  });
  flush(lodgings.end, true);
  return order;
}
