import {
  addDays,
  endsBeforeStart,
  isTransit,
  RESERVATION_TYPE_LABELS,
  reservationDetailLines,
  reservationZones,
  shownPlace,
  stayEnd,
  zonedToUtc,
  type Item,
  type Reservation,
  type TripDetail,
} from '@itinera/shared';
import { planZoneAt as zoneAt } from '../trips/timezone';

// iCalendar (RFC 5545) export: the trip as an all-day event, every planned item with a time and
// every reservation with a date. The planner stores local times; the export writes them as UTC
// instants, so calendars in any zone show the right moment. A place's time is in the zone at that
// place (a trip can cross zones), a note's in the zone of the place before it, and a reservation
// can name its own zones (a flight departs in another zone than it lands). The trip's zone covers
// the rest. A trip without a zone keeps "floating" times, which calendars show as written.

const CRLF = '\r\n';
const MAX_LINE_OCTETS = 75;

/** Escapes TEXT values (RFC 5545 §3.3.11); control characters other than line breaks are dropped. */
export function escapeText(value: string): string {
  return (
    value
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\n/g, '\\n')
  );
}

/** Folds a content line at 75 octets without splitting a UTF-8 character (RFC 5545 §3.1). */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = '';
  let octets = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    // Continuation lines start with a space, which counts towards their 75 octets.
    const limit = parts.length === 0 ? MAX_LINE_OCTETS : MAX_LINE_OCTETS - 1;
    if (octets + size > limit) {
      parts.push(current);
      current = '';
      octets = 0;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

/** Adds minutes to a local date and time, rolling over midnight. */
export function plusMinutes(date: string, time: string, minutes: number): { date: string; time: string } {
  const [h, m] = time.split(':').map(Number) as [number, number];
  const total = h * 60 + m + minutes;
  const dayShift = Math.floor(total / 1440);
  const rest = ((total % 1440) + 1440) % 1440;
  return {
    date: dayShift === 0 ? date : addDays(date, dayShift),
    time: `${String(Math.floor(rest / 60)).padStart(2, '0')}:${String(rest % 60).padStart(2, '0')}`,
  };
}

const compactDate = (date: string) => date.replace(/-/g, '');
const utcStamp = (when: Date) =>
  when
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

interface LocalTime {
  date: string;
  time?: string;
  /** IANA zone the local time is in; floating when absent. */
  zone?: string | null;
}

function dateTime(key: string, at: LocalTime): string {
  if (!at.time) return `${key};VALUE=DATE:${compactDate(at.date)}`;
  if (at.zone) return `${key}:${utcStamp(zonedToUtc(at.date, at.time, at.zone))}`;
  return `${key}:${compactDate(at.date)}T${at.time.replace(':', '')}00`;
}

interface IcsEvent {
  uid: string;
  summary: string;
  start: LocalTime;
  /** Absent for a moment without duration (RFC 5545: the event then ends where it starts). */
  end?: LocalTime;
  location?: string | null;
  geo?: { lat: number; lng: number } | null;
  description?: string;
  url?: string | null;
  /** All-day spans that should not mark the calendar as busy (the trip, a hotel stay). */
  transparent?: boolean;
}

function eventLines(event: IcsEvent, dtstamp: string, revision: { sequence: number; modified: string }): string[] {
  return [
    'BEGIN:VEVENT',
    `UID:${event.uid}`,
    `DTSTAMP:${dtstamp}`,
    // A subscribed calendar sees every change to the plan as a new revision of its events.
    `LAST-MODIFIED:${revision.modified}`,
    `SEQUENCE:${revision.sequence}`,
    dateTime('DTSTART', event.start),
    ...(event.end ? [dateTime('DTEND', event.end)] : []),
    `SUMMARY:${escapeText(event.summary)}`,
    ...(event.location ? [`LOCATION:${escapeText(event.location)}`] : []),
    ...(event.geo ? [`GEO:${event.geo.lat.toFixed(6)};${event.geo.lng.toFixed(6)}`] : []),
    ...(event.description ? [`DESCRIPTION:${escapeText(event.description)}`] : []),
    ...(event.url ? [`URL:${event.url.replace(/[^\x21-\x7e]/g, '')}`] : []),
    ...(event.transparent ? ['TRANSP:TRANSPARENT'] : []),
    'END:VEVENT',
  ];
}

const DEFAULT_MINUTES = 60;
const SUMMARY_LENGTH = 120;
/** SEQUENCE counts seconds from here: rises with every saved change and fits 32 bits until 2088. */
const SEQUENCE_EPOCH = Date.UTC(2020, 0, 1);

export interface IcsOptions {
  /** DTSTAMP, the moment the file is made. */
  now?: Date;
  /**
   * Booking codes and booking notes. The subscription feed leaves them out: its link is a secret,
   * but it ends up stored at the calendar provider and in every app it is added to.
   */
  bookingDetails?: boolean;
}

function itemEvent(trip: TripDetail, date: string, item: Item, zone: string | null): IcsEvent | null {
  if (!item.startTime) return null;
  // An end before the start is on the next day (a night train 22:00–01:00).
  const endTime = stayEnd(item);
  // A transit station has no stay: a moment in the calendar (no DTEND), not an hour.
  const end = isTransit(item)
    ? undefined
    : endTime && endTime !== item.startTime
      ? { date: endTime > item.startTime ? date : addDays(date, 1), time: endTime, zone }
      : { ...plusMinutes(date, item.startTime, DEFAULT_MINUTES), zone };
  let summary: string;
  let text: string;
  if (item.place) {
    // A stop at the lodging under the lodging's name, as the plan shows it.
    summary = shownPlace({ ...item, place: item.place }, trip.reservations).name;
    text = item.notes;
  } else {
    // A note's first line is its title; only what does not fit there goes into the description.
    const [first = '', ...rest] = item.text.trim().split(/\r?\n/);
    summary = first.slice(0, SUMMARY_LENGTH);
    text = [first.slice(SUMMARY_LENGTH), ...rest].join('\n').trim();
  }
  return {
    uid: `item-${item.id}@itinera`,
    summary,
    start: { date, time: item.startTime, zone },
    end,
    location: item.place?.address ?? item.place?.name ?? null,
    geo: item.place ? { lat: item.place.lat, lng: item.place.lng } : null,
    description: [text, `Reise: ${trip.title}`].filter(Boolean).join('\n\n'),
    url: item.place?.googleMapsUri ?? null,
  };
}

function reservationEvent(trip: TripDetail, reservation: Reservation, bookingDetails: boolean): IcsEvent | null {
  if (!reservation.startAt) return null;
  const [startDate, startTime] = reservation.startAt.split('T') as [string, string];
  const [endDate, endTime] = (reservation.endAt?.split('T') ?? []) as [string?, string?];
  const label = RESERVATION_TYPE_LABELS[reservation.type];
  const route = [reservation.details.from, reservation.details.to].filter(Boolean).join(' → ');
  const what = [reservation.title, reservation.details.flightNumber, route].filter(Boolean).join(' · ');
  const lodging = reservation.type === 'lodging';
  const details = [
    lodging && `Check-in ${startTime}${endTime ? ` · Check-out ${endTime}` : ''}`,
    bookingDetails && reservation.confirmationCode && `Buchungsnummer: ${reservation.confirmationCode}`,
    ...reservationDetailLines(reservation),
    bookingDetails && reservation.notes,
    `Reise: ${trip.title}`,
  ].filter(Boolean);

  let start: LocalTime;
  let end: LocalTime;
  if (lodging) {
    // A stay shows as all-day days from check-in to check-out (DTEND is exclusive), like a hotel
    // booking in a calendar; the times are in the description.
    start = { date: startDate };
    end = { date: endDate && endDate > startDate ? endDate : addDays(startDate, 1) };
  } else {
    const zones = reservationZones(reservation.details, zoneAt(trip, reservation.place));
    start = { date: startDate, time: startTime, zone: zones.start };
    // The API refuses an end before the start; an equal one (or none) gets the default length.
    end =
      endDate &&
      endTime &&
      reservation.endAt !== reservation.startAt &&
      !endsBeforeStart(reservation.startAt, reservation.endAt, zones)
        ? { date: endDate, time: endTime, zone: zones.end }
        : { ...plusMinutes(startDate, startTime, DEFAULT_MINUTES), zone: zones.start };
  }
  return {
    uid: `reservation-${reservation.id}@itinera`,
    summary: what ? `${label}: ${what}` : label,
    start,
    end,
    location: reservation.place?.address ?? reservation.place?.name ?? null,
    geo: reservation.place ? { lat: reservation.place.lat, lng: reservation.place.lng } : null,
    description: details.join('\n'),
    url: reservation.place?.googleMapsUri ?? null,
    transparent: lodging,
  };
}

export function tripToIcs(trip: TripDetail, { now = new Date(), bookingDetails = true }: IcsOptions = {}): string {
  const dtstamp = utcStamp(now);
  const modified = new Date(trip.updatedAt);
  const revision = {
    sequence: Math.max(0, Math.floor((modified.getTime() - SEQUENCE_EPOCH) / 1000)),
    modified: utcStamp(modified),
  };
  const events: IcsEvent[] = [
    {
      uid: `trip-${trip.id}@itinera`,
      summary: trip.title,
      start: { date: trip.startDate },
      // All-day DTEND is exclusive.
      end: { date: addDays(trip.endDate, 1) },
      location: trip.destination.name,
      geo: { lat: trip.destination.lat, lng: trip.destination.lng },
      description: trip.notes || undefined,
      transparent: true,
    },
  ];
  for (const section of trip.sections) {
    if (section.type !== 'day' || !section.date) continue;
    let zone = trip.timeZone;
    for (const item of section.items) {
      if (item.place) zone = zoneAt(trip, item.place);
      const event = itemEvent(trip, section.date, item, zone);
      if (event) events.push(event);
    }
  }
  for (const reservation of trip.reservations) {
    const event = reservationEvent(trip, reservation, bookingDetails);
    if (event) events.push(event);
  }

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Itinera//Reiseplaner//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(trip.title)}`,
    ...(trip.timeZone ? [`X-WR-TIMEZONE:${trip.timeZone}`] : []),
    // How often a subscribed calendar should look for changes (RFC 7986, and Outlook's older name).
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    ...events.flatMap((event) => eventLines(event, dtstamp, revision)),
    'END:VCALENDAR',
  ];
  return lines.map(foldLine).join(CRLF) + CRLF;
}
