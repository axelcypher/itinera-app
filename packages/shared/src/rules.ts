import {
  FOOD_CRITERIA,
  RESERVATION_DETAIL_FIELDS,
  RESERVATION_ZONE_KEYS,
  type FoodRating,
  type Item,
  type ItemType,
  type PlaceKind,
  type PlaceSnapshot,
  type ReservationType,
  type Section,
  type SectionType,
  type TravelMode,
} from './types';

/** Which item types each kind of section holds. The server enforces it; the client uses it to offer only valid drops. */
const ACCEPTS: Record<SectionType, readonly ItemType[]> = {
  list: ['place', 'note'],
  day: ['place', 'note'],
  checklist: ['todo'],
};

export function sectionAccepts(sectionType: SectionType, itemType: ItemType): boolean {
  return ACCEPTS[sectionType].includes(itemType);
}

/** A day of a trip: a day section, which always has its date. */
export type Day = Section & { date: string };
export const isDay = (section: Section): section is Day => section.type === 'day' && !!section.date;

/** Whether an item (or a reservation) has a place: a filter that keeps the type knowing it. */
export const hasPlace = <T extends { place: PlaceSnapshot | null }>(value: T): value is T & { place: PlaceSnapshot } =>
  value.place !== null;

/**
 * Transit stations (only passed through or changed at) step back: no stay, no rating of their own,
 * not counted among the places planned or visited.
 */
export const isTransit = (value: PlaceKind | Pick<Item, 'placeKind'>): boolean =>
  (typeof value === 'string' ? value : value.placeKind) === 'transit';

/** Whether an item is a stop at one of the trip's lodgings (see Item.lodgingId). */
export const isLodgingStop = (item: Pick<Item, 'lodgingId'>): boolean => item.lodgingId !== null;

/**
 * Whether an item is a station of its section: a place of its own, not a stop at the lodging. Stations
 * carry the plan's numbers and are what "Orte" counts; a stop at the lodging has neither.
 */
export const isStation = <T extends Pick<Item, 'lodgingId'> & { place: PlaceSnapshot | null }>(
  item: T,
): item is T & { place: PlaceSnapshot } => item.place !== null && !isLodgingStop(item);

/** Whether an item is a place of its day that counts: a station that is not only passed through. */
export const countsAsPlace = <T extends Pick<Item, 'placeKind' | 'lodgingId'> & { place: PlaceSnapshot | null }>(
  item: T,
): item is T & { place: PlaceSnapshot } => isStation(item) && !isTransit(item);

/**
 * Whether an item may sit in a kind of section: what the section accepts (see sectionAccepts), and a
 * stop at the lodging only on a day, where it lies between the day's places.
 */
export const fitsSection = (sectionType: SectionType, item: Pick<Item, 'type' | 'lodgingId'>): boolean =>
  sectionAccepts(sectionType, item.type) && (!isLodgingStop(item) || sectionType === 'day');

/** Whether a place is a restaurant: marked as one and no transit station (where nothing is rated). */
export const isRestaurant = (item: Pick<Item, 'placeKind' | 'restaurant'>): boolean => item.restaurant && !isTransit(item);

/** Whether any criterion has stars (in a whole rating or in a change of some criteria, where null clears one). */
export const hasFoodRating = (rating: Partial<FoodRating>): boolean =>
  Object.values(rating).some((stars) => typeof stars === 'number');

/** The mean of a restaurant's rated criteria; null for no restaurant or none rated yet. */
export function foodAverage(item: Pick<Item, 'placeKind' | 'restaurant' | 'foodRating'>): number | null {
  if (!isRestaurant(item)) return null;
  const stars = FOOD_CRITERIA.map((criterion) => item.foodRating[criterion]).filter((value) => value !== null);
  return stars.length ? stars.reduce((sum, value) => sum + value, 0) / stars.length : null;
}

/**
 * How a place was, in whole stars: the user's own overall rating, else (for a restaurant) the mean of its
 * food rounded to whole stars; null when neither is there, and always for a transit station.
 */
export function effectiveRating(item: Pick<Item, 'placeKind' | 'rating' | 'restaurant' | 'foodRating'>): number | null {
  if (isTransit(item)) return null;
  if (item.rating !== null) return item.rating;
  const mean = foodAverage(item);
  return mean === null ? null : Math.round(mean);
}

/** Whether a place's rating is its food's mean: a restaurant with food stars but none of the user's own overall. */
export const ratingFromFood = (item: Pick<Item, 'placeKind' | 'rating' | 'restaurant' | 'foodRating'>): boolean =>
  item.rating === null && foodAverage(item) !== null;

/** A place's name as maps and printouts show it: a highlight with a star in front. */
export const markedName = (name: string, kind: PlaceKind): string => (kind === 'highlight' ? `★ ${name}` : name);

/** The first line of a text, as a folded transit card and the printout show a note: "" for none. */
export const firstLine = (text: string): string => text.trim().split(/\r?\n/)[0] ?? '';

/**
 * The end of the stay at a place. A transit station has none: an end time it kept from before it
 * became one stays stored (it comes back with the kind) but does not count.
 */
export const stayEnd = (item: Pick<Item, 'placeKind' | 'endTime'>): string | null => (isTransit(item) ? null : item.endTime);

/**
 * The planned time as the plan, the shared link and the map export show it: "10:00–12:00", "ab 10:00"
 * (open end; `openEnd` is the word in front, the printout leaves it out), the bare time of a transit
 * station (when the train is caught); null without a time.
 */
export function stayLabel(item: Pick<Item, 'placeKind' | 'startTime' | 'endTime'>, openEnd = 'ab '): string | null {
  if (!item.startTime) return null;
  const end = stayEnd(item);
  if (end) return `${item.startTime}–${end}`;
  return isTransit(item) ? item.startTime : `${openEnd}${item.startTime}`;
}

/**
 * The travel mode a place's own choice gives the leg to `nextPlaceId`: the choice belongs to the
 * pair it was made for, so after a reorder, a new place in between or a deletion the leg follows the
 * day's mode again, and an undo that restores the pair restores the choice. Null means "day's mode".
 */
export function effectiveLegMode(
  item: Pick<Item, 'legMode' | 'legTo'>,
  nextPlaceId: string | null | undefined,
): TravelMode | null {
  return item.legMode && item.legTo && item.legTo === nextPlaceId ? item.legMode : null;
}

/**
 * The travel time entered by hand for the leg to `nextPlaceId` when that leg has `mode` (its
 * effective mode: the place's own or the section's), else null. A time read for the train says
 * nothing about the walk, and one read for another pair of places nothing about this one; the stored
 * value stays, so an undo or switching back brings it back.
 */
export function effectiveLegMinutes(
  item: Pick<Item, 'legMinutes' | 'legMinutesTo' | 'legMinutesMode'>,
  nextPlaceId: string | null | undefined,
  mode: TravelMode,
): number | null {
  return item.legMinutes && item.legMinutesTo && item.legMinutesTo === nextPlaceId && item.legMinutesMode === mode
    ? item.legMinutes
    : null;
}

/** Details that usually go into a reservation's title line instead of its detail list. */
export const RESERVATION_TITLE_DETAILS = ['flightNumber', 'from', 'to'] as const;

/**
 * A reservation's extra fields as "Label: value" lines, labelled as in its form. The zone fields only
 * steer the calendar export and are left out, like the `skip` keys (by default the ones in the title).
 */
export function reservationDetailLines(
  reservation: { type: ReservationType; details: Record<string, string> },
  skip: readonly string[] = RESERVATION_TITLE_DETAILS,
): string[] {
  const hidden: readonly string[] = [...skip, ...RESERVATION_ZONE_KEYS];
  const fields = RESERVATION_DETAIL_FIELDS[reservation.type];
  return Object.entries(reservation.details)
    .filter(([key, value]) => value.trim() && !hidden.includes(key))
    .map(([key, value]) => `${fields.find((f) => f.key === key)?.label ?? key}: ${value.trim()}`);
}
