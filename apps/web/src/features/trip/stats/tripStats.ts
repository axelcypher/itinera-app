import type { Item, PlaceSnapshot, RouteSegment, Section, TravelMode, TripDetail, TripStats } from '@itinera/shared';
import { formatDateRange, formatDateShort, formatDistance, formatDuration, formatMoney } from '../../../lib/format';
import { budgetLines, sum } from '../budget';
import { legsByItem, TRAVEL_MODE_INFO } from '../travel';

/** One card of the map's statistics: a big value, a short label and an optional line or breakdown below. */
export interface StatCard {
  id: 'days' | 'places' | 'photos' | 'busiest-day' | 'top-place' | 'distance' | 'travel-time' | 'budget';
  value: string;
  label: string;
  detail?: string;
  breakdown?: { label: string; value: string }[];
}

export interface StatInput {
  trip: TripDetail;
  /** The server's photo numbers; undefined while loading or when they failed. */
  stats: TripStats | undefined;
  /** Each day's legs by section id, as the map has them; undefined (or missing) while still loading. */
  routes: Map<string, RouteSegment[] | undefined>;
}

const count = (n: number) => n.toLocaleString('de-DE');
const placesOf = (section: Section) => section.items.filter((i): i is Item & { place: PlaceSnapshot } => i.place !== null);
/** The same place planned twice (a hotel on several days) is one place. */
const placeKey = (item: Item & { place: PlaceSnapshot }) => item.place.placeId ?? item.id;

function plannedPlaces(days: Section[], trip: TripDetail): StatCard | null {
  const planned = new Set(days.flatMap((d) => placesOf(d).map(placeKey)));
  if (planned.size === 0) return null;
  const card: StatCard = {
    id: 'places',
    value: count(planned.size),
    label: planned.size === 1 ? 'geplanter Ort' : 'geplante Orte',
  };
  if (trip.photos.length === 0) return card;
  const items = new Map(days.flatMap((d) => placesOf(d).map((i) => [i.id, i] as const)));
  const visited = new Set(trip.photos.flatMap((p) => (items.has(p.itemId) ? [placeKey(items.get(p.itemId)!)] : [])));
  return { ...card, detail: `${count(visited.size)} mit Fotos · ${count(planned.size - visited.size)} ohne` };
}

/** The place with the most photos assigned (hidden ones too: they were taken there all the same). */
function topPlace(trip: TripDetail): StatCard | null {
  const items = new Map(trip.sections.flatMap((s) => placesOf(s).map((i) => [i.id, i] as const)));
  const byPlace = new Map<string, { name: string; photos: number }>();
  for (const photo of trip.photos) {
    const item = items.get(photo.itemId);
    if (!item) continue;
    const entry = byPlace.get(placeKey(item)) ?? { name: item.place.name, photos: 0 };
    entry.photos++;
    byPlace.set(placeKey(item), entry);
  }
  // Ties go to the place that got its first photo earliest (photos are oldest first).
  const top = [...byPlace.values()].reduce<{ name: string; photos: number } | null>(
    (best, entry) => (!best || entry.photos > best.photos ? entry : best),
    null,
  );
  return top ? { id: 'top-place', value: count(top.photos), label: 'Fotos am meistfotografierten Ort', detail: top.name } : null;
}

function photoCards(stats: TripStats | undefined, trip: TripDetail, days: Section[]): StatCard[] {
  const photos = stats?.photos;
  if (!photos || photos.total === 0) return [];
  const cards: StatCard[] = [
    {
      id: 'photos',
      value: count(photos.total),
      label: 'Fotos im Album',
      detail: days.length > 0 ? `Ø ${count(Math.round(photos.total / days.length))} pro Reisetag` : undefined,
    },
  ];
  const busiest = photos.byDate.reduce<(typeof photos.byDate)[number] | null>(
    (best, day) => (!best || day.count > best.count ? day : best),
    null,
  );
  if (busiest) {
    const index = days.findIndex((d) => d.date === busiest.date);
    const date = formatDateShort(busiest.date);
    cards.push({
      id: 'busiest-day',
      value: count(busiest.count),
      label: 'Fotos am fotoreichsten Tag',
      detail: index >= 0 ? `Tag ${index + 1} · ${date}` : date,
    });
  }
  const top = topPlace(trip);
  if (top) cards.push(top);
  return cards;
}

/**
 * Distance and time between the places of each day, from the legs the planner already loaded. Legs to
 * or from places hidden on the map (a stopover on another continent) are left out, as the map leaves
 * them out. Nothing is shown until every day's legs are there: a partial sum would look like a total.
 */
function travelCards(days: Section[], routes: StatInput['routes']): StatCard[] {
  const legs: RouteSegment[] = [];
  for (const day of days) {
    if (placesOf(day).length < 2) continue;
    const segments = routes.get(day.id);
    if (!segments) return [];
    const hidden = new Set(day.items.filter((i) => i.hiddenOnMap).map((i) => i.id));
    for (const leg of legsByItem(day.items, segments).values()) {
      if (!hidden.has(leg.fromItemId) && !hidden.has(leg.toItemId)) legs.push(leg);
    }
  }
  if (legs.length === 0) return [];

  // A leg is only approximate when it is a straight-line estimate or another mode's route stands in.
  const approximate = (leg: RouteSegment) => leg.estimated || leg.fallbackMode !== null;
  const meters = legs.reduce((total, leg) => total + leg.distanceMeters, 0);
  const estimatedMeters = legs.filter((l) => l.estimated).reduce((total, leg) => total + leg.distanceMeters, 0);
  const byMode = new Map<TravelMode, { seconds: number; approximate: boolean }>();
  for (const leg of legs) {
    const entry = byMode.get(leg.mode) ?? { seconds: 0, approximate: false };
    byMode.set(leg.mode, { seconds: entry.seconds + leg.durationSeconds, approximate: entry.approximate || approximate(leg) });
  }
  const seconds = legs.reduce((total, leg) => total + leg.durationSeconds, 0);
  return [
    {
      id: 'distance',
      value: formatDistance(meters),
      label: 'Strecke zwischen den Orten',
      detail: estimatedMeters > 0 ? `davon ${formatDistance(estimatedMeters)} geschätzt (Luftlinie)` : undefined,
    },
    {
      id: 'travel-time',
      value: formatDuration(seconds),
      label: 'unterwegs',
      breakdown: [...byMode.entries()]
        .sort(([, a], [, b]) => b.seconds - a.seconds)
        .map(([mode, entry]) => ({
          label: TRAVEL_MODE_INFO[mode].label,
          value: `${entry.approximate ? 'ca. ' : ''}${formatDuration(entry.seconds)}`,
        })),
    },
  ];
}

function budgetCard(trip: TripDetail): StatCard | null {
  const spent = sum(budgetLines(trip));
  if (trip.budget === null && spent === 0) return null;
  const card: StatCard = { id: 'budget', value: formatMoney(spent, trip.currency), label: 'Ausgaben' };
  if (trip.budget === null || trip.budget <= 0) return card;
  const detail =
    spent > trip.budget
      ? `${formatMoney(spent - trip.budget, trip.currency)} über dem Budget`
      : `${Math.round((spent / trip.budget) * 100)} % von ${formatMoney(trip.budget, trip.currency)} Budget`;
  return { ...card, detail };
}

/** The cards the data supports, in a fixed order; a card the data cannot back is left out. */
export function statCards({ trip, stats, routes }: StatInput): StatCard[] {
  const days = trip.sections.filter((s) => s.type === 'day');
  const cards: (StatCard | null)[] = [
    days.length > 0
      ? {
          id: 'days',
          value: count(days.length),
          label: days.length === 1 ? 'Reisetag' : 'Reisetage',
          detail: formatDateRange(trip.startDate, trip.endDate),
        }
      : null,
    plannedPlaces(days, trip),
    ...photoCards(stats, trip, days),
    ...travelCards(days, routes),
    budgetCard(trip),
  ];
  return cards.filter((card): card is StatCard => card !== null);
}

/** The line under the heatmap that says what it shows. */
export function heatCaption(stats: TripStats): string {
  const source =
    stats.heatSource === 'photos' && stats.photos
      ? `Heatmap aus ${count(stats.photos.located)} Fotos mit Standort`
      : stats.heat.length > 0
        ? 'Heatmap aus geplanten Orten'
        : 'Noch keine Orte für die Heatmap';
  return stats.photosError ? `${source} – ${stats.photosError}` : source;
}
