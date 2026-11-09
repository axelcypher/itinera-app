import { useMemo, useState } from 'react';
import { Flag, Upload } from 'lucide-react';
import clsx from 'clsx';
import type { TripDetail } from '@itinera/shared';
import { formatDayShort, formatMoney } from '../../../lib/format';
import { Button } from '../../../components/ui/Button';
import { CATEGORY_INFO } from '../budget';
import type { TripActions } from '../useTripActions';
import { useTripActivity } from '../../../lib/queries';
import { DaySection, ExperienceSection, MovementSection, PlacesSection, useMovement } from './ActivitySections';
import { ImportDialog } from './ImportDialog';
import { Block, BarRow, ROW_GRID, StatsSection, Tile } from './parts';
import { tripSpending } from './spending';
import { WeatherSection } from './WeatherSection';

/** Places listed before "Alle anzeigen". */
const TOP_PLACES = 10;

/** The trip's spending: by day (grouped by stage), by category and by place, with the own parts of shared costs. */
export function SpendingSection({ trip }: { trip: TripDetail }) {
  const [allPlaces, setAllPlaces] = useState(false);
  const spending = useMemo(() => tripSpending(trip), [trip]);
  const { currency } = trip;
  const money = (amount: number) => formatMoney(amount, currency);
  const dayMax = Math.max(0, ...spending.days.map((d) => d.amount));
  const priciest = spending.days.reduce<(typeof spending.days)[number] | null>(
    (top, day) => (day.amount > (top?.amount ?? 0) ? day : top),
    null,
  );
  const categoryMax = Math.max(0, ...spending.byCategory.map((c) => c.amount));
  const places = allPlaces ? spending.byPlace : spending.byPlace.slice(0, TOP_PLACES);
  const placeMax = Math.max(0, ...spending.byPlace.map((p) => p.amount));
  const left = [
    spending.undated > 0 && `${money(spending.undated)} ohne Datum`,
    spending.outside > 0 && `${money(spending.outside)} außerhalb der Reisetage`,
  ]
    .filter(Boolean)
    .join(' und ');

  return (
    <StatsSection id="stats-spending" title="Ausgaben">
      {spending.lineCount === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-gray-200 p-6 text-center text-sm text-ink-muted">
          Noch keine Ausgaben. Sobald Ausgaben oder Kosten von Reservierungen eingetragen sind, stehen sie hier nach Tag,
          Kategorie und Ort.
        </p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Tile label={spending.shared ? 'Ausgegeben (dein Anteil)' : 'Ausgegeben'} value={money(spending.total)} />
            {spending.days.length > 0 && (
              <Tile
                label="Pro Reisetag"
                value={money(spending.dayAverage)}
                detail={`Ø über ${spending.days.length} ${spending.days.length === 1 ? 'Tag' : 'Tage'}${left ? ', nur Tagesbeträge' : ''}`}
              />
            )}
            {priciest && (
              <Tile
                label="Teuerster Tag"
                value={money(priciest.amount)}
                detail={`Tag ${priciest.dayNumber} · ${formatDayShort(priciest.date)}`}
              />
            )}
          </div>

          <Block title="Je Tag" note={`Unterkünfte zählen anteilig je Nacht.${left ? ` Auf keinen Tag fallen ${left}.` : ''}`}>
            {spending.stages.map((group) => (
              <div key={group.stage?.id ?? 'before'} className="mb-2">
                {group.stage && (
                  <div className={clsx(ROW_GRID, 'px-1 pb-1 pt-2 text-xs font-bold uppercase tracking-wide')}>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Flag className="h-3 w-3 shrink-0 text-ink-muted" aria-hidden />
                      <span className="truncate">{group.stage.title}</span>
                    </span>
                    <span />
                    <span className="pr-[1.125rem] text-right tabular-nums">{money(group.amount)}</span>
                  </div>
                )}
                <ul>
                  {group.days.map((day) => (
                    <BarRow
                      key={day.section.id}
                      label={`Tag ${day.dayNumber} · ${formatDayShort(day.date)}`}
                      amount={day.amount}
                      max={dayMax}
                      value={money(day.amount)}
                      details={day.lines.map((line) => ({ key: line.key, title: line.title, value: money(line.amount) }))}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </Block>

          <Block title="Je Kategorie">
            <ul>
              {spending.byCategory.map((c) => (
                <BarRow
                  key={c.category}
                  label={CATEGORY_INFO[c.category].label}
                  amount={c.amount}
                  max={categoryMax}
                  value={money(c.amount)}
                  marker={
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: CATEGORY_INFO[c.category].color }}
                      aria-hidden
                    />
                  }
                />
              ))}
            </ul>
          </Block>

          <Block
            title="Je Ort"
            note={
              spending.unplaced > 0
                ? `${money(spending.unplaced)} ohne Ort. Ausgaben zählen hier, wenn sie an einem Ort des Plans hinzugefügt wurden; Reservierungen mit ihrem Ort.`
                : null
            }
          >
            {spending.byPlace.length === 0 ? (
              <p className="text-sm text-ink-muted">Noch keine Ausgabe mit Ort.</p>
            ) : (
              <>
                <ul id="stats-spending-places">
                  {places.map((p) => (
                    <BarRow
                      key={p.key}
                      label={p.name}
                      amount={p.amount}
                      max={placeMax}
                      value={money(p.amount)}
                      hint={p.count > 1 ? `${p.count} Ausgaben` : undefined}
                    />
                  ))}
                </ul>
                {spending.byPlace.length > TOP_PLACES && (
                  <button
                    onClick={() => setAllPlaces((v) => !v)}
                    aria-expanded={allPlaces}
                    aria-controls="stats-spending-places"
                    className="mt-2 text-sm font-semibold text-brand-700 hover:underline"
                  >
                    {allPlaces ? 'Weniger anzeigen' : `Alle ${spending.byPlace.length} Orte anzeigen`}
                  </button>
                )}
              </>
            )}
          </Block>
        </>
      )}
    </StatsSection>
  );
}

/**
 * The trip in numbers, one section per subject: spending, movement, the days' numbers, places and
 * time, how it was, and the weather. Imports (Samsung Health, Google Fit, Google Maps Timeline) start here.
 */
export function StatisticsView({ trip, actions }: { trip: TripDetail; actions: TripActions }) {
  const [importing, setImporting] = useState(false);
  const activity = useTripActivity(trip.id).data;
  const movement = useMovement(trip, activity);
  return (
    <div className="px-4 py-6 pb-28 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-3xl font-extrabold">Statistik</h2>
        <Button size="sm" variant="secondary" onClick={() => setImporting(true)}>
          <Upload className="h-4 w-4" aria-hidden /> Daten importieren
        </Button>
      </div>
      {/* The categories among themselves, so the first one sits closer to the heading (first:mt-6). */}
      <div>
        <SpendingSection trip={trip} />
        <MovementSection trip={trip} activity={activity} movement={movement} actions={actions} />
        <DaySection trip={trip} activity={activity} movement={movement} actions={actions} />
        <PlacesSection trip={trip} activity={activity} />
        <ExperienceSection trip={trip} />
        <WeatherSection trip={trip} />
      </div>
      {importing && <ImportDialog trip={trip} activity={activity} actions={actions} onClose={() => setImporting(false)} />}
    </div>
  );
}
