import { formatDistanceStrict } from 'date-fns';
import { de } from 'date-fns/locale';
import { daysBetween, tripLength, type TripSummary } from '@itinera/shared';
import { parseIsoDate } from '../../lib/format';

/** Past trips shown before the older ones fold away: the last one. */
export const PAST_SHOWN = 1;
/** Coming trips shown before the later ones fold away. */
export const COMING_SHOWN = 3;

export type TripWhen = 'past' | 'current' | 'coming';
export type FoldSide = 'past' | 'coming';

/** One stop on the start page's timeline, in the order of time; `key` tells it apart from the others. */
export type TimelineStop = { key: string } & (
  | { kind: 'trip'; trip: TripSummary; when: TripWhen }
  /** Today, between the last trip and the next; there is none while a trip is on (that trip is today). */
  | { kind: 'today'; date: string }
  /** The trips folded away at one end (or, when `open`, the place to fold them again). */
  | { kind: 'fold'; side: FoldSide; count: number; open: boolean }
);

export function tripWhen(trip: Pick<TripSummary, 'startDate' | 'endDate'>, today: string): TripWhen {
  if (trip.endDate < today) return 'past';
  return trip.startDate > today ? 'coming' : 'current';
}

/** The order of time: by start, then by end (then by title, so trips on the same dates keep their places). */
const byStart = (a: TripSummary, b: TripSummary) =>
  a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate) || a.title.localeCompare(b.title, 'de');
/** Past trips by their end: the last one is the one over most recently, even if it began before another. */
const byEnd = (a: TripSummary, b: TripSummary) => a.endDate.localeCompare(b.endDate) || byStart(a, b);

/**
 * The stops of the timeline: the trips in the order of time with today among them. Of the past trips only
 * the last shows, of the coming ones the next three; the others wait behind a fold at their end unless it
 * is `open`. Trips on right now always show.
 */
export function timelineStops(trips: TripSummary[], today: string, open: Record<FoldSide, boolean>): TimelineStop[] {
  const tripsThat = (when: TripWhen) => trips.filter((trip) => tripWhen(trip, today) === when);
  const past = tripsThat('past').sort(byEnd);
  const current = tripsThat('current').sort(byStart);
  const coming = tripsThat('coming').sort(byStart);
  const stopsOf = (shown: TripSummary[], when: TripWhen) =>
    shown.map((trip): TimelineStop => ({ kind: 'trip', key: trip.id, trip, when }));
  const fold = (side: FoldSide, count: number): TimelineStop[] =>
    count > 0 ? [{ kind: 'fold', key: `fold-${side}`, side, count, open: open[side] }] : [];

  const pastHidden = Math.max(0, past.length - PAST_SHOWN);
  const comingHidden = Math.max(0, coming.length - COMING_SHOWN);
  return [
    ...fold('past', pastHidden),
    ...stopsOf(open.past ? past : past.slice(pastHidden), 'past'),
    ...(current.length > 0 ? stopsOf(current, 'current') : [{ kind: 'today', key: 'today', date: today } as const]),
    ...stopsOf(open.coming ? coming : coming.slice(0, COMING_SHOWN), 'coming'),
    ...fold('coming', comingHidden),
  ];
}

/** Where today is on the timeline: the today stop, or the first trip on right now. */
export const todayIndex = (stops: TimelineStop[]): number =>
  stops.findIndex((stop) => stop.kind === 'today' || (stop.kind === 'trip' && stop.when === 'current'));

/** Where a stop begins and ends in time; a fold stands for no time at all. */
function span(stop: TimelineStop): { start: string; end: string } | null {
  switch (stop.kind) {
    case 'trip':
      return { start: stop.trip.startDate, end: stop.trip.endDate };
    case 'today':
      return { start: stop.date, end: stop.date };
    case 'fold':
      return null;
  }
}

/**
 * The days between each stop and the one before it (0 for the first): from the end of one trip to the
 * start of the next, to today and from today; none where they overlap, or next to a fold.
 */
export function gapDays(stops: TimelineStop[]): number[] {
  return stops.map((stop, i) => {
    const before = i > 0 ? span(stops[i - 1]!) : null;
    const after = span(stop);
    if (!before || !after) return 0;
    return Math.max(0, daysBetween(before.end, after.start));
  });
}

const WEEK_DAYS = 7;
const YEAR_DAYS = 365;

/**
 * How far apart two stops lie for the days between them, from 0 (as near as they come) to 1 (as far):
 * on a log scale, so a week, a month and a quarter still look different while a year is the end of it.
 */
export function gapWeight(days: number): number {
  if (days <= 0) return 0;
  return Math.min(1, Math.log1p(days / WEEK_DAYS) / Math.log1p(YEAR_DAYS / WEEK_DAYS));
}

/** "heute", "morgen", "in 23 Tagen", "vor 3 Monaten": from today to a date. */
export function relativeDay(date: string, today: string): string {
  const days = daysBetween(today, date);
  if (days === 0) return 'heute';
  if (days === 1) return 'morgen';
  if (days === -1) return 'gestern';
  return formatDistanceStrict(parseIsoDate(date), parseIsoDate(today), { locale: de, addSuffix: true, roundingMethod: 'floor' });
}

/** How far a trip is from today: when it starts, how long it is over, or which of its days today is. */
export function tripDistance(trip: Pick<TripSummary, 'startDate' | 'endDate'>, today: string): string {
  const when = tripWhen(trip, today);
  if (when === 'coming') return relativeDay(trip.startDate, today);
  if (when === 'past') return relativeDay(trip.endDate, today);
  return `läuft · Tag ${tripLength(trip.startDate, today)} von ${tripLength(trip.startDate, trip.endDate)}`;
}
