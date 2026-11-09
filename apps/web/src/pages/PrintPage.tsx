import { Fragment, useEffect } from 'react';
import clsx from 'clsx';
import { ArrowLeft, Printer } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import {
  firstLine,
  hasPlace,
  isFlightEstimate,
  isLodgingStop,
  isTransit,
  markedName,
  reservationDetailLines,
  shownPlace,
  stageOfDay,
  stayLabel,
  tripStages,
  type PlaceSnapshot,
  type LegRoute,
  type Section,
  type TripDetail,
} from '@itinera/shared';
import { FullPageSpinner } from '../components/FullPageSpinner';
import { Button } from '../components/ui/Button';
import { ApiError } from '../lib/api';
import { formatDateRange, formatDateTime, formatDayHeader, formatDistance, formatDuration, formatMoney } from '../lib/format';
import { useSectionRoute, useTrip } from '../lib/queries';
import { stageSummary } from '../lib/sections';
import { budgetLines, CATEGORY_INFO, sum, totalsByCategory } from '../features/trip/budget';
import { dayLegs, timelineLegs } from '../features/trip/dayLegs';
import { dayReservations, dayTimeline, type DayReservation } from '../features/trip/dayReservations';
import { LODGING_STOP_LABEL } from '../features/trip/lodgingStops';
import { TRANSIT_BADGE } from '../features/trip/placeKinds';
import { RESERVATION_INFO } from '../features/trip/reservationTypes';
import { fallbackReason, FLIGHT_ESTIMATE_LABEL, routeTotals, TRAVEL_MODE_INFO } from '../features/trip/travel';
import { NotFoundPage } from './NotFoundPage';

/**
 * The trip as a document to print or save as PDF (the browser's print dialog does both): overview,
 * reservations, every day as a timeline with times, notes and travel legs, lists, checklists and the
 * budget. Plain markup with print styles; no map (tiles do not print reliably).
 */
export function PrintPage() {
  const { tripId = '' } = useParams();
  const trip = useTrip(tripId);
  if (trip.isPending) return <FullPageSpinner />;
  if (trip.isError && !trip.data) {
    const missing = trip.error instanceof ApiError && trip.error.status === 404;
    return <NotFoundPage message={missing ? 'Diese Reise gibt es nicht (mehr).' : 'Die Reise konnte nicht geladen werden.'} />;
  }
  return <PrintDocument trip={trip.data} />;
}

/** A reservation's own zone after its time ("07:10 (Europe/Berlin)"); none means the trip's. */
const zoneNote = (zone: string | undefined) => (zone ? ` (${zone})` : '');

function ReservationLine({ entry }: { entry: DayReservation }) {
  return (
    <li className="print-avoid-break flex gap-3 py-1 text-sm">
      <span className="w-24 shrink-0 font-semibold">
        {entry.label}
        {entry.time && ` ${entry.time}`}
      </span>
      <span>{entry.detail}</span>
    </li>
  );
}

/**
 * A leg in one line: "Zu Fuß, 10 Min. · 800 m". A time entered by hand is the leg's own mode's and
 * says so; its distance still comes from the stand-in route or the estimate, which it names.
 */
function legLine(leg: LegRoute, from: PlaceSnapshot, to: PlaceSnapshot): string {
  const mode = TRAVEL_MODE_INFO[leg.mode].label;
  const distance = formatDistance(leg.distanceMeters);
  const flight = isFlightEstimate(leg.estimated, from, to);
  if (leg.manual) {
    // As in the planner: no flight label; a flight estimate's distance is just the great circle.
    const source = leg.fallbackMode
      ? `${TRAVEL_MODE_INFO[leg.fallbackMode].label}-Route: ${distance}`
      : leg.estimated
        ? flight
          ? `Luftlinie: ${distance}`
          : `Luftlinie geschätzt: ca. ${distance}`
        : distance;
    return `${mode}, ${formatDuration(leg.durationSeconds)} (manuell) · ${source}`;
  }
  const label = leg.fallbackMode
    ? `${TRAVEL_MODE_INFO[leg.fallbackMode].label}-Route (${fallbackReason(leg.mode)})`
    : flight
      ? FLIGHT_ESTIMATE_LABEL
      : mode;
  return `${label}, ${leg.estimated ? 'ca. ' : ''}${formatDuration(leg.durationSeconds)} · ${distance}`;
}

/** `inStage`: one of a stage's days, headed below the stage. */
function DayBlock({ trip, section, number, inStage }: { trip: TripDetail; section: Section; number: number; inStage: boolean }) {
  const Heading = inStage ? 'h3' : 'h2';
  const route = useSectionRoute(trip, section);
  const legs = dayLegs(trip, section, section.items, route.data);
  const totals = routeTotals(legs.all);
  const rows = dayTimeline(section.items, section.date ? dayReservations(trip, section.date) : [], timelineLegs(legs));
  let placeNumber = 0;
  return (
    <section className="border-t border-gray-300 pt-4">
      <Heading className="print-keep-with-next text-xl font-extrabold">
        Tag {number} · {section.date && formatDayHeader(section.date)}
      </Heading>
      {section.subtitle && <p className="text-sm font-semibold text-ink-muted">{section.subtitle}</p>}
      {legs.all.length > 0 && (
        <p className="mt-0.5 text-xs text-ink-muted">
          Unterwegs {formatDuration(totals.seconds)} · {formatDistance(totals.meters)}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-ink-muted">Nichts geplant.</p>
      ) : (
        <ol className="mt-2 space-y-1">
          {rows.map((row) => {
            if (row.kind === 'reservation') return <ReservationLine key={row.entry.key} entry={row.entry} />;
            if (row.kind === 'lodgingLeg') {
              const leg = (row.side === 'start' ? legs.start : legs.end)!;
              return (
                <li key={`lodging-${row.side}`} className="print-avoid-break py-1 pl-[6.75rem] text-xs text-ink-muted">
                  ↓ {leg.label}: {legLine(leg.segment!, leg.ends.from.place, leg.ends.to.place)}
                </li>
              );
            }
            const item = row.item;
            const leg = legs.byItem.get(item.id);
            if (!hasPlace(item)) {
              return (
                <li key={item.id} className="print-avoid-break border-l-2 border-amber-300 py-1 pl-3 text-sm whitespace-pre-line">
                  {item.text}
                </li>
              );
            }
            if (isLodgingStop(item)) {
              // No station: no number, one line under the lodging's name.
              const to = leg && section.items.find((i) => i.id === leg.toItemId)?.place;
              return (
                <li key={item.id} className="print-avoid-break py-1">
                  <div className="flex gap-3">
                    <span className="w-24 shrink-0 text-sm font-semibold">{stayLabel(item, '')}</span>
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {LODGING_STOP_LABEL}: {shownPlace(item, trip.reservations).name}
                      </p>
                      {item.notes && <p className="mt-0.5 text-sm whitespace-pre-line">{item.notes}</p>}
                    </div>
                  </div>
                  {leg && to && <p className="mt-1 pl-[6.75rem] text-xs text-ink-muted">↓ {legLine(leg, item.place, to)}</p>}
                </li>
              );
            }
            placeNumber++;
            const transit = isTransit(item);
            const highlight = item.placeKind === 'highlight';
            const name = `${placeNumber}. ${markedName(item.place.name, item.placeKind)}`;
            return (
              <li
                key={item.id}
                className={clsx(
                  'print-avoid-break',
                  transit ? 'py-0.5 text-sm text-ink-muted' : 'py-1',
                  highlight && '-ml-3 border-l-4 border-amber-400 pl-2',
                )}
              >
                <div className="flex gap-3">
                  <span className={clsx('w-24 shrink-0', !transit && 'text-sm font-semibold')}>{stayLabel(item, '')}</span>
                  {transit ? (
                    // A station only passed through: one quiet line, at most the first line of its notes.
                    <p className="min-w-0 truncate">
                      {name} <span className="text-xs">· {TRANSIT_BADGE}</span>
                      {item.notes.trim() && <span className="text-ink"> · {firstLine(item.notes)}</span>}
                    </p>
                  ) : (
                    <div className="min-w-0">
                      <p className={clsx('font-bold', highlight && 'text-lg')}>{name}</p>
                      <p className="text-xs text-ink-muted">
                        {[item.place.category, item.place.address].filter(Boolean).join(' · ')}
                      </p>
                      {item.notes && <p className="mt-0.5 text-sm whitespace-pre-line">{item.notes}</p>}
                    </div>
                  )}
                </div>
                {leg && (
                  <p className={clsx('pl-[6.75rem] text-xs text-ink-muted', transit ? 'mt-0.5' : 'mt-1')}>
                    ↓ {legLine(leg, item.place, section.items.find((i) => i.id === leg.toItemId)?.place ?? item.place)}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function PrintDocument({ trip }: { trip: TripDetail }) {
  // The browser suggests the title as the PDF's file name.
  useEffect(() => {
    const previous = document.title;
    document.title = `${trip.title} – Reiseplan`;
    return () => {
      document.title = previous;
    };
  }, [trip.title]);
  const days = trip.sections.filter((s) => s.type === 'day');
  const stages = tripStages(trip.sections);
  const lists = trip.sections.filter((s) => s.type === 'list' && s.items.length > 0);
  const checklists = trip.sections.filter((s) => s.type === 'checklist' && s.items.length > 0);
  const lines = budgetLines(trip);
  const spent = sum(lines);

  return (
    <div className="min-h-full bg-canvas print:bg-white">
      <div className="no-print sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-gray-200 bg-white px-4 py-3">
        <Link
          to={`/trips/${trip.id}`}
          className="inline-flex items-center gap-1 text-sm font-semibold text-ink-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" /> Zurück zum Plan
        </Link>
        <Button size="sm" onClick={() => window.print()}>
          <Printer className="h-4 w-4" /> Drucken / als PDF speichern
        </Button>
      </div>

      <main>
        <article className="mx-auto my-6 max-w-3xl space-y-6 bg-white p-8 shadow-card print:my-0 print:max-w-none print:p-0 print:shadow-none">
          <header>
            <h1 className="text-3xl font-extrabold">{trip.title}</h1>
            <p className="mt-1 text-ink-muted">
              {trip.destination.name} · {formatDateRange(trip.startDate, trip.endDate)}
            </p>
          </header>

          {trip.reservations.length > 0 && (
            <section>
              <h2 className="print-keep-with-next text-xl font-extrabold">Reservierungen</h2>
              <ul className="mt-2 divide-y divide-gray-200">
                {trip.reservations.map((r) => (
                  <li key={r.id} className="print-avoid-break py-2 text-sm">
                    <p className="font-bold">
                      {RESERVATION_INFO[r.type].label}: {r.title || r.place?.name || '–'}
                      {r.details.flightNumber && ` · ${r.details.flightNumber}`}
                    </p>
                    <p className="text-ink-muted">
                      {[
                        [r.details.from, r.details.to].filter(Boolean).join(' → '),
                        r.startAt &&
                          `${RESERVATION_INFO[r.type].startLabel}: ${formatDateTime(r.startAt)}${zoneNote(r.details.startZone)}`,
                        r.endAt &&
                          `${RESERVATION_INFO[r.type].endLabel}: ${formatDateTime(r.endAt)}${zoneNote(r.details.endZone)}`,
                        r.confirmationCode && `Buchung ${r.confirmationCode}`,
                        ...reservationDetailLines(r),
                        r.place?.address,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {r.notes && <p className="mt-0.5 whitespace-pre-line">{r.notes}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {trip.notes && (
            <section className="print-avoid-break">
              <h2 className="text-xl font-extrabold">Notizen</h2>
              <p className="mt-2 text-sm whitespace-pre-line">{trip.notes}</p>
            </section>
          )}

          <div className="space-y-5">
            {days.map((section, i) => {
              const stage = stages.find((s) => s.id === section.id);
              return (
                <Fragment key={section.id}>
                  {stage && (
                    <div className="print-keep-with-next border-b-2 border-ink pb-1 pt-3">
                      <h2 className="text-2xl font-extrabold">Etappe {stage.title}</h2>
                      <p className="text-sm text-ink-muted">{stageSummary(stage)}</p>
                    </div>
                  )}
                  <DayBlock trip={trip} section={section} number={i + 1} inStage={!!stageOfDay(stages, section.id)} />
                </Fragment>
              );
            })}
          </div>

          {lists.map((section) => (
            <section key={section.id} className="border-t border-gray-300 pt-4">
              <h2 className="print-keep-with-next text-xl font-extrabold">{section.title}</h2>
              <ul className="mt-2 space-y-1 text-sm">
                {section.items.map((item) => (
                  <li key={item.id}>
                    {item.place ? (
                      <>
                        <span className={isTransit(item) ? 'text-ink-muted' : 'font-semibold'}>
                          {markedName(item.place.name, item.placeKind)}
                        </span>
                        {item.place.address && <span className="text-ink-muted"> · {item.place.address}</span>}
                        {item.notes && <span className="block whitespace-pre-line">{item.notes}</span>}
                      </>
                    ) : (
                      <span className="whitespace-pre-line">{item.text}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}

          {checklists.map((section) => (
            <section key={section.id} className="border-t border-gray-300 pt-4">
              <h2 className="print-keep-with-next text-xl font-extrabold">{section.title}</h2>
              <ul className="mt-2 space-y-0.5 text-sm">
                {section.items.map((item) => (
                  <li key={item.id}>
                    <span aria-hidden>{item.checked ? '☑' : '☐'}</span> {item.text}
                    <span className="sr-only">{item.checked ? ' (erledigt)' : ' (offen)'}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}

          {(lines.length > 0 || trip.budget !== null) && (
            <section className="print-avoid-break border-t border-gray-300 pt-4">
              <h2 className="text-xl font-extrabold">Budget</h2>
              <p className="mt-1 text-sm">
                {lines.some((line) => line.split !== null) ? 'Ausgegeben (dein Anteil)' : 'Ausgegeben'}{' '}
                {formatMoney(spent, trip.currency)}
                {trip.budget !== null && ` von ${formatMoney(trip.budget, trip.currency)}`}
              </p>
              <table className="mt-2 w-full text-sm">
                <tbody>
                  {totalsByCategory(lines).map((c) => (
                    <tr key={c.category}>
                      <td className="py-0.5">{CATEGORY_INFO[c.category].label}</td>
                      <td className="py-0.5 text-right font-semibold">{formatMoney(c.amount, trip.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </article>
      </main>
    </div>
  );
}
