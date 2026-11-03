import { useState, type FormEvent } from 'react';
import { EXPENSE_CATEGORIES, type Expense, type ExpenseCategory, type Item, type TripDetail } from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { api } from '../../lib/api';
import { formatDateShort } from '../../lib/format';
import { CATEGORY_INFO } from './budget';
import { readSplit, SplitField, splitDraft } from './SplitField';
import type { TripActions } from './useTripActions';

interface ExpenseDialogProps {
  trip: TripDetail;
  actions: TripActions;
  expense: Expense | null;
  /** Prefill from a place card ("Ausgabe hinzufügen"). */
  item?: Item | null;
  onClose: () => void;
}

export function ExpenseDialog({ trip, actions, expense, item, onClose }: ExpenseDialogProps) {
  const itemSection = item ? trip.sections.find((s) => s.id === item.sectionId) : undefined;
  const [title, setTitle] = useState(expense?.title ?? item?.place?.name ?? '');
  const [amount, setAmount] = useState(expense ? String(expense.amount) : '');
  const [category, setCategory] = useState<ExpenseCategory>(expense?.category ?? (item ? 'sightseeing' : 'food'));
  const [date, setDate] = useState(expense?.date ?? itemSection?.date ?? '');
  const [notes, setNotes] = useState(expense?.notes ?? '');
  const [split, setSplit] = useState(() => splitDraft(expense?.split ?? null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const days = trip.sections.filter((s) => s.type === 'day' && s.date);
  const parsed = Number(amount.replace(',', '.'));
  const value = amount.trim() && !Number.isNaN(parsed) && parsed >= 0 ? parsed : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return setError('Bitte einen Titel angeben');
    if (value === null) return setError('Betrag bitte als Zahl angeben');
    const shared = readSplit(split, value);
    if (shared.error !== undefined) return setError(shared.error);
    setError(null);
    setBusy(true);
    const body = {
      title: title.trim(),
      amount: value,
      category,
      date: date || null,
      notes,
      itemId: expense?.itemId ?? item?.id ?? null,
      split: shared.split,
    };
    const result = await actions.mutate(() =>
      expense ? api.updateExpense(trip.id, expense.id, body) : api.createExpense(trip.id, body),
    );
    setBusy(false);
    if (result) onClose();
  };

  const remove = async () => {
    if (!expense || !window.confirm(`Ausgabe „${expense.title}" löschen?`)) return;
    const result = await actions.mutate(() => api.deleteExpense(trip.id, expense.id));
    if (result) onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={expense ? 'Ausgabe bearbeiten' : 'Ausgabe hinzufügen'}
      size="sm"
      footer={
        <>
          {expense && (
            <Button variant="ghost" className="mr-auto text-red-600" onClick={() => void remove()}>
              Löschen
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" form="expense-form" loading={busy}>
            Speichern
          </Button>
        </>
      }
    >
      <form id="expense-form" onSubmit={submit} className="space-y-4">
        <label className="label">
          Betrag ({trip.currency})
          <input
            className="input mt-1 text-2xl font-bold normal-case"
            inputMode="decimal"
            placeholder="0,00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <SplitField draft={split} onChange={setSplit} amount={value} currency={trip.currency} />
        <label className="label">
          Wofür?
          <input className="input mt-1 normal-case" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div>
          <span className="label">Kategorie</span>
          <div className="flex flex-wrap gap-1.5">
            {EXPENSE_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                aria-pressed={c === category}
                className="rounded-full border px-3 py-1 text-xs font-semibold"
                style={
                  c === category
                    ? { backgroundColor: CATEGORY_INFO[c].color, borderColor: CATEGORY_INFO[c].color, color: 'white' }
                    : undefined
                }
              >
                {CATEGORY_INFO[c].label}
              </button>
            ))}
          </div>
        </div>
        <label className="label">
          Tag
          <select className="input mt-1 normal-case" value={date} onChange={(e) => setDate(e.target.value)}>
            <option value="">Ohne Datum</option>
            {days.map((d, i) => (
              <option key={d.id} value={d.date!}>
                Tag {i + 1} · {formatDateShort(d.date!)}
              </option>
            ))}
          </select>
        </label>
        <label className="label">
          Notizen
          <textarea
            className="input mt-1 normal-case"
            value={notes}
            maxLength={10_000}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
