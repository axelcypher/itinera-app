import {
  countsAsPlace,
  isLodgingStop,
  shownPlace,
  type Item,
  type LegRoute,
  type PlaceSnapshot,
  type Section,
  type SectionRoute,
  type TripDetail,
} from '@itinera/shared';
import { placeNumbers } from '../../../lib/sections';
import { dayLegs, stopPlace, timelineLegs } from '../dayLegs';
import { dayReservations, dayTimeline, type DayReservation } from '../dayReservations';
import { routeTotals } from '../travel';

/**
 * One row of a day in the timeline view (not to be confused with dayTimeline's rows, which it is built
 * from: those also hold notes and know legs only by their side).
 */
export type TripTimelineEntry =
  | { kind: 'place'; key: string; item: Item; place: PlaceSnapshot; number: number }
  /** A stop at the lodging between the places: `place` under the lodging's name (see shownPlace). */
  | { kind: 'stop'; key: string; item: Item; place: PlaceSnapshot }
  | {
      kind: 'leg';
      key: string;
      from: PlaceSnapshot;
      to: PlaceSnapshot;
      route: LegRoute;
      /** For a leg to or from a lodging: what it is ("von Hotel Gracery", "zurück zu Hotel Gracery"). */
      lodging: string | null;
    }
  | { kind: 'reservation'; key: string; dayReservation: DayReservation };

/** A day of the timeline view: its rows and what it adds up to. */
export interface TripTimelineDay {
  entries: TripTimelineEntry[];
  /** The day's places, without the transit stations only passed through. */
  places: number;
  /** Every leg the route has answered for the day as it is (the same ones the plan adds up). */
  travel: { seconds: number; meters: number; legs: number; estimated: boolean };
}

/**
 * A day of the trip as the timeline shows it, in the plan's own order (see dayTimeline): the night's
 * lodging, the places with their legs, the legs to and from the lodgings, and the reservations by
 * time. Notes and to-dos are left out; a leg shows once the route has answered for exactly its ends.
 */
export function tripTimelineDay(
  trip: TripDetail,
  section: Section & { date: string },
  route: SectionRoute | undefined,
): TripTimelineDay {
  const items = section.items;
  const legs = dayLegs(trip, section, items, route);
  const rows = dayTimeline(items, dayReservations(trip, section.date), timelineLegs(legs));
  const byId = new Map(items.map((i) => [i.id, i]));
  const entries: TripTimelineEntry[] = [];
  const numbers = placeNumbers(section);
  let places = 0;
  for (const row of rows) {
    if (row.kind === 'reservation') {
      entries.push({ kind: 'reservation', key: row.entry.key, dayReservation: row.entry });
    } else if (row.kind === 'lodgingLeg') {
      const leg = row.side === 'start' ? legs.start : legs.end;
      if (!leg?.segment) continue;
      entries.push({
        kind: 'leg',
        key: `lodging-${row.side}`,
        from: stopPlace(leg.ends.from),
        to: stopPlace(leg.ends.to),
        route: leg.segment,
        lodging: leg.label,
      });
    } else if (row.item.place) {
      const item = { ...row.item, place: row.item.place };
      const place = shownPlace(item, trip.reservations);
      entries.push(
        isLodgingStop(item)
          ? { kind: 'stop', key: item.id, item, place }
          : { kind: 'place', key: item.id, item, place, number: numbers.get(item.id)! },
      );
      // A station only passed through is no place of the day's tally, nor is a stop at the lodging.
      if (countsAsPlace(item)) places++;
      const segment = legs.byItem.get(item.id);
      const next = segment && byId.get(segment.toItemId);
      if (segment && next?.place) {
        const to = shownPlace({ ...next, place: next.place }, trip.reservations);
        entries.push({ kind: 'leg', key: `leg-${item.id}`, from: place, to, route: segment, lodging: null });
      }
    }
  }
  const totals = routeTotals(legs.all);
  return {
    entries,
    places,
    travel: { ...totals, legs: legs.all.length, estimated: legs.all.some((s) => s.estimated && !s.manual) },
  };
}
