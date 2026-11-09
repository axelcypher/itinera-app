import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronsDownUp } from 'lucide-react';
import clsx from 'clsx';
import type { TripSummary } from '@itinera/shared';
import { CoverCredit, CoverImage } from '../../components/ui/CoverImage';
import { coverUrl } from '../../lib/api';
import { formatDateRange, formatDateShort } from '../../lib/format';
import { DOT, snake, STOP_WIDTH, type SnakePoint } from './snake';
import {
  gapDays,
  gapWeight,
  timelineStops,
  todayIndex,
  tripDistance,
  type FoldSide,
  type TimelineStop,
  type TripWhen,
} from './stops';

/** Until the page is measured (and in tests, which lay out nothing): about a laptop's width. */
const FALLBACK_WIDTH = 960;

/** The element's inner width, following it as the window changes. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width || FALLBACK_WIDTH] as const;
}

/**
 * The start page's timeline ("Zeitleiste") of all trips, not to be mixed up with the timeline of one trip
 * ("Zeitstrahl", features/trip/timeline): the trips in the order of time on a line that winds across the
 * page, as far apart as the time between them (within bounds), with a marker on today. The way behind is
 * grey, the way ahead in the brand's colour; older and later trips wait behind a fold at either end.
 */
export function HomeTimeline({ trips, today }: { trips: TripSummary[]; today: string }) {
  const [open, setOpen] = useState<Record<FoldSide, boolean>>({ past: false, coming: false });
  const stops = timelineStops(trips, today, open);
  const now = todayIndex(stops);
  const [ref, width] = useWidth();
  const layout = snake(gapDays(stops).map(gapWeight), width);
  const toggle = (side: FoldSide) => setOpen((current) => ({ ...current, [side]: !current[side] }));

  return (
    <div ref={ref} className="relative" style={{ height: layout.height }}>
      <svg aria-hidden className="absolute inset-0 h-full w-full overflow-visible" fill="none" strokeLinecap="round">
        <path d={`${layout.lead} ${layout.path(0, now)}`} className="stroke-gray-300" strokeWidth={4} />
        <path d={layout.path(now, stops.length - 1)} className="stroke-brand-400" strokeWidth={4} />
        <path d={layout.tail} className="stroke-brand-300" strokeWidth={4} strokeDasharray="1 10" />
      </svg>
      <ol aria-label="Zeitleiste deiner Reisen">
        {stops.map((stop, i) => (
          <StopFrame key={stop.key} point={layout.points[i]!}>
            <StopContent stop={stop} marked={i === now} today={today} onToggle={toggle} />
          </StopFrame>
        ))}
      </ol>
    </div>
  );
}

/** What a stop shows, by its kind; `marked`: today's marker sits on it (the first trip on right now). */
function StopContent({
  stop,
  marked,
  today,
  onToggle,
}: {
  stop: TimelineStop;
  marked: boolean;
  today: string;
  onToggle: (side: FoldSide) => void;
}) {
  switch (stop.kind) {
    case 'trip':
      return <TripStop trip={stop.trip} when={stop.when} marked={marked} today={today} />;
    case 'today':
      return <TodayStop date={stop.date} />;
    case 'fold':
      return <FoldStop side={stop.side} count={stop.count} open={stop.open} onToggle={() => onToggle(stop.side)} />;
  }
}

/** A stop's place on the line: its dot centred on the line, the words under it. */
function StopFrame({ point, children }: { point: SnakePoint; children: ReactNode }) {
  return (
    <li
      className="absolute flex flex-col items-center px-1.5 text-center"
      style={{ left: point.x - STOP_WIDTH / 2, top: point.y - DOT / 2, width: STOP_WIDTH }}
    >
      {children}
    </li>
  );
}

/** The dot of a stop, centred in the height the line runs through. */
function Dot({ children }: { children: ReactNode }) {
  return <span className="relative flex h-16 items-center justify-center">{children}</span>;
}

const RING: Record<TripWhen, string> = {
  past: 'border-gray-200',
  current: 'border-brand-500',
  coming: 'border-white',
};

function TripStop({ trip, when, marked, today }: { trip: TripSummary; when: TripWhen; marked: boolean; today: string }) {
  return (
    <>
      <Link
        to={`/trips/${trip.id}`}
        className="group flex flex-col items-center rounded-xl px-1 outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <Dot>
          {marked && (
            <span className="absolute -top-7 whitespace-nowrap rounded-full bg-brand-500 px-2 py-0.5 text-[11px] font-bold text-white shadow-card">
              Heute
            </span>
          )}
          <CoverImage
            src={trip.cover && coverUrl(trip.id, trip.cover, 200)}
            position={trip.cover?.position}
            alt=""
            className={clsx('h-16 w-16 rounded-full border-4 shadow-card transition-transform group-hover:scale-105', RING[when])}
          />
        </Dot>
        <span className="mt-2 line-clamp-2 break-words text-sm font-bold leading-snug group-hover:text-brand-700">
          {trip.title}
        </span>
        <span className="mt-0.5 text-xs text-ink-muted">{formatDateRange(trip.startDate, trip.endDate)}</span>
        <span className={clsx('text-xs font-semibold', when === 'past' ? 'text-ink-soft' : 'text-brand-700')}>
          {tripDistance(trip, today)}
        </span>
      </Link>
      {/* Outside the link: the author's name may be a link itself. */}
      <CoverCredit cover={trip.cover} className="mt-1" />
    </>
  );
}

function TodayStop({ date }: { date: string }) {
  return (
    <>
      <Dot>
        <span className="absolute inset-0 m-auto h-7 w-7 rounded-full bg-brand-400/50 motion-safe:animate-ping" />
        <span className="relative h-7 w-7 rounded-full border-4 border-white bg-brand-500 shadow-pop" />
      </Dot>
      <span className="mt-2 text-sm font-extrabold text-brand-700">Heute</span>
      <span className="text-xs text-ink-muted">{formatDateShort(date)}</span>
    </>
  );
}

const FOLD_WORDS: Record<FoldSide, { hidden: string; fold: string }> = {
  past: { hidden: 'frühere', fold: 'Frühere Reisen einklappen' },
  coming: { hidden: 'weitere', fold: 'Spätere Reisen einklappen' },
};

function FoldStop({ side, count, open, onToggle }: { side: FoldSide; count: number; open: boolean; onToggle: () => void }) {
  const words = FOLD_WORDS[side];
  const label = open ? words.fold : `${count} ${words.hidden} ${count === 1 ? 'Reise' : 'Reisen'}`;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="group flex flex-col items-center rounded-xl px-1 outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      <Dot>
        <span className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-dashed border-gray-300 bg-white text-sm font-bold text-ink-muted group-hover:border-brand-400 group-hover:text-brand-700">
          {open ? <ChevronsDownUp className="h-4 w-4" aria-hidden /> : <span aria-hidden>+{count}</span>}
        </span>
      </Dot>
      <span className="mt-2 text-sm font-semibold text-ink-muted group-hover:text-brand-700">{label}</span>
    </button>
  );
}
