import { countsAsPlace, DAY_COLORS, dayColors, type Section, type TripDetail, type TripStage } from '@itinera/shared';
import { formatDayHeader, formatDayRange } from './format';

// The days' colours come from the shared dayColors (own colour, stage scheme, palette).
export { DAY_COLORS } from '@itinera/shared';
const LIST_COLORS = ['#475569', '#0f766e', '#7c3aed', '#be185d'];

/**
 * The day colours of a trip's sections, worked out once per sections array: every edit brings a new
 * array (the trip comes from the server, never changed in place), so the cache cannot go stale.
 */
const computed = new WeakMap<readonly Section[], Map<string, string>>();
function colorsOf(sections: readonly Section[]): Map<string, string> {
  let colors = computed.get(sections);
  if (!colors) computed.set(sections, (colors = dayColors(sections)));
  return colors;
}

export function sectionColor(trip: Pick<TripDetail, 'sections'>, section: Section): string {
  if (section.type === 'day') return colorsOf(trip.sections).get(section.id) ?? DAY_COLORS[0];
  const lists = trip.sections.filter((s) => s.type !== 'day');
  return LIST_COLORS[Math.max(0, lists.indexOf(section)) % LIST_COLORS.length]!;
}

export function dayIndex(trip: Pick<TripDetail, 'sections'>, section: Section): number {
  return trip.sections.filter((s) => s.type === 'day').findIndex((s) => s.id === section.id);
}

export function sectionLabel(trip: TripDetail, section: Section): string {
  if (section.type !== 'day' || !section.date) return section.title || 'Liste';
  return `Tag ${dayIndex(trip, section) + 1} · ${formatDayHeader(section.date)}`;
}

/** A stage in one line, for its header: "28. Juni – 8. Juli · 11 Tage · 24 Orte". */
export function stageSummary(stage: TripStage): string {
  // Transit stations, only passed through, are no places of the stage.
  const places = stage.days.reduce((total, day) => total + day.items.filter(countsAsPlace).length, 0);
  return [
    formatDayRange(stage.startDate, stage.endDate),
    stage.days.length === 1 ? '1 Tag' : `${stage.days.length} Tage`,
    places > 0 && (places === 1 ? '1 Ort' : `${places} Orte`),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function placeIdsInTrip(trip: TripDetail): Set<string> {
  const ids = new Set<string>();
  for (const section of trip.sections) for (const item of section.items) if (item.place?.placeId) ids.add(item.place.placeId);
  return ids;
}

/** A day of the trip: a day section, which always has its date. */
export type Day = Section & { date: string };
export const isDay = (section: Section): section is Day => section.type === 'day' && !!section.date;

/**
 * The numbers a day's places carry in the plan, on the map, in the timeline and the filter view: every
 * place counts in its order, whether it is hidden on the map, a transit station or filtered out.
 */
export function placeNumbers(section: Pick<Section, 'items'>): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const item of section.items) if (item.place) numbers.set(item.id, numbers.size + 1);
  return numbers;
}

/** Today's date where the trip is (its zone; the browser's without one). */
export function todayIn(timeZone: string | null): string {
  if (!timeZone) return today();
  try {
    // en-CA writes dates as YYYY-MM-DD.
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return today();
  }
}

/** Today as a local calendar date, matching how trip dates are entered. */
export function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** A trip whose last day is over: planning aids (Entdecken, Merkliste, empty lists of places to visit) are of no use any more. */
export const isPastTrip = (trip: Pick<TripDetail, 'endDate'>, on = today()) => trip.endDate < on;

/**
 * The sections before the days that a trip still shows: in a past trip, lists without entries go (a list that
 * still holds places or notes stays, so nothing in it gets out of reach); checklists always stay.
 */
export function shownLists(trip: Pick<TripDetail, 'sections' | 'endDate'>, on = today()): Section[] {
  const past = isPastTrip(trip, on);
  return trip.sections.filter((s) => s.type !== 'day' && !(past && s.type === 'list' && s.items.length === 0));
}
