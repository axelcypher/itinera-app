import { useMemo, type ReactNode } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { CalendarRange, Flag, Map as MapIcon, Plane } from 'lucide-react';
import clsx from 'clsx';
import {
  dayGroups,
  isRestaurant,
  isTransit,
  stayEnd,
  stopLodging,
  type DayWeather,
  type Reservation,
  type SectionRoute,
  type TripDetail,
  type TripStage,
} from '@itinera/shared';
import { IconButton } from '../../../components/ui/Button';
import { formatDateRange, formatDayHeader, formatDayShort, formatDistance, formatDuration } from '../../../lib/format';
import { routeQueryOptions } from '../../../lib/queries';
import { dayIndex, isDay, sectionColor, stageSummary, type Day } from '../../../lib/sections';
import type { DayReservation } from '../dayReservations';
import { inScope, mapScope } from '../mapScope';
import { LineBadge } from '../LineBadge';
import { LODGING_STOP_LABEL } from '../lodgingStops';
import { HighlightStar, Marker, PLACE_CARD, PlaceKindBadge, StopMarker } from '../placeKinds';
import { RESERVATION_INFO } from '../reservationTypes';
import { RestaurantBadge } from '../restaurants';
import { rideTitle } from '../TransitRides';
import { Dot, fallbackLabel, FLIGHT_ESTIMATE_LABEL, FLIGHT_ESTIMATE_TITLE, legSummary, TRAVEL_MODE_INFO } from '../travel';
import { useSetHoveredItem, useTripUi } from '../TripUi';
import { DayWeatherChip, useTripWeather } from '../weather';
import { tripTimelineDay, type TripTimelineEntry } from './tripTimeline';

type LegEntry = Extract<TripTimelineEntry, { kind: 'leg' }>;
type PlaceEntry = Extract<TripTimelineEntry, { kind: 'place' }>;
type StopEntry = Extract<TripTimelineEntry, { kind: 'stop' }>;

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

/**
 * Where the day's line runs, behind the markers: the middle of Row's marker column, after the time
 * column (w-11 = 2.75rem) and the gap (gap-3 = 0.75rem), half the marker column (w-7) in, less half the
 * line's own width. Change it with Row's columns.
 */
const RAIL_LEFT = 'calc(2.75rem + 0.75rem + 0.875rem - 1px)';

/** The day's line behind the markers of a list of Rows, in the day's colour. */
export function DayRail({ color }: { color: string }) {
  return (
    <span
      className="absolute bottom-3 top-3 w-0.5 rounded-full opacity-40"
      style={{ backgroundColor: color, left: RAIL_LEFT }}
      aria-hidden
    />
  );
}

/** A day's heading: its colour, number and date (and its weather, where kept), and its subtitle under it. */
export function DayTitle({
  trip,
  day,
  id,
  as: Heading,
  weather,
}: {
  trip: TripDetail;
  day: Day;
  id: string;
  as: 'h3' | 'h4';
  weather?: DayWeather;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3">
        <Heading id={id} className="flex items-center gap-2 text-lg font-extrabold">
          <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: sectionColor(trip, day) }} aria-hidden />
          <span>
            Tag {dayIndex(trip, day) + 1} · {formatDayHeader(day.date)}
          </span>
        </Heading>
        <DayWeatherChip weather={weather} />
      </div>
      {day.subtitle && <p className="mt-0.5 text-sm font-medium text-ink-muted">{day.subtitle}</p>}
    </>
  );
}

/** A stage over its days: its flag, name and summary as the heading, then the days. */
export function StageSection({ stage, idPrefix, children }: { stage: TripStage; idPrefix: string; children: ReactNode }) {
  const id = `${idPrefix}-stage-${stage.id}`;
  return (
    <section aria-labelledby={id} className="mt-6">
      <h3 id={id} className="flex items-center gap-2 text-xl font-extrabold">
        <Flag className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
        {stage.title}
      </h3>
      <p className="text-xs text-ink-muted">{stageSummary(stage)}</p>
      {children}
    </section>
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

/**
 * When a reservation that starts on this day ends: "bis 17:15", or on another day "bis Sa. 2.5. 08:00"
 * (a flight over midnight). A lodging says so only for a stay within the day: a night's check-out has
 * its own row on the day it happens.
 */
function untilLabel(entry: DayReservation, date: string): string | null {
  const { reservation } = entry;
  if (entry.moment !== 'start' || !reservation.endAt) return null;
  const endDate = reservation.endAt.slice(0, 10);
  if (reservation.type === 'lodging' && endDate !== date) return null;
  const endTime = reservation.endAt.slice(11, 16);
  const day = endDate === date ? '' : formatDayShort(endDate);
  return `bis ${[day, endTime].filter(Boolean).join(' ')}`;
}

/**
 * A leg between two stops, worded as in the itinerary (legSummary): its mode, what stands in for its
 * route (another mode's, or a flight estimate), time, distance, and the lines ridden where they are known.
 */
function LegRow({ entry }: { entry: LegEntry }) {
  const { route, from, to } = entry;
  const { duration, distance, flight } = legSummary(route, from, to);
  const { icon: ModeIcon, label: modeLabel } = TRAVEL_MODE_INFO[route.mode];
  const standIn = flight ? FLIGHT_ESTIMATE_LABEL : route.fallbackMode ? fallbackLabel(route.mode, route.fallbackMode) : null;
  const rides = route.transit?.rides ?? [];
  const spoken = [modeLabel, standIn, `${duration}${route.manual ? ' (manuell)' : ''}`, distance].filter(Boolean).join(', ');
  return (
    <Row>
      <p
        className="flex flex-wrap items-center gap-x-1.5 gap-y-1 py-1 text-xs text-ink-muted"
        aria-label={`Weg ${from.name} → ${to.name}: ${spoken}`}
        title={flight ? FLIGHT_ESTIMATE_TITLE : undefined}
      >
        <ModeIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {entry.lodging && (
          <>
            <span className="max-w-[12rem] truncate">{entry.lodging}</span>
            <Dot />
          </>
        )}
        <span>{modeLabel}</span>
        {standIn && (
          <>
            <Dot />
            <span className="inline-flex items-center gap-1">
              {flight && <Plane className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              {standIn}
            </span>
          </>
        )}
        <Dot />
        <span className="font-semibold text-ink">{duration}</span>
        {route.manual && <span className="rounded bg-gray-100 px-1 font-semibold">manuell</span>}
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
 * A place: a click shows it on the map (and keeps the timeline or the filter view), a double click or
 * the plan button opens it in the itinerary.
 */
export function PlaceRow({
  trip,
  dayId,
  entry,
  color,
}: {
  trip: TripDetail;
  dayId: string;
  entry: Pick<PlaceEntry, 'item' | 'place' | 'number'>;
  color: string;
}) {
  const ui = useTripUi();
  const setHovered = useSetHoveredItem();
  const { item, place } = entry;
  const selected = ui.selectedItemId === item.id;
  const openInPlan = () => ui.selectItem(item.id, { scroll: true });
  const showOnMap = () => {
    // The map cannot pan to a place its filter hides: it follows to the place's day (from a day filter)
    // or shows everything (from a stage).
    if (!inScope(mapScope(trip, ui.mapFilter), dayId)) {
      ui.setMapFilter(ui.mapFilter?.kind === 'day' ? { kind: 'day', id: dayId } : null);
    }
    ui.selectItem(item.id);
  };
  const kind = item.placeKind;
  const transit = isTransit(kind);
  const end = stayEnd(item);
  // A transit station is one quiet line: no stay, so no end, and "Umstieg" instead of its category.
  const meta = [
    kind !== 'normal' && <PlaceKindBadge key="kind" kind={kind} />,
    isRestaurant(item) && <RestaurantBadge key="restaurant" />,
    end && <span key="end">{item.startTime ? `bis ${end}` : `endet ${end}`}</span>,
    !transit && place.category && <span key="category">{place.category}</span>,
  ].filter(Boolean);
  return (
    <Row time={item.startTime} marker={<Marker color={color} number={entry.number} kind={kind} />}>
      <div
        data-place-kind={kind}
        className={clsx(
          'group/place flex items-start gap-1 rounded-xl px-3',
          transit ? 'py-0.5' : 'py-1.5',
          selected ? 'bg-brand-50 ring-2 ring-brand-300' : 'hover:bg-gray-50',
        )}
        onMouseEnter={() => setHovered(item.id)}
        onMouseLeave={() => setHovered(null)}
      >
        <button
          onClick={showOnMap}
          onDoubleClick={openInPlan}
          aria-pressed={selected}
          title="Auf der Karte zeigen · Doppelklick: im Reiseplan öffnen"
          className={clsx('min-w-0 flex-1 text-left', transit && 'flex flex-wrap items-baseline gap-x-1.5')}
        >
          <span className={clsx('block break-words leading-snug', PLACE_CARD[kind].title)}>
            <HighlightStar kind={kind} />
            {place.name}
          </span>
          {meta.length > 0 && (
            <span className={clsx('flex flex-wrap items-center gap-x-1.5 text-xs text-ink-muted', !transit && 'mt-0.5')}>
              {meta.flatMap((part, i) => (i === 0 ? [part] : [<Dot key={`dot-${i}`} />, part]))}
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

/** A stop at the lodging between the day's places, under the lodging's name. Opens the booking. */
function StopRow({
  trip,
  entry,
  color,
  onOpen,
}: {
  trip: TripDetail;
  entry: StopEntry;
  color: string;
  onOpen: (r: Reservation) => void;
}) {
  const { item, place } = entry;
  const lodging = stopLodging(item, trip.reservations);
  const end = stayEnd(item);
  return (
    <Row time={item.startTime} marker={<StopMarker color={color} />}>
      <button
        onClick={lodging && (() => onOpen(lodging))}
        disabled={!lodging}
        title="Unterkunft öffnen"
        className="w-full rounded-xl px-3 py-1.5 text-left enabled:hover:bg-gray-50"
      >
        <span className="block break-words font-semibold leading-snug">{place.name}</span>
        <span className="text-xs text-ink-muted">
          {LODGING_STOP_LABEL}
          {end && ` · ${item.startTime ? 'bis' : 'endet'} ${end}`}
        </span>
      </button>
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

/**
 * A day under its heading (colour, date, subtitle, what it adds up to, "only this day on the map"),
 * then its rows on a line in the day's colour.
 */
function DayTimeline({
  trip,
  day,
  route,
  weather,
  inStage,
  onOpenReservation,
}: {
  trip: TripDetail;
  day: Day;
  route: UseQueryResult<SectionRoute> | undefined;
  weather: DayWeather | undefined;
  inStage: boolean;
  onOpenReservation: (r: Reservation) => void;
}) {
  const ui = useTripUi();
  const color = sectionColor(trip, day);
  const number = dayIndex(trip, day) + 1;
  const { entries, places, travel } = tripTimelineDay(trip, day, route?.data);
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
          <DayTitle trip={trip} day={day} id={headingId} as={inStage ? 'h4' : 'h3'} weather={weather} />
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
          <DayRail color={color} />
          {entries.map((entry) =>
            entry.kind === 'place' ? (
              <PlaceRow key={entry.key} trip={trip} dayId={day.id} entry={entry} color={color} />
            ) : entry.kind === 'stop' ? (
              <StopRow key={entry.key} trip={trip} entry={entry} color={color} onOpen={onOpenReservation} />
            ) : entry.kind === 'leg' ? (
              <LegRow key={entry.key} entry={entry} />
            ) : (
              <ReservationRow
                key={entry.key}
                entry={entry.dayReservation}
                date={day.date}
                color={color}
                onOpen={onOpenReservation}
              />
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
  const weather = useTripWeather(trip);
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
            weather={weather.byDate.get(day.date)}
            inStage={!!stage}
            onOpenReservation={onOpenReservation}
          />
        ));
        if (!stage) return list;
        return (
          <StageSection key={stage.id} stage={stage} idPrefix="timeline">
            {list}
          </StageSection>
        );
      })}
    </div>
  );
}
