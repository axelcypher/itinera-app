import { hasPlace, isRestaurant, type Item, type PlaceSnapshot, type TripDetail } from '@itinera/shared';
import { placeNumbers } from '../../../lib/sections';
import { isDay, type Day } from '../timeline/TimelineView';

/**
 * What the places of a trip can be filtered by: the restaurant mark and each kind of station (PLACE_KINDS),
 * the kinds in the order they are usually looked for, not that of PLACE_KINDS.
 */
export const PLACE_FILTERS = ['restaurant', 'highlight', 'normal', 'transit'] as const;
export type PlaceFilter = (typeof PLACE_FILTERS)[number];

/** How a filter is named on its button, and what a day without a match is missing. */
export const PLACE_FILTER_WORDS: Record<PlaceFilter, { label: string; none: string }> = {
  restaurant: { label: 'Restaurants', none: 'Kein Restaurant' },
  highlight: { label: 'Highlights', none: 'Kein Highlight' },
  normal: { label: 'Normale Stationen', none: 'Keine normale Station' },
  transit: { label: 'Transit-Stationen', none: 'Keine Transit-Station' },
};

const matchesFilter = (item: Pick<Item, 'placeKind' | 'restaurant'>, filter: PlaceFilter): boolean =>
  filter === 'restaurant' ? isRestaurant(item) : item.placeKind === filter;

/** Whether a place passes the filters: any one of them (none chosen lets every place pass). */
export const passesFilters = (item: Pick<Item, 'placeKind' | 'restaurant'>, filters: ReadonlySet<PlaceFilter>): boolean =>
  filters.size === 0 || [...filters].some((filter) => matchesFilter(item, filter));

/** What a day without a match is missing: the one filter's word, or a general one for several. */
export function missingLabel(filters: ReadonlySet<PlaceFilter>): string {
  const [only] = filters;
  return filters.size === 1 && only ? PLACE_FILTER_WORDS[only].none : 'Keine passende Station';
}

export interface FilteredPlace {
  item: Item;
  place: PlaceSnapshot;
  /** The place's number in its day, as the plan counts it (see placeNumbers). */
  number: number;
}

export interface FilteredDay {
  day: Day;
  places: FilteredPlace[];
}

/** The days of the trip with the places that pass the filters, numbered as in the plan. */
export function filterDays(trip: TripDetail, filters: ReadonlySet<PlaceFilter>): FilteredDay[] {
  return trip.sections.filter(isDay).map((day) => {
    const numbers = placeNumbers(day);
    const places = day.items
      .filter(hasPlace)
      .filter((item) => passesFilters(item, filters))
      .map((item) => ({ item, place: item.place, number: numbers.get(item.id)! }));
    return { day, places };
  });
}
