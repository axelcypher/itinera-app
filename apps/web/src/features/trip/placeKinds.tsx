import type { ReactNode } from 'react';
import { ArrowLeftRight, MapPin, Star } from 'lucide-react';
import clsx from 'clsx';
import type { PlaceKind } from '@itinera/shared';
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
  const transit = kind === 'transit';
  return (
    <span
      aria-hidden
      data-place-kind={kind}
      className={clsx(
        'flex shrink-0 items-center justify-center rounded-full border-2 font-bold',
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
    </span>
  );
}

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
