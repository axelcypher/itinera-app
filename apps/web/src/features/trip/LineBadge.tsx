import clsx from 'clsx';
import { lineBadgeShape, type TransitLineKind } from '@itinera/shared';

export interface BadgeLine {
  /** The code on station signs ("G", "JY"); null: the line has none. */
  ref: string | null;
  color: string | null;
  kind: TransitLineKind | null;
  /** Read out, and shown where the line has no code. */
  name: string;
}

/**
 * A line as Tokyo's station signs show it: its code framed in the line's colour, a circle for subway
 * lines and a rounded square for railways. A line without a code shows a dot in its colour and its name.
 */
export function LineBadge({ line, title }: { line: BadgeLine; title?: string }) {
  const color = line.color ?? '#9ca3af';
  if (!line.ref) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1" title={title ?? line.name}>
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
        <span className="max-w-[10rem] truncate">{line.name}</span>
      </span>
    );
  }
  const circle = lineBadgeShape(line.kind ?? 'train') === 'circle';
  return (
    <span
      title={title ?? line.name}
      className={clsx(
        'inline-flex h-[18px] shrink-0 items-center justify-center border-2 bg-white px-0.5 text-[9px] font-bold leading-none text-ink',
        circle ? 'min-w-[18px] rounded-full' : 'min-w-[22px] rounded-[4px]',
      )}
      style={{ borderColor: color }}
    >
      <span aria-hidden>{line.ref}</span>
      <span className="sr-only">{line.name}</span>
    </span>
  );
}
