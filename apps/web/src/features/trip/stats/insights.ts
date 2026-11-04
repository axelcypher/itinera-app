import {
  activityGroup,
  addDays,
  countsAsPlace,
  cuisine,
  decodePolyline,
  FLIGHT_ESTIMATE_METERS,
  hasPlace,
  isTransit,
  lineLength,
  MODE_KINDS,
  plannedHours,
  stayEnd,
  type ActivityGroup,
  type Item,
  type LegRoute,
  type MoveKind,
  type PlaceSnapshot,
  type Section,
  type SectionRoute,
  type TransitLineKind,
  type TripActivity,
  type TripDetail,
  type Visit,
} from '@itinera/shared';
import { dayLegs } from '../dayLegs';

// The trip in numbers beyond its spending: how far and how it moved, when the days began and ended,
// where the time went, and how it was. Recorded data (Timeline, Samsung Health, Google Fit) wins over
// the plan wherever a day has it; the plan stands in otherwise, and the result says which it is.

/** Ways grouped for the statistics: the finer kinds of recorded ways fold into these. */
export const MOVE_GROUPS = ['walk', 'transit', 'car', 'bicycle', 'flight', 'ferry', 'other'] as const;
export type MoveGroup = (typeof MOVE_GROUPS)[number];

/** Labels and the fixed colours (a validated categorical palette, in this order; never by rank). */
export const MOVE_GROUP_INFO: Record<MoveGroup, { label: string; color: string }> = {
  walk: { label: 'Zu Fuß', color: '#2a78d6' },
  transit: { label: 'ÖPNV & Bahn', color: '#eb6834' },
  car: { label: 'Auto & Taxi', color: '#1baf7a' },
  bicycle: { label: 'Fahrrad', color: '#eda100' },
  flight: { label: 'Flug', color: '#e87ba4' },
  ferry: { label: 'Fähre & Boot', color: '#008300' },
  other: { label: 'Sonstiges', color: '#6250d6' },
};

export function moveGroup(kind: MoveKind): MoveGroup {
  switch (kind) {
    case 'walk':
    case 'run':
      return 'walk';
    case 'bus':
    case 'train':
    case 'subway':
    case 'tram':
    case 'transit':
      return 'transit';
    case 'car':
      return 'car';
    case 'bicycle':
      return 'bicycle';
    case 'flight':
      return 'flight';
    case 'ferry':
      return 'ferry';
    default:
      return 'other';
  }
}

export const ACTIVITY_INFO: Record<ActivityGroup, { label: string }> = {
  food: { label: 'Essen & Trinken' },
  nightlife: { label: 'Bars & Nachtleben' },
  sights: { label: 'Sehenswürdigkeiten' },
  museums: { label: 'Museen' },
  nature: { label: 'Natur & Parks' },
  shopping: { label: 'Shopping' },
  lodging: { label: 'Unterkunft' },
  transport: { label: 'Verkehr' },
  other: { label: 'Sonstiges' },
};

/** About this many steps make a kilometre walked (an average stride of 0.75 m). */
export const STEPS_PER_KM = 1330;

const daysOf = (trip: TripDetail) => trip.sections.filter((s): s is Section & { date: string } => s.type === 'day' && !!s.date);
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** Minutes between two local date-times (YYYY-MM-DDTHH:mm). */
export function minutesBetween(start: string, end: string): number {
  const at = (value: string) =>
    Date.UTC(+value.slice(0, 4), +value.slice(5, 7) - 1, +value.slice(8, 10), +value.slice(11, 13), +value.slice(14, 16));
  return Math.round((at(end) - at(start)) / 60_000);
}

// ------------------------------------------------------------ movement

export interface DayMovement {
  section: Section;
  date: string;
  dayNumber: number;
  /** recorded: ways from Google Maps Timeline; planned: the plan's legs (and ways added to the day). */
  source: 'recorded' | 'planned';
  /** Metres per group on the ground, only groups with any; flights are left out (see flightMeters). */
  byGroup: { group: MoveGroup; meters: number }[];
  meters: number;
  /** Flown that day: not part of the distance travelled. */
  flightMeters: number;
  /** Walked that day: measured by a step counter where imported or typed, else the ways on foot. */
  walkedMeters: number;
  walkedMeasured: boolean;
  /** The plan's legs (or the activity) are still loading for this day. */
  loading: boolean;
  /** Steps counted (Samsung Health, Google Fit, typed); otherwise estimated from the distance walked. */
  steps: number | null;
  stepsEstimated: boolean;
  /** The distance a step counter measured (walking and running), when imported or typed. */
  measuredMeters: number | null;
  /** Rail lines ridden (Tokyo, Kansai, Shinkansen): recorded rides matched to lines, or the plan's rides. */
  byLine: LineDistance[];
}

/** How far a line was ridden. */
export interface LineDistance {
  key: string;
  name: string;
  operator: string | null;
  color: string | null;
  /** Its code and kind, for its badge (see LineBadge). */
  ref: string | null;
  kind: TransitLineKind | null;
  meters: number;
}

export interface Movement {
  days: DayMovement[];
  /** On the ground, by group; flights are left out. */
  totals: { group: MoveGroup; meters: number }[];
  meters: number;
  /** Flown over the whole trip, said beside the distance. */
  flightMeters: number;
  /** Rail lines ridden over the trip, longest first. */
  byLine: LineDistance[];
  /** Days whose ways are recorded rather than planned. */
  recordedDays: number;
}

/** No activity data yet (still loading, or none at all). */
const NO_ACTIVITY: TripActivity = { tracks: [], visits: [] };

const legGroup = (leg: LegRoute): MoveGroup =>
  // A leg without a route over 1000 km is estimated as a flight, whatever its mode; a length typed for
  // it (still no line) keeps it one. A drawn or recorded line says how it was travelled: by its mode.
  leg.estimated && leg.track?.source !== 'drawn' && leg.track?.source !== 'gpx' && leg.distanceMeters > FLIGHT_ESTIMATE_METERS
    ? 'flight'
    : moveGroup(MODE_KINDS[leg.mode]);

/**
 * How far a day went, by group. A day with Timeline ways counts those only (what really happened, a
 * hike on it included); any other day counts its plan's legs (as the route has them, own ways of legs
 * included) plus the ways added to it (a hike from a GPX file). Flights are counted apart: flying is
 * no distance travelled in the sense of the day.
 */
export function dayMovement(
  trip: Pick<TripDetail, 'reservations' | 'dayMetrics'>,
  section: Section & { date: string },
  dayNumber: number,
  /** Undefined while it loads: the day counts as loading. */
  loadedActivity: TripActivity | undefined,
  route: SectionRoute | undefined,
): DayMovement {
  const activity = loadedActivity ?? NO_ACTIVITY;
  const metrics = trip.dayMetrics.find((m) => m.date === section.date);
  const ways = activity.tracks.filter((t) => t.date === section.date);
  const recorded = ways.some((t) => t.source === 'timeline');
  const sums = new Map<MoveGroup, number>();
  const add = (group: MoveGroup, meters: number) => sums.set(group, (sums.get(group) ?? 0) + meters);
  // A day with fewer than two places and no lodging leg has no route to wait for.
  const needsRoute = section.items.filter(hasPlace).length > 1 || !!route;
  const lines = new Map<string, LineDistance>();
  const addLine = (line: Omit<LineDistance, 'meters' | 'key'> & { lineId: string }, meters: number) => {
    const known = lines.get(line.lineId) ?? {
      key: line.lineId,
      name: line.name,
      operator: line.operator,
      color: line.color,
      ref: line.ref,
      kind: line.kind,
      meters: 0,
    };
    known.meters += meters;
    lines.set(line.lineId, known);
  };
  if (!recorded && route) {
    for (const leg of dayLegs(trip, section, section.items, route).all) {
      add(legGroup(leg), leg.distanceMeters);
      // A leg's own way says nothing about lines: only the network's plan does.
      if (leg.transit && !leg.track) {
        for (const ride of leg.transit.rides) {
          addLine(
            {
              lineId: ride.lineId,
              name: ride.lineNameEn ?? ride.lineName,
              operator: ride.operator,
              color: ride.color,
              ref: ride.lineRef,
              kind: ride.kind,
            },
            lineLength(decodePolyline(ride.polyline)),
          );
        }
      }
    }
  }
  for (const way of ways) {
    if ((way.source === 'timeline') !== recorded) continue;
    add(moveGroup(way.kind), way.distanceMeters);
    for (const line of way.lines ?? []) {
      const name = line.lineNameEn ?? line.lineName;
      addLine({ ...line, name, ref: line.lineRef, kind: line.lineKind }, line.meters);
    }
  }
  const flightMeters = sums.get('flight') ?? 0;
  sums.delete('flight');
  const byGroup = [...sums]
    .map(([group, meters]) => ({ group, meters }))
    .sort((a, b) => MOVE_GROUPS.indexOf(a.group) - MOVE_GROUPS.indexOf(b.group));
  const onFoot = sums.get('walk') ?? 0;
  const measured = metrics?.distanceMeters ?? null;
  const counted = metrics?.steps ?? null;
  return {
    section,
    date: section.date,
    dayNumber,
    source: recorded ? 'recorded' : 'planned',
    byGroup,
    meters: byGroup.reduce((sum, g) => sum + g.meters, 0),
    flightMeters,
    walkedMeters: measured ?? onFoot,
    walkedMeasured: measured !== null,
    loading: !loadedActivity || (!recorded && needsRoute && !route),
    steps: counted ?? (onFoot > 0 ? Math.round(((onFoot / 1000) * STEPS_PER_KM) / 100) * 100 : null),
    stepsEstimated: counted === null && onFoot > 0,
    measuredMeters: measured,
    byLine: [...lines.values()].sort((a, b) => b.meters - a.meters),
  };
}

/** Line distances added up per line, longest first. */
function sumLines(parts: LineDistance[]): LineDistance[] {
  const lines = new Map<string, LineDistance>();
  for (const part of parts) {
    const known = lines.get(part.key);
    if (known) known.meters += part.meters;
    else lines.set(part.key, { ...part });
  }
  return [...lines.values()].sort((a, b) => b.meters - a.meters);
}

/** How far each day went (see dayMovement), and the trip's distance per group. */
export function tripMovement(
  trip: TripDetail,
  /** Undefined while it loads: the days count as loading. */
  loadedActivity: TripActivity | undefined,
  routes: Map<string, SectionRoute | undefined>,
): Movement {
  const days = daysOf(trip).map((section, i) => dayMovement(trip, section, i + 1, loadedActivity, routes.get(section.id)));
  const totals = new Map<MoveGroup, number>();
  for (const day of days) for (const { group, meters } of day.byGroup) totals.set(group, (totals.get(group) ?? 0) + meters);
  return {
    days,
    totals: MOVE_GROUPS.flatMap((group) => (totals.get(group) ? [{ group, meters: totals.get(group)! }] : [])),
    meters: days.reduce((sum, d) => sum + d.meters, 0),
    flightMeters: days.reduce((sum, d) => sum + d.flightMeters, 0),
    byLine: sumLines(days.flatMap((d) => d.byLine)),
    recordedDays: days.filter((d) => d.source === 'recorded').length,
  };
}

// --------------------------------------------------------------- rhythm

export type TimeSource = 'sleep' | 'recorded' | 'plan';

export interface DayRhythm {
  date: string;
  dayNumber: number;
  /** Minutes after the day's midnight; an end after midnight runs past 1440. */
  start: number | null;
  startSource: TimeSource | null;
  end: number | null;
  endSource: TimeSource | null;
  /** The night after this day, in minutes slept. */
  sleepMinutes: number | null;
}

/** Minutes of a local date-time after midnight of `date` (negative before, past 1440 the next day). */
const minutesFrom = (date: string, at: string) => minutesBetween(`${date}T00:00`, at);

/**
 * When each day began and ended: getting up and going to sleep (from sleep data), else the first and
 * last recorded movement or stay, else the first and last planned time.
 */
export function tripRhythm(trip: TripDetail, activity: TripActivity = NO_ACTIVITY): DayRhythm[] {
  const metrics = new Map(trip.dayMetrics.map((m) => [m.date, m]));
  return daysOf(trip).map((section, i) => {
    const date = section.date;
    const night = metrics.get(date);
    const before = metrics.get(addDays(date, -1));
    // The day is its recorded movements, from the first leaving (a stay at the lodging runs over the night).
    const moves = activity.tracks.filter((t) => t.date === date && t.source === 'timeline' && t.startAt && t.endAt);
    const stays = activity.visits.filter((v) => v.date === date && !v.atLodging);
    const planned = section.items
      .flatMap((item) => [item.startTime, stayEnd(item)])
      .filter((t): t is string => !!t)
      .map(minutesOf);

    let start: number | null = null;
    let startSource: TimeSource | null = null;
    if (before?.sleepEnd && before.sleepEnd.slice(0, 10) === date)
      [start, startSource] = [minutesFrom(date, before.sleepEnd), 'sleep'];
    else if (moves.length) [start, startSource] = [Math.min(...moves.map((t) => minutesFrom(date, t.startAt!))), 'recorded'];
    else if (planned.length) [start, startSource] = [Math.min(...planned), 'plan'];

    let end: number | null = null;
    let endSource: TimeSource | null = null;
    if (night?.sleepStart) [end, endSource] = [minutesFrom(date, night.sleepStart), 'sleep'];
    else if (moves.length) [end, endSource] = [Math.max(...moves.map((t) => minutesFrom(date, t.endAt!))), 'recorded'];
    else if (stays.length) [end, endSource] = [Math.max(...stays.map((v) => minutesFrom(date, v.endAt))), 'recorded'];
    else if (planned.length) [end, endSource] = [Math.max(...planned), 'plan'];

    const sleepMinutes = night?.sleepStart && night.sleepEnd ? minutesBetween(night.sleepStart, night.sleepEnd) : null;
    return { date, dayNumber: i + 1, start, startSource, end, endSource, sleepMinutes };
  });
}

// --------------------------------------------------------------- places

export interface PlaceStay {
  name: string;
  minutes: number;
  date: string;
}

export interface PlaceInsights {
  /** Places been to: Timeline stays where there are any, else the places planned on days up to `today`. */
  visited: number;
  visitedSource: 'recorded' | 'planned';
  longest: PlaceStay | null;
  longestSource: 'recorded' | 'planned' | null;
  /** Minutes per activity, largest first (stays where recorded, planned times otherwise). */
  timeByActivity: { group: ActivityGroup; minutes: number }[];
  /** Food places by kind of food, most first; each place once. */
  cuisines: { name: string; count: number }[];
}

const placeKey = (place: PlaceSnapshot, fallback: string) => place.placeId ?? fallback;

/** A stay that holds a night (longer than 6 hours, over 3 in the morning): sleep, not an activity. */
function isNight(visit: Visit): boolean {
  if (minutesBetween(visit.startAt, visit.endAt) < 6 * 60) return false;
  const threeAm = `${visit.startAt.slice(11) < '03:00' ? visit.startAt.slice(0, 10) : addDays(visit.startAt.slice(0, 10), 1)}T03:00`;
  return visit.startAt <= threeAm && visit.endAt >= threeAm;
}

export function tripPlaces(trip: TripDetail, loadedActivity: TripActivity | undefined, today: string): PlaceInsights {
  const activity = loadedActivity ?? NO_ACTIVITY;
  const days = daysOf(trip);
  const tripDays = new Set(days.map((d) => d.date));
  // Stays of the trip's days, without the nights at the lodging (or anywhere else).
  const stays = activity.visits.filter((v) => tripDays.has(v.date) && !v.atLodging && !isNight(v));
  const items = new Map(days.flatMap((s) => s.items.filter(hasPlace).map((item) => [item.id, { item, date: s.date }] as const)));
  const time = new Map<ActivityGroup, number>();
  const addTime = (group: ActivityGroup, minutes: number) => minutes > 0 && time.set(group, (time.get(group) ?? 0) + minutes);

  let visited: number;
  let visitedSource: PlaceInsights['visitedSource'];
  let longest: PlaceStay | null = null;
  let longestSource: PlaceInsights['longestSource'] = null;
  if (stays.length > 0) {
    visitedSource = 'recorded';
    const seen = new Set<string>();
    for (const visit of stays) {
      const linked = visit.itemId ? items.get(visit.itemId)?.item : undefined;
      // Rounded to about 50 m: the same café seen twice is one place.
      seen.add(linked?.place.placeId ?? visit.placeId ?? `${visit.lat.toFixed(3)},${visit.lng.toFixed(3)}`);
      const minutes = minutesBetween(visit.startAt, visit.endAt);
      const group = linked ? activityGroup(linked.place.category) : 'other';
      // The nights at the lodging are not what the trip's time went to.
      if (group !== 'lodging') addTime(group, minutes);
      if (group !== 'lodging' && minutes > (longest?.minutes ?? 0)) {
        longest = { name: linked?.place.name ?? visit.name, minutes, date: visit.date };
      }
    }
    visited = seen.size;
    longestSource = longest ? 'recorded' : null;
  } else {
    visitedSource = 'planned';
    const seen = new Set<string>();
    for (const { item, date } of items.values()) {
      // Only passed through: no place visited, no time spent there.
      if (!countsAsPlace(item)) continue;
      if (date <= today) seen.add(placeKey(item.place, item.id));
      const hours = plannedHours(item);
      const group = activityGroup(item.place.category);
      if (hours !== null) addTime(group, Math.round(hours * 60));
      if (hours !== null && group !== 'lodging' && hours * 60 > (longest?.minutes ?? 0)) {
        longest = { name: item.place.name, minutes: Math.round(hours * 60), date };
      }
    }
    visited = seen.size;
    longestSource = longest ? 'planned' : null;
  }

  const kinds = new Map<string, Set<string>>();
  for (const { item } of items.values()) {
    if (!item.place.category || activityGroup(item.place.category) !== 'food') continue;
    const name = cuisine(item.place.category);
    const set = kinds.get(name) ?? new Set<string>();
    set.add(placeKey(item.place, item.id));
    kinds.set(name, set);
  }
  return {
    visited,
    visitedSource,
    longest,
    longestSource,
    timeByActivity: [...time].map(([group, minutes]) => ({ group, minutes })).sort((a, b) => b.minutes - a.minutes),
    cuisines: [...kinds]
      .map(([name, set]) => ({ name, count: set.size }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de')),
  };
}

// ---------------------------------------------------------- experiences

export interface Experiences {
  rated: number;
  average: number | null;
  /** Average stars per activity, best first. */
  byActivity: { group: ActivityGroup; average: number; count: number }[];
  /** The best rated places, at most five. */
  best: { item: Item & { place: PlaceSnapshot }; rating: number }[];
}

/** How the places were, from the user's own stars (each place once, its best rating). */
export function tripExperiences(trip: TripDetail): Experiences {
  const byPlace = new Map<string, Item & { place: PlaceSnapshot }>();
  for (const section of trip.sections) {
    for (const item of section.items.filter(hasPlace)) {
      // A transit station's stars (kept from before it became one) are not shown, so not counted either.
      if (item.rating === null || isTransit(item)) continue;
      const key = placeKey(item.place, item.id);
      const known = byPlace.get(key);
      if (!known || item.rating > known.rating!) byPlace.set(key, item);
    }
  }
  const rated = [...byPlace.values()];
  const groups = new Map<ActivityGroup, number[]>();
  for (const item of rated) {
    const group = activityGroup(item.place.category);
    groups.set(group, [...(groups.get(group) ?? []), item.rating!]);
  }
  const mean = (values: number[]) => Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
  return {
    rated: rated.length,
    average: rated.length ? mean(rated.map((i) => i.rating!)) : null,
    byActivity: [...groups]
      .map(([group, ratings]) => ({ group, average: mean(ratings), count: ratings.length }))
      .sort((a, b) => b.average - a.average || b.count - a.count),
    best: rated
      .sort((a, b) => b.rating! - a.rating! || a.place.name.localeCompare(b.place.name, 'de'))
      .slice(0, 5)
      .map((item) => ({ item, rating: item.rating! })),
  };
}
