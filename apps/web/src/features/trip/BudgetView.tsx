import { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import clsx from 'clsx';
import type { Expense, TripDetail } from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { Popover } from '../../components/ui/Popover';
import { formatDateShort, formatMoney } from '../../lib/format';
import { budgetLines, CATEGORY_INFO, splitLabel, sum, totalsByCategory } from './budget';
import { RESERVATION_INFO } from './reservationTypes';
import type { TripActions } from './useTripActions';

const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'DKK', 'SEK', 'NOK', 'PLN', 'CZK', 'HUF', 'TRY', 'THB', 'AUD', 'CAD'];

function BudgetEditor({ trip, actions, close }: { trip: TripDetail; actions: TripActions; close: () => void }) {
  const [value, setValue] = useState(trip.budget != null ? String(trip.budget) : '');
  const [currency, setCurrency] = useState(trip.currency);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="w-64 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const budget = value.trim() === '' ? null : Number(value.replace(',', '.'));
        if (budget !== null && (Number.isNaN(budget) || budget < 0)) return setError('Bitte eine Zahl ab 0 eingeben');
        void actions.updateTrip({ budget, currency });
        close();
      }}
    >
      <div className="flex gap-2">
        <input
          className="input"
          inputMode="decimal"
          placeholder="Budget"
          aria-label="Budget"
          aria-invalid={error !== null}
          aria-describedby={error ? 'budget-error' : undefined}
          value={value}
          autoFocus
          onChange={(e) => setValue(e.target.value)}
        />
        <select className="input w-24" value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Währung">
          {(CURRENCIES.includes(trip.currency) ? CURRENCIES : [trip.currency, ...CURRENCIES]).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      {error && (
        <p id="budget-error" role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      <Button type="submit" size="sm" className="w-full">
        Speichern
      </Button>
    </form>
  );
}

export function BudgetView({
  trip,
  actions,
  onOpenExpense,
  onOpenReservation,
}: {
  trip: TripDetail;
  actions: TripActions;
  onOpenExpense: (expense: Expense | null) => void;
  onOpenReservation: (reservationId: string) => void;
}) {
  const lines = budgetLines(trip);
  const spent = sum(lines);
  // Shared costs count with the own part; the whole amounts are shown beside it.
  const shared = lines.some((line) => line.split !== null);
  const fullTotal = sum(lines.map((line) => ({ amount: line.total })));
  const categories = totalsByCategory(lines);
  const budget = trip.budget;
  const ratio = budget ? Math.min(1, spent / budget) : spent > 0 ? 1 : 0;
  const over = budget !== null && spent > budget;

  return (
    <div className="px-4 py-6 sm:px-6">
      <h2 id="block-budget" className="text-3xl font-extrabold">
        Budget
      </h2>

      <div className="mt-5 rounded-2xl bg-gray-50 p-5">
        <div className="flex items-end justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-ink-muted">{shared ? 'Ausgegeben (dein Anteil)' : 'Ausgegeben'}</div>
            <div className="text-4xl font-extrabold">{formatMoney(spent, trip.currency)}</div>
            {shared && (
              <div className="mt-1 text-xs text-ink-muted">
                Gesamt inkl. Anteile anderer: {formatMoney(fullTotal, trip.currency)}
              </div>
            )}
          </div>
          <Popover
            align="right"
            label="Budget festlegen"
            trigger={({ toggle, triggerProps }) => (
              <button
                onClick={toggle}
                {...triggerProps}
                className="inline-flex items-center gap-1 text-sm font-semibold text-ink-muted hover:text-ink"
              >
                {budget !== null ? `von ${formatMoney(budget, trip.currency)}` : 'Budget festlegen'}
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
          >
            {(close) => <BudgetEditor trip={trip} actions={actions} close={close} />}
          </Popover>
        </div>
        {budget !== null && (
          <>
            <div
              className="mt-4 h-2.5 overflow-hidden rounded-full bg-gray-200"
              role="progressbar"
              aria-valuenow={Math.round(ratio * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={clsx('h-full rounded-full', over ? 'bg-red-500' : 'bg-brand-500')}
                style={{ width: `${ratio * 100}%` }}
              />
            </div>
            <p className={clsx('mt-2 text-sm', over ? 'font-semibold text-red-600' : 'text-ink-muted')}>
              {over
                ? `${formatMoney(spent - budget, trip.currency)} über dem Budget`
                : `${formatMoney(budget - spent, trip.currency)} übrig`}
            </p>
          </>
        )}
      </div>

      {categories.length > 0 && (
        <div className="mt-6">
          <div className="flex h-3 overflow-hidden rounded-full">
            {categories.map((c) => (
              <div
                key={c.category}
                style={{ width: `${(c.amount / spent) * 100}%`, backgroundColor: CATEGORY_INFO[c.category].color }}
                title={CATEGORY_INFO[c.category].label}
              />
            ))}
          </div>
          <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
            {categories.map((c) => (
              <li key={c.category} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: CATEGORY_INFO[c.category].color }} />
                <span className="flex-1 text-ink-muted">{CATEGORY_INFO[c.category].label}</span>
                <span className="font-semibold">{formatMoney(c.amount, trip.currency)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-8 flex items-center justify-between">
        <h3 className="text-xl font-extrabold">Ausgaben</h3>
        <Button size="sm" onClick={() => onOpenExpense(null)}>
          <Plus className="h-4 w-4" /> Ausgabe
        </Button>
      </div>
      {lines.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-gray-200 p-6 text-center text-sm text-ink-muted">
          Noch keine Ausgaben. Kosten von Reservierungen erscheinen hier automatisch.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-gray-100">
          {lines.map((line) => (
            <li key={line.key}>
              <button
                onClick={() =>
                  line.source === 'expense'
                    ? onOpenExpense(trip.expenses.find((e) => e.id === line.id) ?? null)
                    : onOpenReservation(line.id)
                }
                className="flex w-full items-center gap-3 py-3 text-left hover:bg-gray-50"
              >
                <span className="h-9 w-1 rounded-full" style={{ backgroundColor: CATEGORY_INFO[line.category].color }} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{line.title}</div>
                  <div className="text-xs text-ink-muted">
                    {CATEGORY_INFO[line.category].label}
                    {line.date && ` · ${formatDateShort(line.date)}`}
                    {line.source === 'reservation' &&
                      ` · ${RESERVATION_INFO[trip.reservations.find((r) => r.id === line.id)!.type].label}`}
                    {line.split && ` · ${splitLabel(line.split)}`}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-semibold">{formatMoney(line.amount, trip.currency)}</div>
                  {line.split && <div className="text-xs text-ink-muted">von {formatMoney(line.total, trip.currency)}</div>}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
