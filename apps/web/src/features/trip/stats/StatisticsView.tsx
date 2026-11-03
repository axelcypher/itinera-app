import { useId, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, Flag } from 'lucide-react';
import clsx from 'clsx';
import type { TripDetail } from '@itinera/shared';
import { formatDayShort, formatMoney } from '../../../lib/format';
import { CATEGORY_INFO } from '../budget';
import { tripSpending } from './spending';

/** Places listed before "Alle anzeigen". */
const TOP_PLACES = 10;

const ROW_GRID =
  'grid grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto]';

function Tile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    // On a phone the last of three tiles takes the whole row instead of half of it.
    <div className="min-w-0 rounded-2xl bg-gray-50 p-4 last:odd:col-span-2 sm:last:odd:col-span-1">
      <div className="text-xs font-semibold text-ink-muted">{label}</div>
      <div className="mt-1 truncate text-xl font-extrabold tabular-nums sm:text-2xl">{value}</div>
      {detail && <div className="mt-0.5 truncate text-xs text-ink-muted">{detail}</div>}
    </div>
  );
}

function Bar({ amount, max }: { amount: number; max: number }) {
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
function BarRow({
  label,
  amount,
  max,
  currency,
  marker,
  hint,
  details,
}: {
  label: string;
  amount: number;
  max: number;
  currency: string;
  /** Shown before the label (a category's colour dot). */
  marker?: ReactNode;
  /** Tooltip with a little more about the value. */
  hint?: string;
  details?: { key: string; title: string; amount: number }[];
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const content = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {marker}
        <span className="truncate">{label}</span>
      </span>
      <Bar amount={amount} max={max} />
      <span className="flex items-center justify-end gap-1 font-semibold tabular-nums">
        {formatMoney(amount, currency)}
        {details && details.length > 0 && (
          <ChevronDown className={clsx('h-3.5 w-3.5 text-ink-muted transition-transform', open && 'rotate-180')} aria-hidden />
        )}
      </span>
    </>
  );
  if (!details || details.length === 0) {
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
      <ul id={detailsId} hidden={!open} className="mb-1 ml-3 border-l border-gray-200 pl-3 text-xs text-ink-muted">
        {details.map((line) => (
          <li key={line.key} className="flex justify-between gap-3 py-0.5">
            <span className="truncate">{line.title}</span>
            <span className="tabular-nums">{formatMoney(line.amount, currency)}</span>
          </li>
        ))}
      </ul>
    </li>
  );
}

function Block({ title, children, note }: { title: string; children: ReactNode; note?: string | null }) {
  return (
    <div className="mt-8">
      <h4 className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-muted">{title}</h4>
      {children}
      {note && <p className="mt-2 text-xs text-ink-muted">{note}</p>}
    </div>
  );
}

/** The trip's spending: by day (grouped by stage), by category and by place, with the own parts of shared costs. */
function SpendingSection({ trip }: { trip: TripDetail }) {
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
    <section aria-labelledby="stats-spending" className="mt-6">
      <h3 id="stats-spending" className="text-xl font-extrabold">
        Ausgaben
      </h3>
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
                      currency={currency}
                      details={day.lines}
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
                  currency={currency}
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
                <ul id="stats-places">
                  {places.map((p) => (
                    <BarRow
                      key={p.key}
                      label={p.name}
                      amount={p.amount}
                      max={placeMax}
                      currency={currency}
                      hint={p.count > 1 ? `${p.count} Ausgaben` : undefined}
                    />
                  ))}
                </ul>
                {spending.byPlace.length > TOP_PLACES && (
                  <button
                    onClick={() => setAllPlaces((v) => !v)}
                    aria-expanded={allPlaces}
                    aria-controls="stats-places"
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
    </section>
  );
}

/** The trip in numbers, one section per subject (for now its spending). */
export function StatisticsView({ trip }: { trip: TripDetail }) {
  return (
    <div className="px-4 py-6 pb-28 sm:px-6">
      <h2 className="text-3xl font-extrabold">Statistik</h2>
      <SpendingSection trip={trip} />
    </div>
  );
}
