import {
  hasPlace,
  isSameLeg,
  isSameSpot,
  lodgingLegs,
  sectionLodgings,
  shownPlace,
  type DayLodgings,
  type Item,
  type LegRoute,
  type LegStop,
  type LodgingLegEnds,
  type LodgingSegment,
  type PlaceSnapshot,
  type RouteSegment,
  type Section,
  type SectionRoute,
  type TripDetail,
} from '@itinera/shared';
import type { TimelineLeg } from './dayReservations';
import { legsByItem } from './travel';

/** A leg to or from a lodging as the plan shows it. */
export interface ShownLodgingLeg {
  ends: LodgingLegEnds;
  /** "von Hotel X", "zurück zu Hotel X", "zu Hotel Y", or on a day without places "von Hotel X zu Hotel Y". */
  label: string;
  /** The route's answer for exactly these ends; null until there is one (an older order's is not shown). */
  segment: LodgingSegment | null;
}

/** A day's legs as the plan shows them: between its places, and from and to its lodgings. */
export interface DayLegs {
  lodgings: DayLodgings;
  /** The leg after each place, by its item id (see legsByItem). */
  byItem: Map<string, RouteSegment>;
  start: ShownLodgingLeg | null;
  end: ShownLodgingLeg | null;
  /** Every leg answered for the plan as it is, in the day's order: what the totals add up. */
  all: LegRoute[];
}

function endLabel(leg: LodgingLegEnds, lodgings: DayLodgings): string {
  if (leg.from.type === 'lodging') return `von ${leg.from.name} zu ${leg.to.name}`;
  // Back to where the day started (the same booking, or another one at the same hotel).
  const start = lodgings.start;
  const back = !!start?.place && (start.id === leg.to.id || isSameSpot(start.place, leg.to.place));
  return `${back ? 'zurück zu' : 'zu'} ${leg.to.name}`;
}

/**
 * The legs of a day for its items in this order (while dragging, the planner's), from the route's
 * answer: like legsByItem, a leg the answer has for other ends is left out instead of mislabelled.
 */
export function dayLegs(
  trip: Pick<TripDetail, 'reservations'>,
  section: Pick<Section, 'type' | 'date'>,
  items: Item[],
  route: SectionRoute | undefined,
): DayLegs {
  const lodgings = sectionLodgings(trip.reservations, section);
  // A stop at the lodging as the day's first or last place goes by the lodging's name there too.
  const places = items.filter(hasPlace).map((item) => ({ ...item, place: shownPlace(item, trip.reservations) }));
  const ends = lodgingLegs(places, lodgings);
  const shown = (
    leg: LodgingLegEnds | null,
    segment: LodgingSegment | null | undefined,
    label: (leg: LodgingLegEnds) => string,
  ) => leg && { ends: leg, label: label(leg), segment: segment && isSameLeg(segment, leg) ? segment : null };
  const byItem = legsByItem(items, route?.segments ?? []);
  const start = shown(ends.start, route?.start, (leg) => `von ${leg.from.name}`);
  const end = shown(ends.end, route?.end, (leg) => endLabel(leg, lodgings));
  const all = [...(start?.segment ? [start.segment] : []), ...byItem.values(), ...(end?.segment ? [end.segment] : [])];
  return { lodgings, byItem, start, end, all };
}

/** A leg's end as the leg shows it: a lodging under its own name. */
export const stopPlace = (stop: LegStop): PlaceSnapshot => ({ ...stop.place, name: stop.name });

/** The lodging legs a day's timeline places (see dayTimeline): the ones the route has answered for. */
export const timelineLegs = ({ start, end }: DayLegs): { start: TimelineLeg; end: TimelineLeg } => ({
  start: start?.segment ? start.ends : null,
  end: end?.segment ? end.ends : null,
});
