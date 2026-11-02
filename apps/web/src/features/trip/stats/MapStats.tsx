import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useMap } from '@vis.gl/react-google-maps';
import { ChartColumn, Loader2 } from 'lucide-react';
import clsx from 'clsx';
import { heatForDates, type TripDetail, type TripStage, type TripStats } from '@itinera/shared';
import { api, errorMessage } from '../../../lib/api';
import { readSetting, writeSetting } from '../../../lib/browser';
import { keys, routeQueryOptions, useConfig } from '../../../lib/queries';
import type { MapScope } from '../mapScope';
import type { Heatmap, HeatPoint } from './deckHeatmap';
import { heatCaption, statCards, tripHeat, type HeatSource, type StatCard } from './tripStats';

const STATS_SETTING = 'itinera.map.stats';

export interface MapStats {
  open: boolean;
  toggle: () => void;
  /** The heat to draw; null while the statistics are closed or the album's photos are still loading. */
  points: HeatPoint[] | null;
  source: HeatSource;
  dayFiltered: boolean;
  /** The stage the map shows alone: the cards count only its days. */
  stage: TripStage | null;
  /** The album's numbers; only asked for while open, for a trip with an album the user may read. */
  stats: UseQueryResult<TripStats>;
  /** The heatmap code could not be loaded (the last attempt failed). */
  heatFailed: boolean;
  onHeatStatus: (failed: boolean) => void;
}

/**
 * State of the map's statistics: open or not (remembered in this browser), the album's photo numbers
 * and the heat to draw for the map's filter (a day or a stage). Without located photos the heat comes from
 * the days' places, which the trip already has, so editing the plan never asks the server (or Immich) again.
 */
export function useMapStats(trip: TripDetail, scope: MapScope | null): MapStats {
  const [open, setOpen] = useState(() => readSetting(STATS_SETTING) === '1');
  const toggle = useCallback(() => {
    writeSetting(STATS_SETTING, open ? '0' : '1');
    setOpen(!open);
  }, [open]);
  const [heatFailed, setHeatFailed] = useState(false);
  const onHeatStatus = useCallback((failed: boolean) => setHeatFailed(failed), []);

  const albumId = useConfig().data?.photos ? trip.photoAlbumId : null;
  const stats = useQuery({
    queryKey: keys.tripStats(trip.id, albumId),
    queryFn: () => api.tripStats(trip.id),
    enabled: open && albumId !== null,
    // The server keeps the album's numbers for a while too; a new album id is a new key.
    staleTime: 5 * 60 * 1000,
  });
  // The map's filter shows the heat of its day or stage: photos by the day their camera recorded.
  const dates = scope?.dates ?? null;
  const heat = useMemo(() => tripHeat(trip.sections, stats.data), [trip.sections, stats.data]);
  const points = useMemo(() => heatForDates(heat.cells, dates), [heat.cells, dates]);
  const loading = albumId !== null && stats.isPending;
  return {
    open,
    toggle,
    points: open && !loading ? points : null,
    source: heat.source,
    dayFiltered: scope?.kind === 'day',
    stage: scope?.stage ?? null,
    stats,
    heatFailed,
    onHeatStatus,
  };
}

export function StatsToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={open}
      title={open ? 'Statistiken und Heatmap ausblenden' : 'Statistiken und Heatmap zeigen'}
      className={clsx(
        'flex h-10 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold shadow-card transition-colors',
        open ? 'bg-ink text-white' : 'bg-white text-ink hover:bg-gray-50',
      )}
    >
      <ChartColumn className="h-4 w-4" aria-hidden />
      Statistiken
    </button>
  );
}

/**
 * The heatmap layer, inside the statistics' map for as long as that map lives (it is kept, hidden,
 * while the planner's map is shown). deck.gl is loaded and its overlay created the first time there
 * is heat to draw; closing the statistics only empties the overlay, so toggling never stacks up WebGL
 * contexts. The map's view is left alone: the heat never refits it, so a photo taken on a stopover
 * does not zoom out to the world.
 */
export function TripHeatmap({ points, onStatus }: { points: HeatPoint[] | null; onStatus: (failed: boolean) => void }) {
  const map = useMap();
  const [overlay, setOverlay] = useState<{ map: google.maps.Map; heatmap: Heatmap } | null>(null);
  const heatmap = overlay && overlay.map === map ? overlay.heatmap : null;
  const wanted = points !== null;

  useEffect(() => {
    if (!map || !wanted || heatmap) return;
    let cancelled = false;
    // Each attempt (opening the statistics again) starts without the last failure.
    onStatus(false);
    import('./deckHeatmap')
      .then(({ createHeatmap }) => {
        if (!cancelled) setOverlay({ map, heatmap: createHeatmap(map) });
      })
      .catch(() => {
        // The caption says so and offers a reload (a toast action would also fire on Ctrl+Z).
        if (!cancelled) onStatus(true);
      });
    return () => {
      cancelled = true;
    };
  }, [map, wanted, heatmap, onStatus]);

  // Released when the map changes (a new overlay replaces it) or goes away.
  useEffect(() => () => overlay?.heatmap.destroy(), [overlay]);
  useEffect(() => heatmap?.setPoints(points ?? []), [heatmap, points]);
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
 * under the day chips where it is narrow (a phone, or the map beside the plan on a laptop), so most of
 * the map stays visible either way. Only the cards take clicks: the map keeps working around them,
 * and the column ends above Google's zoom buttons in the bottom right corner.
 */
export function StatsPanel({ trip, stats }: { trip: TripDetail; stats: MapStats }) {
  const days = trip.sections.filter((s) => s.type === 'day');
  // The same queries the map draws its lines from: answered from the cache, no extra route requests.
  const routes = useQueries({ queries: days.map((section) => routeQueryOptions(trip, section)) });
  const legs = new Map(days.map((d, i) => [d.id, routes[i]?.isPlaceholderData ? undefined : routes[i]?.data]));
  const cards = statCards({ trip, stats: stats.stats.data, routes: legs, stage: stats.stage });
  const photosError = stats.stats.isError ? errorMessage(stats.stats.error) : (stats.stats.data?.photosError ?? null);

  return (
    // A container for the width query: the map's width decides, not the window's (the plan sits beside it).
    <div className="pointer-events-none absolute inset-0 z-10" style={{ containerType: 'inline-size' }}>
      <section
        aria-label="Statistiken"
        className="absolute inset-x-0 top-[6.75rem] px-3 map-wide:left-auto map-wide:right-3 map-wide:flex map-wide:max-h-[max(4rem,calc(100%-6.75rem-8.5rem))] map-wide:w-60 map-wide:flex-col map-wide:px-0"
      >
        <p className="pointer-events-auto mb-1.5 inline-flex max-w-full items-center gap-1.5 rounded-lg bg-white/90 px-2 py-1 text-[11px] text-ink-muted shadow-card">
          {stats.points === null && !stats.heatFailed ? (
            <>
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Statistiken werden geladen …
            </>
          ) : (
            heatCaption({
              source: stats.source,
              points: stats.points ?? [],
              dayFiltered: stats.dayFiltered,
              stage: stats.stage?.title,
              photosError,
              failed: stats.heatFailed,
            })
          )}
          {stats.heatFailed && (
            // Usually a new version was deployed meanwhile and the old chunk is gone.
            <button onClick={() => window.location.reload()} className="font-semibold text-brand-600 hover:underline">
              Seite neu laden
            </button>
          )}
        </p>
        <ul className="scrollbar-thin pointer-events-auto flex w-fit max-w-full gap-2 overflow-x-auto pb-1 map-wide:min-h-0 map-wide:w-auto map-wide:flex-col map-wide:overflow-y-auto map-wide:overflow-x-hidden">
          {cards.map((card) => (
            <Card key={card.id} card={card} />
          ))}
        </ul>
      </section>
    </div>
  );
}
