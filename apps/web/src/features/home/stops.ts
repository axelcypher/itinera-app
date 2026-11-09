import { formatDistanceStrict } from 'date-fns';
import { de } from 'date-fns/locale';
import { tripLength, type TripSummary } from '@itinera/shared';
import { parseIsoDate } from '../../lib/format';

/** Past trips shown before the older ones fold away: the last one. */
export const PAST_SHOWN = 1;
/** Coming trips shown before the later ones fold away. */
export const COMING_SHOWN = 3;

export type TripWhen = 'past' | 'current' | 'coming';
export type FoldSide = 'past' | 'coming';

/** One stop on the start page's timeline, in the order of time. */
export type TimelineStop =
  | { kind: 'trip'; trip: TripSummary; when: TripWhen }
  /** Today, between the last trip and the next; there is none while a trip is on (that trip is today). */
  | { kind: 'today'; date: string }
  /** The trips folded away at one end (or, when `open`, the place to fold them again). */
  | { kind: 'fold'; side: FoldSide; count: number; open: boolean };

export function tripWhen(trip: Pick<TripSummary, 'startDate' | 'endDate'>, today: string): TripWhen {
  if (trip.endDate < today) return 'past';
  return trip.startDate > today ? 'coming' : 'current';
}

/**
 * The stops of the timeline: the trips in the order of time with today among them. Of the past trips only
 * the last shows, of the coming ones the next three; the others wait behind a fold at their end unless it
 * is `open`. Trips on right now always show.
 */
export function timelineStops(trips: TripSummary[], today: string, open: Record<FoldSide, boolean>): TimelineStop[] {
  const sorted = [...trips].sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate) || a.title.localeCompare(b.title, 'de'),
  );
  const of = (when: TripWhen) => sorted.filter((trip) => tripWhen(trip, today) === when);
  const past = of('past');
  const current = of('current');
  const coming = of('coming');
  const trip =
    (when: TripWhen) =>
    (t: TripSummary): TimelineStop => ({ kind: 'trip', trip: t, when });

  const folded = (side: FoldSide, count: number): TimelineStop[] =>
    count > 0 ? [{ kind: 'fold', side, count, open: open[side] }] : [];
  const pastHidden = Math.max(0, past.length - PAST_SHOWN);
  const comingHidden = Math.max(0, coming.length - COMING_SHOWN);
  return [
    ...folded('past', pastHidden),
    ...(open.past ? past : past.slice(pastHidden)).map(trip('past')),
    ...(current.length > 0 ? current.map(trip('current')) : [{ kind: 'today', date: today } as const]),
    ...(open.coming ? coming : coming.slice(0, COMING_SHOWN)).map(trip('coming')),
    ...folded('coming', comingHidden),
  ];
}

/** Where today is on the timeline: the today stop, or the first trip on right now. */
export const todayIndex = (stops: TimelineStop[]): number =>
  stops.findIndex((stop) => stop.kind === 'today' || (stop.kind === 'trip' && stop.when === 'current'));

/** "heute", "morgen", "in 23 Tagen", "vor 3 Monaten": from today to a date. */
export function relativeDay(date: string, today: string): string {
  const days = tripLength(today, date) - 1;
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
