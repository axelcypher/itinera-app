import { useMemo, type ReactNode } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { CalendarRange, Flag, Map as MapIcon, Plane } from 'lucide-react';
import clsx from 'clsx';
import { dayGroups, isFlightEstimate, type Reservation, type Section, type SectionRoute, type TripDetail } from '@itinera/shared';
import { IconButton } from '../../../components/ui/Button';
import { formatDateRange, formatDayHeader, formatDayShort, formatDistance, formatDuration } from '../../../lib/format';
import { routeQueryOptions } from '../../../lib/queries';
import { dayIndex, sectionColor, stageSummary } from '../../../lib/sections';
import type { DayReservation } from '../dayReservations';
import { Marker } from '../ItemCards';
import { LineBadge } from '../LineBadge';
import { RESERVATION_INFO } from '../reservationTypes';
import { rideTitle } from '../TransitRides';
import { fallbackLabel, FLIGHT_ESTIMATE_LABEL, FLIGHT_ESTIMATE_TITLE, TRAVEL_MODE_INFO } from '../travel';
import { useSetHoveredItem, useTripUi } from '../TripUi';
import { timelineDay, type TimelineEntry } from './tripTimeline';

type Day = Section & { date: string };
type LegEntry = Extract<TimelineEntry, { kind: 'leg' }>;
type PlaceEntry = Extract<TimelineEntry, { kind: 'place' }>;

const isDay = (s: Section): s is Day => s.type === 'day' && !!s.date;

const Dot = () => (
  <span className="text-gray-300" aria-hidden>
    ·
  </span>
);

/** A row of the day: the time on the left, the marker on the day's line, the content on the right. */
function Row({ time, marker, children }: { time?: string | null; marker?: ReactNode; children: ReactNode }) {
  return (
    <li className="relative flex items-start gap-3">
      <span className="w-11 shrink-0 pt-1.5 text-right text-xs font-semibold tabular-nums text-ink-muted">{time}</span>
      <span className="flex w-7 shrink-0 justify-center pt-0.5">{marker}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

/** A small round marker on the day's line, framed in its colour, with an icon in it. */
function IconMarker({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span
      className="flex h-7 w-7 items-center justify-center rounded-full border-2 bg-white text-ink-muted"
      style={{ borderColor: color }}
      aria-hidden
    >
      {children}
    </span>
  );
}

/** "bis 17:15", or on another day "bis Sa 2.5. 08:00"; null for a stay (its end is the check-out's own row). */
function untilLabel(entry: DayReservation, date: string): string | null {
  const { reservation } = entry;
  if (entry.moment !== 'start' || reservation.type === 'lodging' || !reservation.endAt) return null;
  const endDate = reservation.endAt.slice(0, 10);
  const endTime = reservation.endAt.slice(11, 16);
  const day = endDate === date ? '' : formatDayShort(endDate);
  return `bis ${[day, endTime].filter(Boolean).join(' ')}`;
}

/** A leg between two stops: how, how long and how far, and the lines ridden where they are known. */
function LegRow({ entry }: { entry: LegEntry }) {
  const { route, from, to } = entry;
  const flight = isFlightEstimate(route.estimated, from, to);
  const { icon: ModeIcon, label } = TRAVEL_MODE_INFO[route.fallbackMode ?? route.mode];
  const Icon = flight ? Plane : ModeIcon;
  const how = flight ? FLIGHT_ESTIMATE_LABEL : route.fallbackMode ? fallbackLabel(route.mode, route.fallbackMode) : label;
  const about = !route.manual && (route.estimated || !!route.transit);
  const duration = `${about ? 'ca. ' : ''}${formatDuration(route.durationSeconds)}`;
  const distance = `${route.estimated && !route.track ? 'ca. ' : ''}${formatDistance(route.distanceMeters)}`;
  const rides = route.transit?.rides ?? [];
  return (
    <Row>
      <p
        className="flex flex-wrap items-center gap-x-1.5 gap-y-1 py-1 text-xs text-ink-muted"
        aria-label={`Weg ${from.name} → ${to.name}: ${how}, ${duration}, ${distance}`}
        title={flight ? FLIGHT_ESTIMATE_TITLE : undefined}
      >
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {entry.lodging && (
          <>
            <span className="max-w-[12rem] truncate">{entry.lodging}</span>
            <Dot />
          </>
        )}
        <span>{how}</span>
        <Dot />
        <span className="font-semibold text-ink">{duration}</span>
        <Dot />
        <span>{distance}</span>
        {rides.length > 0 && (
          <span className="inline-flex items-center gap-0.5">
            {rides.map((ride, i) => (
              <LineBadge
                key={`${ride.lineId}-${i}`}
                line={{ ref: ride.lineRef, color: ride.color, kind: ride.kind, name: ride.lineNameEn ?? ride.lineName }}
                title={rideTitle(ride)}
              />
            ))}
          </span>
        )}
      </p>
    </Row>
  );
}

/**
 * A place: a click shows it on the map (and keeps the timeline), a double click or the plan button
 * opens it in the itinerary.
 */
function PlaceRow({ entry, color }: { entry: PlaceEntry; color: string }) {
  const ui = useTripUi();
  const setHovered = useSetHoveredItem();
  const { item, place } = entry;
  const selected = ui.selectedItemId === item.id;
  const openInPlan = () => ui.selectItem(item.id, { scroll: true });
  return (
    <Row time={item.startTime} marker={<Marker color={color} number={entry.number} />}>
      <div
        className={clsx(
          'group/place flex items-start gap-1 rounded-xl px-3 py-1.5',
          selected ? 'bg-brand-50 ring-2 ring-brand-300' : 'hover:bg-gray-50',
        )}
        onMouseEnter={() => setHovered(item.id)}
        onMouseLeave={() => setHovered(null)}
      >
        <button
          onClick={() => ui.selectItem(item.id)}
          onDoubleClick={openInPlan}
          aria-pressed={selected}
          title="Auf der Karte zeigen · Doppelklick: im Reiseplan öffnen"
          className="min-w-0 flex-1 text-left"
        >
          <span className="block break-words font-bold leading-snug">{place.name}</span>
          {(item.endTime || place.category) && (
            <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-ink-muted">
              {item.endTime && <span>{item.startTime ? `bis ${item.endTime}` : `endet ${item.endTime}`}</span>}
              {item.endTime && place.category && <Dot />}
              {place.category && <span>{place.category}</span>}
            </span>
          )}
        </button>
        <IconButton
          label={`${place.name} im Reiseplan öffnen`}
          onClick={openInPlan}
          className="-mr-1 opacity-60 group-hover/place:opacity-100 focus-visible:opacity-100"
        >
          <CalendarRange className="h-4 w-4" />
        </IconButton>
      </div>
    </Row>
  );
}

/** A reservation: departure, arrival, check-in or out, the night's lodging. Opens the reservation. */
function ReservationRow({
  entry,
  date,
  color,
  onOpen,
}: {
  entry: DayReservation;
  date: string;
  color: string;
  onOpen: (r: Reservation) => void;
}) {
  const Icon = RESERVATION_INFO[entry.reservation.type].icon;
  const stay = entry.moment === 'stay';
  const until = untilLabel(entry, date);
  return (
    <Row
      time={entry.time}
      marker={
        <IconMarker color={color}>
          <Icon className="h-3.5 w-3.5" />
        </IconMarker>
      }
    >
      <button
        onClick={() => onOpen(entry.reservation)}
        className={clsx(
          'flex w-full flex-wrap items-center gap-x-2 rounded-lg border px-3 py-1.5 text-left text-sm hover:shadow-card',
          stay ? 'border-dashed border-gray-300 text-ink-muted' : 'border-gray-200 bg-white',
        )}
      >
        <span className="font-semibold">{entry.label}</span>
        <span className="min-w-0 truncate text-ink-muted">{entry.detail}</span>
        {until && <span className="text-xs font-semibold text-ink-muted">{until}</span>}
      </button>
    </Row>
  );
}

function DayTimeline({
  trip,
  day,
  route,
  inStage,
  onOpenReservation,
}: {
  trip: TripDetail;
  day: Day;
  route: UseQueryResult<SectionRoute> | undefined;
  inStage: boolean;
  onOpenReservation: (r: Reservation) => void;
}) {
  const ui = useTripUi();
  const Heading = inStage ? 'h4' : 'h3';
  const color = sectionColor(trip, day);
  const number = dayIndex(trip, day) + 1;
  const { entries, places, travel } = timelineDay(trip, day, route?.data);
  const headingId = `timeline-day-${day.id}`;
  const onMap = ui.mapSectionId === day.id;
  const summary = [
    places > 0 && (places === 1 ? '1 Ort' : `${places} Orte`),
    travel.legs > 0 && `${travel.estimated ? 'ca. ' : ''}${formatDuration(travel.seconds)} unterwegs`,
    travel.legs > 0 && formatDistance(travel.meters),
  ].filter(Boolean);

  return (
    <section aria-labelledby={headingId} className="border-b border-gray-100 py-5">
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Heading id={headingId} className="flex items-center gap-2 text-lg font-extrabold">
            <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
            <span>
              Tag {number} · {formatDayHeader(day.date)}
            </span>
          </Heading>
          {day.subtitle && <p className="mt-0.5 text-sm font-medium text-ink-muted">{day.subtitle}</p>}
          {summary.length > 0 && <p className="mt-0.5 text-xs text-ink-muted">{summary.join(' · ')}</p>}
          {route?.isError && !route.data && (
            <p className="mt-0.5 text-xs text-ink-muted" role="status">
              Fahrzeiten gerade nicht verfügbar
            </p>
          )}
        </div>
        <IconButton
          label={onMap ? 'Alle Tage auf der Karte' : `Nur Tag ${number} auf der Karte`}
          aria-pressed={onMap}
          onClick={() => ui.setMapSectionId(onMap ? null : day.id)}
          className={clsx(onMap && 'bg-brand-50 text-brand-700')}
        >
          <MapIcon className="h-4 w-4" />
        </IconButton>
      </header>
      {entries.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-gray-200 px-4 py-3 text-center text-sm text-ink-muted">
          Noch nichts geplant.
        </p>
      ) : (
        <ol aria-label={`Ablauf Tag ${number}`} className="relative mt-3 space-y-1.5">
          {/* The day's line, through the markers' column. */}
          <span
            className="absolute bottom-3 top-3 w-0.5 rounded-full opacity-40"
            style={{ backgroundColor: color, left: 'calc(2.75rem + 0.75rem + 0.875rem - 1px)' }}
            aria-hidden
          />
          {entries.map((entry) =>
            entry.kind === 'place' ? (
              <PlaceRow key={entry.key} entry={entry} color={color} />
            ) : entry.kind === 'leg' ? (
              <LegRow key={entry.key} entry={entry} />
            ) : (
              <ReservationRow key={entry.key} entry={entry.entry} date={day.date} color={color} onOpen={onOpenReservation} />
            ),
          )}
        </ol>
      )}
    </section>
  );
}

/**
 * The whole trip on one time line, day after day (grouped under their stages): places with their
 * times, the legs between them (mode, time, distance, lines), lodgings and reservations. An
 * alternative to the itinerary for reading the trip; editing stays in the itinerary.
 */
export function TimelineView({
  trip,
  onOpenReservation,
}: {
  trip: TripDetail;
  onOpenReservation: (reservation: Reservation) => void;
}) {
  const days = useMemo(() => trip.sections.filter(isDay), [trip.sections]);
  const results = useQueries({ queries: days.map((day) => routeQueryOptions(trip, day)) });
  const routeOf = new Map(days.map((day, i) => [day.id, results[i]]));
  const groups = dayGroups(days);

  return (
    <div className="px-4 py-6 pb-28 sm:px-6">
      <h2 className="text-3xl font-extrabold">Zeitstrahl</h2>
      <p className="mt-1 text-sm text-ink-muted">
        {formatDateRange(trip.startDate, trip.endDate)} · {days.length === 1 ? '1 Tag' : `${days.length} Tage`}
      </p>
      {groups.map(({ stage, days: stageDays }) => {
        const list = stageDays.map((day) => (
          <DayTimeline
            key={day.id}
            trip={trip}
            day={day}
            route={routeOf.get(day.id)}
            inStage={!!stage}
            onOpenReservation={onOpenReservation}
          />
        ));
        if (!stage) return list;
        return (
          <section key={stage.id} aria-labelledby={`timeline-stage-${stage.id}`} className="mt-6">
            <h3 id={`timeline-stage-${stage.id}`} className="flex items-center gap-2 text-xl font-extrabold">
              <Flag className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
              {stage.title}
            </h3>
            <p className="text-xs text-ink-muted">{stageSummary(stage)}</p>
            {list}
          </section>
        );
      })}
    </div>
  );
}
