import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import clsx from 'clsx';

// The pieces the statistics are built of: tiles, bar lists that write their values out, blocks.

export const ROW_GRID =
  'grid grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto]';

export function Tile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    // On a phone the last of three tiles takes the whole row instead of half of it.
    <div className="min-w-0 rounded-2xl bg-gray-50 p-4 last:odd:col-span-2 sm:last:odd:col-span-1">
      <div className="text-xs font-semibold text-ink-muted">{label}</div>
      <div className="mt-1 truncate text-xl font-extrabold tabular-nums sm:text-2xl">{value}</div>
      {detail && <div className="mt-0.5 truncate text-xs text-ink-muted">{detail}</div>}
    </div>
  );
}

export function Bar({ amount, max }: { amount: number; max: number }) {
  return (
    <span className="h-2.5" aria-hidden>
      {amount > 0 && (
        <span
          className="block h-full min-w-[2px] rounded-r bg-brand-500"
          style={{ width: `${max > 0 ? (amount / max) * 100 : 0}%` }}
        />
      )}
    </span>
  );
}

/**
 * One row of a bar list: the label, a bar against the list's largest value, and the value itself. The
 * value is always written out, so the bars only add the comparison at a glance. With details the row
 * opens to list what makes up the value (by click, tap or keyboard).
 */
export function BarRow({
  label,
  amount,
  max,
  value,
  marker,
  hint,
  bar,
  details,
  children,
}: {
  label: string;
  amount: number;
  max: number;
  /** The value as written out. */
  value: string;
  /** Shown before the label (a category's colour dot). */
  marker?: ReactNode;
  /** Tooltip with a little more about the value. */
  hint?: string;
  /** Another bar instead of the single-hue one (a stacked one). */
  bar?: ReactNode;
  details?: { key: string; title: string; value: string }[];
  /** More to show when the row is opened, below the details. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const openable = (details?.length ?? 0) > 0 || !!children;
  const content = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {marker}
        <span className="truncate">{label}</span>
      </span>
      {bar ?? <Bar amount={amount} max={max} />}
      <span className="flex items-center justify-end gap-1 font-semibold tabular-nums">
        {value}
        {openable && (
          <ChevronDown className={clsx('h-3.5 w-3.5 text-ink-muted transition-transform', open && 'rotate-180')} aria-hidden />
        )}
      </span>
    </>
  );
  if (!openable) {
    return (
      <li title={hint} className={clsx(ROW_GRID, 'rounded-md px-1 py-1 text-sm hover:bg-gray-50', details && 'pr-[1.375rem]')}>
        {content}
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={detailsId}
        className={clsx(ROW_GRID, 'w-full rounded-md px-1 py-1 text-left text-sm hover:bg-gray-50')}
      >
        {content}
      </button>
      <div id={detailsId} hidden={!open} className="mb-1 ml-3 border-l border-gray-200 pl-3 text-xs text-ink-muted">
        {details && details.length > 0 && (
          <ul>
            {details.map((line) => (
              <li key={line.key} className="flex justify-between gap-3 py-0.5">
                <span className="truncate">{line.title}</span>
                <span className="tabular-nums">{line.value}</span>
              </li>
            ))}
          </ul>
        )}
        {children}
      </div>
    </li>
  );
}

export function Block({ title, children, note }: { title: string; children: ReactNode; note?: string | null }) {
  return (
    <div className="mt-8">
      <h4 className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-muted">{title}</h4>
      {children}
      {note && <p className="mt-2 text-xs text-ink-muted">{note}</p>}
    </div>
  );
}
