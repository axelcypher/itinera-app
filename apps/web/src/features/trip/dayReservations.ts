import { dayLodgings, type Item, type LegStopRef, type Reservation, type TripDetail } from '@itinera/shared';
import { RESERVATION_INFO } from './reservationTypes';

/** A reservation as it shows up in one day of the itinerary. */
export interface DayReservation {
  key: string;
  reservation: Reservation;
  /** 'start' and 'end' happen on this day; 'stay' is a night in a booked lodging. */
  moment: 'start' | 'end' | 'stay';
  time: string | null;
  label: string;
  detail: string;
}

const datePart = (value: string | null) => value?.slice(0, 10) ?? null;
const timePart = (value: string | null) => value?.slice(11, 16) ?? null;

function detailOf(reservation: Reservation): string {
  const route = [reservation.details.from, reservation.details.to].filter(Boolean).join(' → ');
  return (
    [reservation.title, reservation.details.flightNumber, route].filter(Boolean).join(' · ') ||
    RESERVATION_INFO[reservation.type].label
  );
}

/**
 * The reservations touching a day: departures, arrivals, check-ins and check-outs on that date, and
 * the lodging booked for the night (Wanderlog's "where you're staying") when it was checked into
 * earlier. The night's lodging is the one the day's legs end at (dayLodgings), so the two agree where
 * stays overlap. Sorted with the night's lodging first, then by time.
 */
export function dayReservations(trip: TripDetail, date: string): DayReservation[] {
  const result: DayReservation[] = [];
  const night = dayLodgings(trip.reservations, date).end;
  for (const reservation of trip.reservations) {
    const info = RESERVATION_INFO[reservation.type];
    const start = datePart(reservation.startAt);
    const end = datePart(reservation.endAt);
    const detail = detailOf(reservation);
    if (start === date) {
      result.push({
        key: `${reservation.id}:start`,
        reservation,
        moment: 'start',
        time: timePart(reservation.startAt),
        label: info.startLabel,
        detail,
      });
    }
    if (end === date && end !== start) {
      result.push({
        key: `${reservation.id}:end`,
        reservation,
        moment: 'end',
        time: timePart(reservation.endAt),
        label: info.endLabel,
        detail,
      });
    }
    if (reservation === night && start && start < date) {
      result.push({ key: `${reservation.id}:stay`, reservation, moment: 'stay', time: null, label: 'Übernachtung', detail });
    }
  }
  return result.sort((a, b) => {
    if (a.moment === 'stay' || b.moment === 'stay') return Number(b.moment === 'stay') - Number(a.moment === 'stay');
    return (a.time ?? '99:99').localeCompare(b.time ?? '99:99');
  });
}

export type TimelineRow =
  | { kind: 'item'; item: Item }
  | { kind: 'reservation'; entry: DayReservation }
  /** The leg from the lodging the day starts at, or to the one it ends at (see lodgingLegs). */
  | { kind: 'lodgingLeg'; side: 'start' | 'end' };

/** Items without a time before the first timed one count as midday, so a morning flight comes first. */
const UNTIMED_START = '12:00';

/** A lodging leg the day shows, by its two ends (see lodgingLegs); null when it shows none. */
export type TimelineLeg = { from: LegStopRef; to: LegStopRef } | null;

/**
 * A day as one timeline, like Wanderlog: tonight's lodging on top, then items and timed reservations
 * interleaved by time. Items keep their own order (it is the user's plan); a reservation goes in front
 * of the first item that happens later. Items without a time inherit the time of the item before them.
 *
 * The legs to and from the lodgings (`legs`: the ones the day shows) sit right before its first place
 * and right after its last. On a day without places the way from one lodging to the next is the move
 * itself: it sits right before the check-in at the new lodging, or else right after the check-out at
 * the old one, whatever the times of the day's notes.
 */
export function dayTimeline(
  items: Item[],
  entries: DayReservation[],
  legs: { start: TimelineLeg; end: TimelineLeg } = { start: null, end: null },
): TimelineRow[] {
  const rows: TimelineRow[] = entries.filter((e) => e.moment === 'stay').map((entry) => ({ kind: 'reservation', entry }));
  const timed = entries.filter((e) => e.moment !== 'stay' && e.time).sort((a, b) => a.time!.localeCompare(b.time!));
  const untimed = entries.filter((e) => e.moment !== 'stay' && !e.time);
  const places = items.filter((i) => i.place);
  const first = places[0];
  const last = places[places.length - 1];
  let carry = UNTIMED_START;
  for (const item of items) {
    if (item.startTime) carry = item.startTime;
    while (timed.length > 0 && timed[0]!.time! < carry) rows.push({ kind: 'reservation', entry: timed.shift()! });
    if (item === first && legs.start) rows.push({ kind: 'lodgingLeg', side: 'start' });
    rows.push({ kind: 'item', item });
    if (item === last && legs.end) rows.push({ kind: 'lodgingLeg', side: 'end' });
  }
  for (const entry of [...timed, ...untimed]) rows.push({ kind: 'reservation', entry });
  if (!last && legs.end) {
    const { from, to } = legs.end;
    const at = (moment: DayReservation['moment'], id: string) =>
      rows.findIndex((r) => r.kind === 'reservation' && r.entry.moment === moment && r.entry.reservation.id === id);
    const checkIn = at('start', to.id);
    const checkOut = at('end', from.id);
    rows.splice(checkIn >= 0 ? checkIn : checkOut >= 0 ? checkOut + 1 : rows.length, 0, { kind: 'lodgingLeg', side: 'end' });
  }
  return rows;
}
