import { Flag } from 'lucide-react';
import clsx from 'clsx';
import { dayGroups, type TripDetail } from '@itinera/shared';
import { formatDayShort } from '../../../lib/format';
import { dayIndex, sectionColor, stageSummary } from '../../../lib/sections';
import { DayRail, DayTitle, PlaceRow } from '../timeline/TimelineView';
import { useTripUi } from '../TripUi';
import { filterDays, missingLabel, PLACE_FILTER_WORDS, PLACE_FILTERS, type FilteredDay, type PlaceFilter } from './placeFilters';

const dayAnchor = (dayId: string) => `filter-day-${dayId}`;

/** One day with the places that pass, or what it is missing while a filter is on. */
function FilteredDayBlock({
  trip,
  entry,
  inStage,
  filters,
}: {
  trip: TripDetail;
  entry: FilteredDay;
  inStage: boolean;
  filters: ReadonlySet<PlaceFilter>;
}) {
  const { day, places } = entry;
  const color = sectionColor(trip, day);
  const headingId = dayAnchor(day.id);
  return (
    <section aria-labelledby={headingId} className="scroll-mt-4 border-b border-gray-100 py-4">
      <DayTitle trip={trip} day={day} id={headingId} as={inStage ? 'h4' : 'h3'} />
      {places.length === 0 ? (
        <p
          className={clsx(
            'mt-2 rounded-xl border border-dashed px-4 py-2 text-sm',
            filters.size > 0 ? 'border-amber-300 bg-amber-50/60 font-semibold text-amber-800' : 'border-gray-200 text-ink-muted',
          )}
        >
          {filters.size > 0 ? missingLabel(filters) : 'Noch keine Station.'}
        </p>
      ) : (
        <ol aria-label={`Stationen Tag ${dayIndex(trip, day) + 1}`} className="relative mt-2 space-y-1.5">
          <DayRail color={color} />
          {places.map((place) => (
            <PlaceRow key={place.item.id} trip={trip} dayId={day.id} entry={place} color={color} />
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * The trip's days with only the places of the chosen kinds, e.g. to see whether every day has a
 * restaurant: the days without one stand out and are counted above. The map shows the same places.
 */
export function FilterView({ trip }: { trip: TripDetail }) {
  const ui = useTripUi();
  const filters = ui.placeFilters;
  const days = filterDays(trip, filters);
  const byId = new Map(days.map((entry) => [entry.day.id, entry]));
  const matched = days.filter((d) => d.places.length > 0);
  const gaps = days.filter((d) => d.places.length === 0);
  const placeCount = matched.reduce((sum, d) => sum + d.places.length, 0);
  const toggle = (filter: PlaceFilter) => {
    const next = new Set(filters);
    if (next.has(filter)) next.delete(filter);
    else next.add(filter);
    ui.setPlaceFilters(next);
  };
  const goTo = (dayId: string) =>
    document.getElementById(dayAnchor(dayId))?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="px-4 py-6 pb-28 sm:px-6">
      <h2 className="text-3xl font-extrabold">Filter</h2>
      <div role="group" aria-label="Stationen filtern" className="mt-3 flex flex-wrap gap-2">
        {PLACE_FILTERS.map((filter) => (
          <button
            key={filter}
            type="button"
            aria-pressed={filters.has(filter)}
            onClick={() => toggle(filter)}
            className={clsx(
              'rounded-full border px-3 py-1.5 text-sm font-semibold',
              filters.has(filter)
                ? 'border-ink bg-ink text-white'
                : 'border-gray-200 text-ink-muted hover:bg-gray-100 hover:text-ink',
            )}
          >
            {PLACE_FILTER_WORDS[filter].label}
          </button>
        ))}
        {filters.size > 0 && (
          <button
            type="button"
            onClick={() => ui.setPlaceFilters(new Set())}
            className="px-2 text-sm font-semibold text-brand-600 hover:underline"
          >
            Alle zeigen
          </button>
        )}
      </div>

      <div className="mt-4 rounded-xl bg-gray-50 px-4 py-3 text-sm" role="status">
        <p className="font-semibold">
          {placeCount === 1 ? '1 Station' : `${placeCount} Stationen`} an {matched.length} von {days.length}{' '}
          {days.length === 1 ? 'Tag' : 'Tagen'}
        </p>
        {filters.size > 0 && gaps.length > 0 && (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted">
            <span>{missingLabel(filters)}:</span>
            {gaps.map(({ day }) => (
              <button
                key={day.id}
                type="button"
                onClick={() => goTo(day.id)}
                className="font-semibold text-amber-800 hover:underline"
              >
                Tag {dayIndex(trip, day) + 1} ({formatDayShort(day.date)})
              </button>
            ))}
          </p>
        )}
      </div>

      {dayGroups(trip.sections).map(({ stage, days: stageDays }) => {
        const blocks = stageDays.flatMap((day) => {
          const entry = byId.get(day.id);
          return entry ? [<FilteredDayBlock key={day.id} trip={trip} entry={entry} inStage={!!stage} filters={filters} />] : [];
        });
        if (!stage) return blocks;
        return (
          <section key={stage.id} aria-labelledby={`filter-stage-${stage.id}`} className="mt-6">
            <h3 id={`filter-stage-${stage.id}`} className="flex items-center gap-2 text-xl font-extrabold">
              <Flag className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
              {stage.title}
            </h3>
            <p className="text-xs text-ink-muted">{stageSummary(stage)}</p>
            {blocks}
          </section>
        );
      })}
    </div>
  );
}
