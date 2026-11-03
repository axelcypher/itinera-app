import { useMemo, useRef, useState } from 'react';
import { FileUp, Pencil, PenLine, Star, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { useQueries } from '@tanstack/react-query';
import {
  encodePolyline,
  MOVE_KINDS,
  TRANSIT_ATTRIBUTION,
  type MoveKind,
  type SectionRoute,
  type Track,
  type TripActivity,
  type TripDetail,
} from '@itinera/shared';
import { Button } from '../../../components/ui/Button';
import { useToast } from '../../../components/ui/Toast';
import { formatDayShort, formatDistance, formatDuration } from '../../../lib/format';
import { routeQueryOptions, useConfig } from '../../../lib/queries';
import { todayIn } from '../../../lib/sections';
import { simplifyPath } from '../imports/common';
import { parseGpx } from '../imports/gpx';
import { WAY_SOURCE_LABEL } from '../LegWay';
import { LineBadge } from '../LineBadge';
import { useTripUi } from '../TripUi';
import type { TripActions } from '../useTripActions';
import { DayNumbersDialog } from './DayNumbersDialog';
import {
  ACTIVITY_INFO,
  MOVE_GROUP_INFO,
  STEPS_PER_KM,
  tripExperiences,
  tripMovement,
  tripPlaces,
  tripRhythm,
  type DayMovement,
  type DayRhythm,
  type Movement,
} from './insights';
import { Bar, BarRow, Block, ROW_GRID, Tile } from './parts';

const count = (n: number) => n.toLocaleString('de-DE');

/** Lines listed per trip; the rest are short rides. */
const LINES_SHOWN = 12;

/** "07:10", past midnight "00:40 (+1)". */
export function clock(minutes: number): string {
  const day = Math.floor(minutes / 1440);
  const inDay = minutes - day * 1440;
  const text = `${String(Math.floor(inDay / 60)).padStart(2, '0')}:${String(inDay % 60).padStart(2, '0')}`;
  return day === 0 ? text : `${text} (${day > 0 ? '+' : '−'}${Math.abs(day)})`;
}

export const KIND_LABEL: Record<MoveKind, string> = {
  walk: 'Zu Fuß',
  run: 'Laufen',
  bicycle: 'Fahrrad',
  car: 'Auto',
  bus: 'Bus',
  train: 'Zug',
  subway: 'U-Bahn',
  tram: 'Straßenbahn',
  ferry: 'Fähre',
  flight: 'Flug',
  transit: 'ÖPNV',
  other: 'Sonstiges',
};

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-12">
      <h3 id={id} className="text-xl font-extrabold">
        {title}
      </h3>
      {children}
    </section>
  );
}

// -------------------------------------------------------------- movement

/** A day's distance by group: one segment per group in its colour, 2 px apart, against the longest day. */
function StackedBar({ day, max }: { day: DayMovement; max: number }) {
  return (
    <span className="flex h-2.5 gap-[2px]" aria-hidden style={{ width: `${max > 0 ? (day.meters / max) * 100 : 0}%` }}>
      {day.byGroup.map(({ group, meters }, i) => (
        <span
          key={group}
          className={clsx('h-full min-w-[2px]', i === day.byGroup.length - 1 && 'rounded-r')}
          style={{ flexGrow: meters, backgroundColor: MOVE_GROUP_INFO[group].color }}
        />
      ))}
    </span>
  );
}

/** Adds a way to a day: from a GPX file or drawn on the map, travelled by the kind chosen. */
function AddDayWay({ trip, date, label, actions }: { trip: TripDetail; date: string; label: string; actions: TripActions }) {
  const ui = useTripUi();
  const toast = useToast();
  const config = useConfig();
  const file = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<MoveKind>('walk');
  const load = async (picked: File) => {
    try {
      const ways = parseGpx(await picked.text(), trip.timeZone).filter((w) => w.points.length >= 2);
      if (ways.length === 0) throw new Error('Die GPX-Datei enthält keinen Weg');
      for (const way of ways) {
        await actions.createTrack({
          date,
          kind,
          source: 'gpx',
          name: way.name || picked.name.replace(/\.gpx$/i, ''),
          polyline: encodePolyline(simplifyPath(way.points)),
          distanceMeters: Math.round(way.distanceMeters),
          durationSeconds: way.durationSeconds,
          startAt: way.startAt,
          endAt: way.endAt,
        });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Die GPX-Datei konnte nicht gelesen werden');
    }
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <label className="inline-flex items-center gap-1.5">
        <span>Weg hinzufügen:</span>
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as MoveKind)}
          className="rounded-md border border-gray-200 bg-white px-1.5 py-0.5 text-xs text-ink"
          aria-label="Verkehrsmittel des neuen Wegs"
        >
          {MOVE_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <Button size="sm" variant="secondary" onClick={() => file.current?.click()}>
        <FileUp className="h-3.5 w-3.5" aria-hidden /> GPX laden
      </Button>
      {config.data?.mapsApiKey && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => ui.setDrawing({ label: `${KIND_LABEL[kind]} am ${label}`, kind, date })}
        >
          <PenLine className="h-3.5 w-3.5" aria-hidden /> Zeichnen
        </Button>
      )}
      <input
        ref={file}
        type="file"
        accept=".gpx,application/gpx+xml"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = '';
          if (picked) void load(picked);
        }}
      />
    </div>
  );
}

function DayWays({ ways, actions }: { ways: Track[]; actions: TripActions }) {
  if (ways.length === 0) return null;
  return (
    <ul className="mt-1">
      {ways.map((way) => (
        <li key={way.id} className="flex items-center justify-between gap-3 py-0.5">
          <span className="truncate">
            {KIND_LABEL[way.kind]}
            {way.name && ` · ${way.name}`} · {WAY_SOURCE_LABEL[way.source]}
          </span>
          <span className="flex items-center gap-1 tabular-nums">
            {formatDistance(way.distanceMeters)}
            <button
              onClick={() => void actions.deleteTrack(way.id)}
              aria-label={`Weg ${way.name || KIND_LABEL[way.kind]} entfernen`}
              className="rounded p-0.5 hover:bg-gray-100 hover:text-ink"
            >
              <Trash2 className="h-3 w-3" aria-hidden />
            </button>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The days' legs as the routes have them, and how far each day went (shared by the sections). */
export function useMovement(trip: TripDetail, activity: TripActivity | undefined): Movement {
  const days = trip.sections.filter((s) => s.type === 'day');
  const results = useQueries({ queries: days.map((section) => routeQueryOptions(trip, section)) });
  const routes = new Map<string, SectionRoute | undefined>();
  days.forEach((section, i) => routes.set(section.id, results[i]?.data));
  return tripMovement(trip, activity, routes);
}

/** How far each day went and by what; the trip's distance per means of travel. */
export function MovementSection({
  trip,
  activity,
  movement,
  actions,
}: {
  trip: TripDetail;
  activity: TripActivity | undefined;
  movement: Movement;
  actions: TripActions;
}) {
  const dayMax = Math.max(0, ...movement.days.map((d) => d.meters));
  const groupMax = Math.max(0, ...movement.totals.map((t) => t.meters));

  return (
    <Section id="stats-movement" title="Unterwegs">
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Tile
          label="Zurückgelegt"
          value={formatDistance(movement.meters)}
          detail={movement.flightMeters > 0 ? `ohne Flüge (${formatDistance(movement.flightMeters)})` : undefined}
        />
        {movement.days.length > 0 && (
          <Tile
            label="Pro Reisetag"
            value={formatDistance(movement.meters / movement.days.length)}
            detail={`Ø über ${movement.days.length} ${movement.days.length === 1 ? 'Tag' : 'Tage'}`}
          />
        )}
        <Tile
          label="Quelle"
          value={
            movement.recordedDays > 0
              ? `${movement.recordedDays} ${movement.recordedDays === 1 ? 'Tag' : 'Tage'} aufgezeichnet`
              : 'Plan'
          }
          detail={movement.recordedDays > 0 ? 'Zeitachse, sonst Plan' : 'Strecken des Plans'}
        />
      </div>

      {movement.totals.length > 0 && (
        <Block title="Nach Verkehrsmittel">
          <ul>
            {movement.totals.map(({ group, meters }) => (
              <BarRow
                key={group}
                label={MOVE_GROUP_INFO[group].label}
                amount={meters}
                max={groupMax}
                value={formatDistance(meters)}
                marker={
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: MOVE_GROUP_INFO[group].color }}
                    aria-hidden
                  />
                }
              />
            ))}
          </ul>
        </Block>
      )}

      {movement.byLine.length > 0 && (
        <Block
          title="Je Linie"
          note={`Bahnfahrten in Tokio, Kansai und mit dem Shinkansen: aus der Zeitachse den Linien zugeordnet (Zeitachsen von vor dieser Funktion erst nach erneutem Import), sonst die geplanten Verbindungen. Bahnnetz ${TRANSIT_ATTRIBUTION}.`}
        >
          <ul>
            {movement.byLine.slice(0, LINES_SHOWN).map((line) => (
              <BarRow
                key={line.key}
                label={line.name}
                amount={line.meters}
                max={movement.byLine[0]!.meters}
                value={formatDistance(line.meters)}
                hint={line.operator ?? undefined}
                marker={
                  line.ref ? (
                    <span aria-hidden>
                      <LineBadge line={line} />
                    </span>
                  ) : (
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border border-gray-300"
                      style={{ backgroundColor: line.color ?? 'transparent' }}
                      aria-hidden
                    />
                  )
                }
              />
            ))}
          </ul>
        </Block>
      )}

      <Block
        title="Je Tag"
        note="Flüge zählen nicht mit. Tage mit Google-Maps-Zeitachse zählen nur die aufgezeichneten Wege, die anderen die Strecken des Plans (mit eigenen Wegen) und hinzugefügte Wege (GPX, gezeichnet). Ein Tag öffnet sich zum Aufschlüsseln und für eigene Wege."
      >
        <ul>
          {movement.days.map((day) => {
            const ways = (activity?.tracks ?? []).filter((t) => t.date === day.date && t.source !== 'timeline');
            const label = `Tag ${day.dayNumber} · ${formatDayShort(day.date)}`;
            return (
              <BarRow
                key={day.section.id}
                label={label}
                amount={day.meters}
                max={dayMax}
                value={day.loading ? '…' : formatDistance(day.meters)}
                bar={<StackedBar day={day} max={dayMax} />}
                details={day.byGroup.map(({ group, meters }) => ({
                  key: group,
                  title: `${MOVE_GROUP_INFO[group].label}${day.source === 'recorded' ? ' (aufgezeichnet)' : ''}`,
                  value: formatDistance(meters),
                }))}
              >
                <DayWays ways={ways} actions={actions} />
                <AddDayWay trip={trip} date={day.date} label={formatDayShort(day.date)} actions={actions} />
              </BarRow>
            );
          })}
        </ul>
      </Block>
    </Section>
  );
}

// ------------------------------------------------------------ day numbers

/** 04:00 to 04:00: a day's band, with nights out past midnight still on it. */
const AXIS_START = 4 * 60;
const AXIS_SPAN = 24 * 60;
const axis = (minutes: number) => Math.min(100, Math.max(0, ((minutes - AXIS_START) / AXIS_SPAN) * 100));

function RhythmBand({ day }: { day: DayRhythm }) {
  if (day.start === null || day.end === null || day.end <= day.start) return <span aria-hidden />;
  return (
    <span className="relative h-2.5 rounded-sm bg-gray-100" aria-hidden>
      <span
        className="absolute inset-y-0 rounded-sm bg-brand-500"
        style={{ left: `${axis(day.start)}%`, width: `${Math.max(0.5, axis(day.end) - axis(day.start))}%` }}
      />
    </span>
  );
}

const SOURCE_NOTE = { sleep: 'Schlafdaten', recorded: 'Zeitachse', plan: 'Plan' } as const;

/** Steps per day, and when the days began and ended (and the nights after them). */
export function DaySection({
  trip,
  activity,
  movement,
  actions,
}: {
  trip: TripDetail;
  activity: TripActivity | undefined;
  movement: Movement;
  actions: TripActions;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const days = trip.sections.filter((s) => s.type === 'day');
  const rhythm = tripRhythm(trip, activity);
  const stepsMax = Math.max(0, ...movement.days.map((d) => d.steps ?? 0));
  const counted = movement.days.filter((d) => d.steps !== null && !d.stepsEstimated);
  const totalSteps = movement.days.reduce((sum, d) => sum + (d.steps ?? 0), 0);
  const nights = rhythm.filter((d) => d.sleepMinutes !== null);
  const editedDay = editing ? trip.sections.find((s) => s.id === editing) : undefined;

  return (
    <Section id="stats-days" title="Tageswerte">
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Tile
          label="Schritte"
          value={totalSteps > 0 ? count(totalSteps) : '–'}
          detail={
            counted.length === movement.days.length
              ? 'gezählt'
              : counted.length > 0
                ? `${counted.length} Tage gezählt, Rest geschätzt`
                : 'geschätzt aus den Fußwegen'
          }
        />
        {totalSteps > 0 && (
          <Tile label="Pro Tag" value={count(Math.round(totalSteps / Math.max(1, movement.days.length)))} detail="Ø Schritte" />
        )}
        {nights.length > 0 && (
          <Tile
            label="Schlaf"
            value={formatDuration((nights.reduce((sum, d) => sum + d.sleepMinutes!, 0) / nights.length) * 60)}
            detail={`Ø über ${nights.length} ${nights.length === 1 ? 'Nacht' : 'Nächte'}`}
          />
        )}
      </div>

      <Block
        title="Schritte je Tag"
        note={`Ohne Schrittzähler (Import oder eingetragen) geschätzt: etwa ${count(STEPS_PER_KM)} Schritte je Kilometer zu Fuß.`}
      >
        <ul>
          {movement.days.map((day) => (
            <BarRow
              key={day.section.id}
              label={`Tag ${day.dayNumber} · ${formatDayShort(day.date)}`}
              amount={day.steps ?? 0}
              max={stepsMax}
              value={day.steps === null ? '–' : `${day.stepsEstimated ? 'ca. ' : ''}${count(day.steps)}`}
              hint={day.measuredMeters !== null ? `Gemessen: ${formatDistance(day.measuredMeters)}` : undefined}
            />
          ))}
        </ul>
      </Block>

      <Block
        title="Tagesrhythmus"
        note="Aufstehen und Schlafengehen aus Schlafdaten, sonst die erste und letzte aufgezeichnete Bewegung, sonst die Zeiten des Plans. Das Band reicht von 4 bis 4 Uhr."
      >
        <div className={clsx(ROW_GRID, 'px-1 pb-1 text-[11px] text-ink-muted')} aria-hidden>
          <span />
          <span className="flex justify-between">
            <span>4</span>
            <span>10</span>
            <span>16</span>
            <span>22</span>
            <span>4</span>
          </span>
          <span className="w-8" />
        </div>
        <ul>
          {rhythm.map((day) => {
            const section = days[day.dayNumber - 1]!;
            const span =
              day.start !== null && day.end !== null
                ? `${clock(day.start)}–${clock(day.end)}`
                : day.start !== null
                  ? `ab ${clock(day.start)}`
                  : '–';
            const sources = [...new Set([day.startSource, day.endSource].filter(Boolean))].map((s) => SOURCE_NOTE[s!]).join(', ');
            return (
              <li key={day.date} className={clsx(ROW_GRID, 'rounded-md px-1 py-1 text-sm hover:bg-gray-50')}>
                <span className="truncate">{`Tag ${day.dayNumber} · ${formatDayShort(day.date)}`}</span>
                <RhythmBand day={day} />
                <span className="flex items-center justify-end gap-1 tabular-nums">
                  <span className="text-right">
                    <span className="block font-semibold">{span}</span>
                    {(day.sleepMinutes !== null || sources) && (
                      <span className="block text-[11px] text-ink-muted">
                        {day.sleepMinutes !== null && `${formatDuration(day.sleepMinutes * 60)} Schlaf`}
                        {day.sleepMinutes !== null && sources && ' · '}
                        {sources}
                      </span>
                    )}
                  </span>
                  <button
                    onClick={() => setEditing(section.id)}
                    aria-label={`Werte von Tag ${day.dayNumber} eintragen`}
                    className="rounded p-1 text-ink-muted hover:bg-gray-100 hover:text-ink"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      </Block>
      {editedDay?.date && (
        <DayNumbersDialog
          trip={trip}
          actions={actions}
          date={editedDay.date}
          dayNumber={days.indexOf(editedDay) + 1}
          onClose={() => setEditing(null)}
        />
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ places

export function PlacesSection({ trip, activity }: { trip: TripDetail; activity: TripActivity | undefined }) {
  const places = useMemo(() => tripPlaces(trip, activity, todayIn(trip.timeZone)), [trip, activity]);
  const timeMax = Math.max(0, ...places.timeByActivity.map((t) => t.minutes));
  const foodMax = Math.max(0, ...places.cuisines.map((c) => c.count));
  return (
    <Section id="stats-places" title="Orte & Zeit">
      <div className="mt-4 grid grid-cols-2 gap-3">
        <Tile
          label={places.visitedSource === 'recorded' ? 'Besuchte Orte' : 'Besuchte Orte (Plan)'}
          value={count(places.visited)}
          detail={places.visitedSource === 'recorded' ? 'Aufenthalte der Zeitachse' : 'geplante Orte bis heute'}
        />
        <Tile
          label="Längster Aufenthalt"
          value={places.longest ? formatDuration(places.longest.minutes * 60) : '–'}
          detail={
            places.longest
              ? `${places.longest.name} · ${formatDayShort(places.longest.date)}`
              : 'braucht Zeiten im Plan oder die Zeitachse'
          }
        />
      </div>
      {places.timeByActivity.length > 0 && (
        <Block
          title="Zeit je Aktivität"
          note={
            places.visitedSource === 'recorded'
              ? 'Aus den Aufenthalten der Zeitachse; Aufenthalte, die keinem Ort des Plans zugeordnet sind, zählen als Sonstiges.'
              : 'Aus den geplanten Zeiten (von–bis) der Orte.'
          }
        >
          <ul>
            {places.timeByActivity.map(({ group, minutes }) => (
              <BarRow
                key={group}
                label={ACTIVITY_INFO[group].label}
                amount={minutes}
                max={timeMax}
                value={formatDuration(minutes * 60)}
              />
            ))}
          </ul>
        </Block>
      )}
      {places.cuisines.length > 0 && (
        <Block
          title="Essen je Art"
          note="Restaurants, Cafés und Imbisse des Plans nach ihrer Google-Kategorie, jeder Ort einmal."
        >
          <ul>
            {places.cuisines.map((c) => (
              <BarRow key={c.name} label={c.name} amount={c.count} max={foodMax} value={count(c.count)} />
            ))}
          </ul>
        </Block>
      )}
    </Section>
  );
}

// ------------------------------------------------------------- experiences

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex" role="img" aria-label={`${value} von 5 Sternen`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={clsx('h-3.5 w-3.5', n <= value ? 'fill-brand-500 text-brand-500' : 'text-gray-300')}
          aria-hidden
        />
      ))}
    </span>
  );
}

export function ExperienceSection({ trip }: { trip: TripDetail }) {
  const experiences = useMemo(() => tripExperiences(trip), [trip]);
  return (
    <Section id="stats-experiences" title="Erlebnisse">
      {experiences.rated === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-gray-200 p-6 text-center text-sm text-ink-muted">
          Noch nichts bewertet. Orte vergangener Tage bekommen im Plan Sterne (1–5); hier steht dann, was sich gelohnt hat.
        </p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Tile label="Bewertete Orte" value={count(experiences.rated)} />
            <Tile label="Durchschnitt" value={`${experiences.average!.toLocaleString('de-DE')} ★`} detail="von 5 Sternen" />
          </div>
          <Block title="Je Aktivität">
            <ul>
              {experiences.byActivity.map(({ group, average, count: n }) => (
                <li key={group} className={clsx(ROW_GRID, 'rounded-md px-1 py-1 text-sm hover:bg-gray-50')}>
                  <span className="truncate">{ACTIVITY_INFO[group].label}</span>
                  <Bar amount={average} max={5} />
                  <span className="text-right font-semibold tabular-nums">
                    {average.toLocaleString('de-DE')} ★ <span className="font-normal text-ink-muted">({n})</span>
                  </span>
                </li>
              ))}
            </ul>
          </Block>
          <Block title="Am besten bewertet">
            <ul>
              {experiences.best.map(({ item, rating }) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-md px-1 py-1 text-sm hover:bg-gray-50"
                >
                  <span className="truncate">{item.place.name}</span>
                  <Stars value={rating} />
                </li>
              ))}
            </ul>
          </Block>
        </>
      )}
    </Section>
  );
}
