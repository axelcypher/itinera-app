import { useCallback, useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { useMap } from '@vis.gl/react-google-maps';
import { ChartColumn, Loader2 } from 'lucide-react';
import clsx from 'clsx';
import { heatForDay, type TripDetail } from '@itinera/shared';
import { useToast } from '../../../components/ui/Toast';
import { api, errorMessage } from '../../../lib/api';
import { readSetting, writeSetting } from '../../../lib/browser';
import { keys, routeQueryOptions } from '../../../lib/queries';
import { useTripUi } from '../TripUi';
import type { Heatmap } from './deckHeatmap';
import { heatCaption, statCards, type StatCard } from './tripStats';

const STATS_SETTING = 'itinera.map.stats';

/** Whether the map shows its statistics; remembered in this browser. */
export function useStatsOpen(): [boolean, () => void] {
  const [open, setOpen] = useState(() => readSetting(STATS_SETTING) === '1');
  const toggle = useCallback(
    () =>
      setOpen((current) => {
        writeSetting(STATS_SETTING, current ? '0' : '1');
        return !current;
      }),
    [],
  );
  return [open, toggle];
}

/**
 * The heat points and photo numbers. Asked for again after every change of the trip (the plan's places
 * are the fallback heat); the server keeps the album itself cached, and the old answer shows meanwhile.
 */
const useTripStats = (trip: TripDetail) =>
  useQuery({
    queryKey: keys.tripStats(trip.id, trip.updatedAt),
    queryFn: () => api.tripStats(trip.id),
    staleTime: 5 * 60 * 1000,
    placeholderData: keepPreviousData,
  });

export function StatsToggle({ open, onToggle, className }: { open: boolean; onToggle: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={open}
      title={open ? 'Statistiken und Heatmap ausblenden' : 'Statistiken und Heatmap zeigen'}
      className={clsx(
        'absolute z-10 flex h-10 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold shadow-card transition-colors',
        open ? 'bg-ink text-white' : 'bg-white text-ink hover:bg-gray-50',
        className,
      )}
    >
      <ChartColumn className="h-4 w-4" aria-hidden />
      Statistiken
    </button>
  );
}

/**
 * The heatmap layer, inside the map. deck.gl is loaded the first time it is shown. The map's view is
 * left alone: the heat never refits it, so a photo taken on a stopover does not zoom out to the world.
 */
export function TripHeatmap({ trip }: { trip: TripDetail }) {
  const map = useMap();
  const toast = useToast();
  const { mapSectionId } = useTripUi();
  const stats = useTripStats(trip);
  const [heatmap, setHeatmap] = useState<Heatmap | null>(null);
  // The map's day filter shows that day's heat: photos by the day their camera recorded.
  const date = trip.sections.find((s) => s.id === mapSectionId)?.date ?? null;
  const points = useMemo(() => (stats.data ? heatForDay(stats.data.heat, date) : []), [stats.data, date]);

  useEffect(() => {
    if (!map) return;
    let created: Heatmap | null = null;
    let cancelled = false;
    import('./deckHeatmap')
      .then(({ createHeatmap }) => {
        if (cancelled) return;
        created = createHeatmap(map);
        setHeatmap(created);
      })
      .catch(() => {
        if (!cancelled) toast.error('Die Heatmap konnte nicht geladen werden');
      });
    return () => {
      cancelled = true;
      created?.destroy();
      setHeatmap(null);
    };
  }, [map, toast]);

  useEffect(() => heatmap?.setPoints(points), [heatmap, points]);
  return null;
}

function Card({ card }: { card: StatCard }) {
  return (
    <li className="w-40 shrink-0 rounded-xl bg-white/95 px-3 py-2 shadow-card map-wide:w-auto">
      <div className="truncate text-xl font-extrabold leading-tight">{card.value}</div>
      <div className="text-xs font-semibold text-ink-muted">{card.label}</div>
      {card.detail && <div className="mt-0.5 line-clamp-2 text-xs text-ink-soft">{card.detail}</div>}
      {card.breakdown && (
        <dl className="mt-1 space-y-0.5 text-xs text-ink-soft">
          {card.breakdown.map((row) => (
            <div key={row.label} className="flex justify-between gap-2">
              <dt>{row.label}</dt>
              <dd className="font-semibold text-ink-muted">{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}

/**
 * The numbers along the map's edge: a column on the right where the map is wide, a strip of cards
 * under the day chips where it is narrow (a phone), so most of the map stays visible either way.
 */
export function StatsPanel({ trip }: { trip: TripDetail }) {
  const stats = useTripStats(trip);
  const days = trip.sections.filter((s) => s.type === 'day');
  // The same queries the map draws its lines from: answered from the cache, no extra route requests.
  const routes = useQueries({ queries: days.map((section) => routeQueryOptions(trip.id, section)) });
  const legs = new Map(days.map((d, i) => [d.id, routes[i]?.isPlaceholderData ? undefined : routes[i]?.data?.segments]));
  const cards = statCards({ trip, stats: stats.data, routes: legs });

  const caption = stats.data
    ? heatCaption(stats.data)
    : stats.isError
      ? `Heatmap nicht verfügbar: ${errorMessage(stats.error)}`
      : null;
  return (
    // A container for the width query: the map's width decides, not the window's (the plan sits beside it).
    <div className="pointer-events-none absolute inset-0 z-10" style={{ containerType: 'inline-size' }}>
      <section
        aria-label="Statistiken"
        className="pointer-events-auto absolute inset-x-0 top-[6.75rem] px-3 map-wide:bottom-3 map-wide:left-auto map-wide:right-3 map-wide:flex map-wide:w-60 map-wide:flex-col map-wide:px-0"
      >
        <p className="mb-1.5 inline-flex max-w-full items-center gap-1.5 rounded-lg bg-white/90 px-2 py-1 text-[11px] text-ink-muted shadow-card">
          {caption ?? (
            <>
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Statistiken werden geladen …
            </>
          )}
        </p>
        <ul className="scrollbar-thin flex gap-2 overflow-x-auto pb-1 map-wide:min-h-0 map-wide:flex-col map-wide:overflow-y-auto map-wide:overflow-x-hidden">
          {cards.map((card) => (
            <Card key={card.id} card={card} />
          ))}
        </ul>
      </section>
    </div>
  );
}
