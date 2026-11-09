import type { ReactNode } from 'react';
import { ArrowLeftRight, BedDouble, MapPin, Star } from 'lucide-react';
import clsx from 'clsx';
import { isTransit, PLACE_KIND_LABELS, type PlaceKind } from '@itinera/shared';
import type { MenuItem } from '../../components/ui/Menu';

/**
 * Marker sizes by place kind. In lists (plan, timeline, shared link) a transit marker is centred in
 * the column of the others, so the cards stay aligned; on the map a highlight also grows.
 */
const SIZES: Record<'list' | 'map', Record<PlaceKind, string>> = {
  list: { transit: 'mx-1 h-5 w-5 text-[10px]', normal: 'h-7 w-7 text-xs', highlight: 'h-7 w-7 text-xs' },
  map: { transit: 'h-5 w-5 text-[10px]', normal: 'h-7 w-7 text-xs', highlight: 'h-9 w-9 text-sm' },
};

/**
 * The marker of a stop at the lodging, in the plan and the timeline: a bed in the day's colour instead
 * of a number (it is no station), square like the lodging's marker on the map.
 */
export function StopMarker({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={clsx(
        'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-2 border-white text-white shadow-card',
        className,
      )}
      style={{ backgroundColor: color }}
    >
      <BedDouble className="h-3.5 w-3.5" />
    </span>
  );
}

/**
 * A place's numbered marker in the day's colour, weighted by its kind in the plan, the timeline, the
 * shared link and on the map alike: a transit station steps back as a small hollow ring, a highlight
 * stands out with a golden ring around the white border. Without a number it shows a plain dot.
 */
export function Marker({
  color,
  number,
  kind = 'normal',
  size = 'list',
  className,
}: {
  color: string;
  number: number | null;
  kind?: PlaceKind;
  size?: 'list' | 'map';
  className?: string;
}) {
  const transit = isTransit(kind);
  return (
    <span
      aria-hidden
      data-place-kind={kind}
      className={clsx(
        'relative flex shrink-0 items-center justify-center rounded-full border-2 font-bold',
        SIZES[size][kind],
        transit ? 'bg-white' : 'border-white text-white',
        kind === 'highlight' && clsx('ring-amber-400', size === 'map' ? 'ring-[3px]' : 'ring-2'),
        size === 'map' ? 'shadow-md' : 'shadow-card',
        className,
      )}
      style={transit ? { borderColor: color, color } : { backgroundColor: color }}
    >
      {number ?? (
        <span
          className={clsx('rounded-full', transit ? 'h-1.5 w-1.5' : 'h-2 w-2 bg-white')}
          style={transit ? { backgroundColor: color } : undefined}
        />
      )}
      {/* The highlight's star rides on the marker's ring, so the number stays readable. */}
      {kind === 'highlight' && (
        <Star
          data-highlight-star
          className={clsx(
            'absolute fill-amber-400 text-amber-500',
            size === 'map' ? '-right-2 -top-2 h-4 w-4' : '-right-1.5 -top-1.5 h-3.5 w-3.5',
          )}
        />
      )}
    </span>
  );
}

/** The golden star in front of a highlight's name; nothing for the other kinds. */
export function HighlightStar({ kind }: { kind: PlaceKind }) {
  if (kind !== 'highlight') return null;
  return <Star className="-mt-0.5 mr-1 inline h-4 w-4 fill-amber-400 text-amber-500" aria-hidden />;
}

/** The word a transit station carries in place of its stay, in the plan, the timeline and the printout. */
export const TRANSIT_BADGE = 'Umstieg';

/** The small word under a place's name that says its kind; an ordinary place has none. */
export function PlaceKindBadge({ kind }: { kind: PlaceKind }) {
  if (kind === 'highlight') return <span className="font-semibold text-amber-700">{PLACE_KIND_LABELS.highlight}</span>;
  if (!isTransit(kind)) return null;
  return (
    <span className="inline-flex items-center gap-0.5 font-semibold" title="Transit-Station: nur Durchreise oder Umstieg">
      <ArrowLeftRight className="h-3 w-3" aria-hidden /> {TRANSIT_BADGE}
    </span>
  );
}

/**
 * The plan's card by place kind: a transit station a dashed line, an ordinary place the grey card, a
 * highlight framed in gold; with the background a hover gives it.
 */
export const PLACE_CARD: Record<PlaceKind, { box: string; hover: string; title: string }> = {
  transit: {
    box: 'border border-dashed border-gray-300 px-3 py-1.5',
    hover: 'hover:bg-gray-50',
    title: 'text-sm font-semibold text-ink-muted',
  },
  normal: { box: 'bg-gray-50 p-3', hover: 'hover:bg-gray-100/80', title: 'font-bold' },
  highlight: { box: 'border border-amber-300 bg-amber-50/50 p-3', hover: 'hover:bg-amber-50', title: 'text-[17px] font-bold' },
};

const KIND_ACTIONS: Record<PlaceKind, { label: string; icon: ReactNode }> = {
  highlight: { label: 'Als Highlight markieren', icon: <Star className="h-4 w-4" /> },
  normal: { label: 'Als normale Station', icon: <MapPin className="h-4 w-4" /> },
  transit: { label: 'Als Transit-Station (nur Umstieg)', icon: <ArrowLeftRight className="h-4 w-4" /> },
};

/** The menu entries that give a place one of the other two kinds. */
export function placeKindMenu(current: PlaceKind, onSelect: (kind: PlaceKind) => void): MenuItem[] {
  // Highlight first: marking a special place is the common choice, a transit stop the rare one.
  const order: PlaceKind[] = ['highlight', 'normal', 'transit'];
  return order.filter((kind) => kind !== current).map((kind) => ({ ...KIND_ACTIONS[kind], onSelect: () => onSelect(kind) }));
}
