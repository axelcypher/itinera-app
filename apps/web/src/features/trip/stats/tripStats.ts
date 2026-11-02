import {
  addDays,
  eachDate,
  hasPlace,
  placeHeat,
  type HeatCell,
  type Item,
  type PlaceSnapshot,
  type LegRoute,
  type Section,
  type SectionRoute,
  type TravelMode,
  type TripDetail,
  type TripStage,
  type TripStats,
} from '@itinera/shared';
import { formatDateRange, formatDateShort, formatDistance, formatDuration, formatMoney } from '../../../lib/format';
import { budgetLines, sum, type BudgetLine } from '../budget';
import { dayLegs } from '../dayLegs';
import { TRAVEL_MODE_INFO } from '../travel';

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
  routes: Map<string, SectionRoute | undefined>;
  /** The stage the map shows alone: the cards count its days only (expenses by their date). */
  stage?: TripStage | null;
}

/** The days the cards count, from the first to the last date. */
interface Span {
  days: Section[];
  startDate: string;
  endDate: string;
  stage: TripStage | null;
}

const within = (span: Span, date: string) => date >= span.startDate && date <= span.endDate;

const count = (n: number) => n.toLocaleString('de-DE');
const placesOf = (section: Section) => section.items.filter(hasPlace);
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

/**
 * The place with the most photos assigned (hidden ones too: they were taken there all the same); in a
 * stage, among its days' places.
 */
function topPlace(trip: TripDetail, span: Span): StatCard | null {
  const sections = span.stage ? span.days : trip.sections;
  const items = new Map(sections.flatMap((s) => placesOf(s).map((i) => [i.id, i] as const)));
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

/**
 * Photos taken during the trip: an album often holds the flight out and a few days around it. In a
 * stage, the photos taken on its days.
 */
function photoCards(stats: TripStats | undefined, trip: TripDetail, span: Span): StatCard[] {
  const photos = stats?.photos;
  if (!photos || photos.total === 0) return [];
  const { days } = span;
  const during = photos.byDate.filter((d) => within(span, d.date));
  const taken = during.reduce((total, day) => total + day.count, 0);
  const average = days.length > 0 && taken > 0 ? `Ø ${count(Math.round(taken / days.length))} pro Reisetag` : undefined;
  const cards: StatCard[] = [
    span.stage
      ? { id: 'photos', value: count(taken), label: 'Fotos in dieser Etappe', detail: average }
      : { id: 'photos', value: count(photos.total), label: 'Fotos im Album', detail: average },
  ];
  const busiest = during.reduce<(typeof during)[number] | null>(
    (best, day) => (!best || day.count > best.count ? day : best),
    null,
  );
  if (busiest) {
    // Numbered as in the plan, also within a stage.
    const index = trip.sections.filter((s) => s.type === 'day').findIndex((d) => d.date === busiest.date);
    const date = formatDateShort(busiest.date);
    cards.push({
      id: 'busiest-day',
      value: count(busiest.count),
      label: 'Fotos am fotoreichsten Tag',
      detail: index >= 0 ? `Tag ${index + 1} · ${date}` : date,
    });
  }
  const top = topPlace(trip, span);
  if (top) cards.push(top);
  return cards;
}

const unrouted = (n: number) => `${count(n)} ${n === 1 ? 'Strecke' : 'Strecken'} ohne Route nicht mitgezählt`;
/** A card whose legs all lack a route: it says so instead of disappearing. */
const NONE = '–';

/**
 * Distance and time between the places of each day and to and from its lodgings, from the legs the
 * planner already loaded. Legs to or from places hidden on the map (a stopover on another continent)
 * are left out, as the map leaves them out. Nothing is shown until every day's legs are there: a
 * partial sum would look like a total.
 *
 * Straight-line estimates are not added up (walking to the next island would count for days); the
 * cards say how many were left out. A duration entered by hand counts as given, though its distance
 * stays an estimate. Another mode's route standing in (the car for transit) counts, marked "ca.".
 */
function travelCards(trip: TripDetail, days: Section[], routes: StatInput['routes']): StatCard[] {
  const legs: LegRoute[] = [];
  for (const day of days) {
    const route = routes.get(day.id);
    const shown = dayLegs(trip, day, day.items, route);
    if (placesOf(day).length < 2 && !shown.start && !shown.end) continue;
    if (!route) return [];
    const hidden = new Set(day.items.filter((i) => i.hiddenOnMap).map((i) => i.id));
    for (const leg of shown.byItem.values()) {
      if (!hidden.has(leg.fromItemId) && !hidden.has(leg.toItemId)) legs.push(leg);
    }
    for (const leg of [shown.start, shown.end]) {
      if (leg?.segment && !hidden.has(leg.ends.from.id) && !hidden.has(leg.ends.to.id)) legs.push(leg.segment);
    }
  }
  const cards: StatCard[] = [];
  const routed = legs.filter((leg) => !leg.estimated);
  if (legs.length > 0) {
    const meters = routed.reduce((total, leg) => total + leg.distanceMeters, 0);
    const approximate = routed.some((leg) => leg.fallbackMode !== null);
    const left = legs.length - routed.length;
    cards.push({
      id: 'distance',
      value: routed.length > 0 ? `${approximate ? 'ca. ' : ''}${formatDistance(meters)}` : NONE,
      label: 'Entfernung zwischen den Orten',
      detail: left > 0 ? unrouted(left) : undefined,
    });
  }
  const timed = legs.filter((leg) => !leg.estimated || leg.manual);
  if (legs.length > 0) {
    const approximate = (leg: LegRoute) => !leg.manual && leg.fallbackMode !== null;
    const byMode = new Map<TravelMode, { seconds: number; approximate: boolean }>();
    for (const leg of timed) {
      const entry = byMode.get(leg.mode) ?? { seconds: 0, approximate: false };
      byMode.set(leg.mode, { seconds: entry.seconds + leg.durationSeconds, approximate: entry.approximate || approximate(leg) });
    }
    const seconds = timed.reduce((total, leg) => total + leg.durationSeconds, 0);
    const left = legs.length - timed.length;
    cards.push({
      id: 'travel-time',
      value: timed.length > 0 ? `${timed.some(approximate) ? 'ca. ' : ''}${formatDuration(seconds)}` : NONE,
      label: 'unterwegs',
      detail: left > 0 ? unrouted(left) : undefined,
      breakdown: [...byMode.entries()]
        .sort(([, a], [, b]) => b.seconds - a.seconds)
        .map(([mode, entry]) => ({
          label: TRAVEL_MODE_INFO[mode].label,
          value: `${entry.approximate ? 'ca. ' : ''}${formatDuration(entry.seconds)}`,
        })),
    });
  }
  return cards;
}

/**
 * The days a budget line is spent on: a lodging's cost spreads evenly over its nights (check-in to the
 * day before check-out), anything else falls on its date. None for an undated line.
 */
function lineDates(trip: TripDetail, line: BudgetLine): string[] {
  if (line.source === 'reservation') {
    const reservation = trip.reservations.find((r) => r.id === line.id);
    const checkIn = reservation?.startAt?.slice(0, 10);
    const checkOut = reservation?.endAt?.slice(0, 10);
    if (reservation?.type === 'lodging' && checkIn && checkOut && checkOut > checkIn) {
      return eachDate(checkIn, addDays(checkOut, -1));
    }
  }
  return line.date ? [line.date] : [];
}

/**
 * What was spent, against the budget. In a stage, the share of its days: expenses and bookings by
 * their date, a lodging per night. The budget is the whole trip's, so it is left out, and the card says
 * how it counted and what it could not count.
 */
function budgetCard(trip: TripDetail, span: Span): StatCard | null {
  const lines = budgetLines(trip);
  const spent = sum(lines);
  if (trip.budget === null && spent === 0) return null;
  if (span.stage) {
    let undated = 0;
    let outside = 0;
    const shares: { amount: number }[] = [];
    for (const line of lines) {
      const dates = lineDates(trip, line);
      if (dates.length === 0) {
        undated++;
        continue;
      }
      // Also a lodging with only some nights outside: those nights count in no stage.
      if (dates.some((date) => date < trip.startDate || date > trip.endDate)) outside++;
      // In cents, each night's share rounded down and the remainder on the last night, so the
      // stages' shares add up to the cost.
      const cents = Math.round(line.amount * 100);
      const each = Math.floor(cents / dates.length);
      const share = dates.reduce(
        (total, date, i) =>
          within(span, date) ? total + (i === dates.length - 1 ? cents - each * (dates.length - 1) : each) : total,
        0,
      );
      if (share > 0) shares.push({ amount: share / 100 });
    }
    const left = [undated > 0 && `${count(undated)} ohne Datum`, outside > 0 && `${count(outside)} außerhalb der Reise datiert`]
      .filter(Boolean)
      .join(', ');
    return {
      id: 'budget',
      value: formatMoney(sum(shares), trip.currency),
      label: 'Ausgaben in dieser Etappe',
      detail: `nach Datum, Unterkünfte je Nacht${left ? ` · nicht mitgezählt: ${left}` : ''}`,
    };
  }
  const card: StatCard = { id: 'budget', value: formatMoney(spent, trip.currency), label: 'Ausgaben' };
  if (trip.budget === null || trip.budget <= 0) return card;
  const detail =
    spent > trip.budget
      ? `${formatMoney(spent - trip.budget, trip.currency)} über dem Budget`
      : `${Math.round((spent / trip.budget) * 100)} % von ${formatMoney(trip.budget, trip.currency)} Budget`;
  return { ...card, detail };
}

/** The cards the data supports, in a fixed order; a card the data cannot back is left out. */
export function statCards({ trip, stats, routes, stage = null }: StatInput): StatCard[] {
  const span: Span = stage
    ? { days: stage.days, startDate: stage.startDate, endDate: stage.endDate, stage }
    : { days: trip.sections.filter((s) => s.type === 'day'), startDate: trip.startDate, endDate: trip.endDate, stage };
  const { days } = span;
  const range = formatDateRange(span.startDate, span.endDate);
  const cards: (StatCard | null)[] = [
    days.length > 0
      ? {
          id: 'days',
          value: count(days.length),
          label: days.length === 1 ? 'Reisetag' : 'Reisetage',
          detail: stage ? `Etappe ${stage.title} · ${range}` : range,
        }
      : null,
    plannedPlaces(days, trip),
    ...photoCards(stats, trip, span),
    ...travelCards(trip, days, routes),
    budgetCard(trip, span),
  ];
  return cards.filter((card): card is StatCard => card !== null);
}

export type HeatSource = 'photos' | 'places';

/** The heat to show: where the album's photos were taken, or (without located photos) the days' places. */
export function tripHeat(sections: Section[], stats: TripStats | undefined): { source: HeatSource; cells: HeatCell[] } {
  const heat = stats?.photos?.heat;
  return heat && heat.length > 0 ? { source: 'photos', cells: heat } : { source: 'places', cells: placeHeat(sections) };
}

export interface CaptionInput {
  source: HeatSource;
  /** The points drawn: all days, or the day the map shows. */
  points: { weight: number }[];
  dayFiltered: boolean;
  /** The title of the stage the map shows alone. */
  stage?: string;
  photosError: string | null;
  /** The heatmap code could not be loaded. */
  failed: boolean;
}

/** The line above the cards that says what the heatmap shows (or why it does not). */
export function heatCaption({ source, points, dayFiltered, stage, photosError, failed }: CaptionInput): string {
  if (failed) return 'Die Heatmap konnte nicht geladen werden';
  const day = dayFiltered ? ' an diesem Tag' : stage ? ` in der Etappe „${stage}“` : '';
  let text: string;
  if (source === 'photos') {
    // A photo weighs 1, so the weights add up to the photos drawn.
    const photos = Math.round(points.reduce((total, p) => total + p.weight, 0));
    text = photos > 0 ? `Heatmap aus ${count(photos)} Fotos mit Standort${day}` : `Keine Fotos mit Standort${day}`;
  } else if (points.length > 0) {
    text = `Heatmap aus geplanten Orten${day}`;
  } else {
    text = day ? `Keine geplanten Orte${day}` : 'Noch keine Orte für die Heatmap';
  }
  return photosError ? `${text} – ${photosError}` : text;
}
