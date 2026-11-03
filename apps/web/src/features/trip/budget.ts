import { addDays, eachDate, ownShare, type CostSplit, type ExpenseCategory, type TripDetail } from '@itinera/shared';
import { RESERVATION_INFO } from './reservationTypes';

export const CATEGORY_INFO: Record<ExpenseCategory, { label: string; color: string }> = {
  flights: { label: 'Flüge', color: '#2f80ed' },
  lodging: { label: 'Unterkunft', color: '#9b51e0' },
  transport: { label: 'Transport', color: '#00a3a3' },
  food: { label: 'Essen & Trinken', color: '#f2994a' },
  activities: { label: 'Aktivitäten', color: '#27ae60' },
  sightseeing: { label: 'Sightseeing', color: '#f75940' },
  shopping: { label: 'Shopping', color: '#e0457b' },
  other: { label: 'Sonstiges', color: '#64748b' },
};

/** One line of the budget: a manual expense, or the cost of a reservation (edited there). */
export interface BudgetLine {
  key: string;
  source: 'expense' | 'reservation';
  id: string;
  title: string;
  /** The user's own part: what counts towards the budget. */
  amount: number;
  /** The whole amount, the others' parts included. */
  total: number;
  split: CostSplit | null;
  category: ExpenseCategory;
  date: string | null;
}

export function budgetLines(trip: TripDetail): BudgetLine[] {
  const expenses: BudgetLine[] = trip.expenses.map((e) => ({
    key: `e:${e.id}`,
    source: 'expense',
    id: e.id,
    title: e.title,
    amount: ownShare(e.amount, e.split),
    total: e.amount,
    split: e.split,
    category: e.category,
    date: e.date,
  }));
  const reservations: BudgetLine[] = trip.reservations
    .filter((r) => r.cost !== null && r.cost > 0)
    .map((r) => ({
      key: `r:${r.id}`,
      source: 'reservation',
      id: r.id,
      title: r.title || RESERVATION_INFO[r.type].label,
      amount: ownShare(r.cost!, r.costSplit),
      total: r.cost!,
      split: r.costSplit,
      category: RESERVATION_INFO[r.type].expenseCategory,
      date: r.startAt?.slice(0, 10) ?? null,
    }));
  // Newest first, undated at the end.
  return [...expenses, ...reservations].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}

export function totalsByCategory(lines: BudgetLine[]): { category: ExpenseCategory; amount: number }[] {
  const sums = new Map<ExpenseCategory, number>();
  for (const line of lines) sums.set(line.category, (sums.get(line.category) ?? 0) + line.amount);
  return [...sums.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
}

/**
 * The days a budget line is spent on: a lodging's cost spreads evenly over its nights (check-in to the
 * day before check-out), anything else falls on its date. None for an undated line.
 */
export function lineDates(trip: TripDetail, line: BudgetLine): string[] {
  if (line.source === 'reservation') {
    const reservation = trip.reservations.find((r) => r.id === line.id);
    const checkIn = reservation?.startAt?.slice(0, 10);
    const checkOut = reservation?.endAt?.slice(0, 10);
    if (reservation?.type === 'lodging' && checkIn && checkOut && checkOut > checkIn) {
      return eachDate(checkIn, addDays(checkOut, -1));
    }
  }
  return line.date ? [line.date] : [];
}

/**
 * A line's amount per day it is spent on, in cents: each day's part rounded down and the remainder on
 * the last day, so the parts add up to the amount. Empty for an undated line.
 */
export function spreadLine(trip: TripDetail, line: BudgetLine): { date: string; cents: number }[] {
  const dates = lineDates(trip, line);
  const cents = Math.round(line.amount * 100);
  const each = Math.floor(cents / Math.max(1, dates.length));
  return dates.map((date, i) => ({ date, cents: i === dates.length - 1 ? cents - each * (dates.length - 1) : each }));
}

/** How a line is shared, in a few words. */
export const splitLabel = (split: CostSplit): string =>
  'people' in split ? `auf ${split.people} Personen geteilt` : 'fester Anteil';

/** Sum in cents to avoid float drift (0.1 + 0.2). */
export function sum(lines: { amount: number }[]): number {
  return lines.reduce((total, line) => total + Math.round(line.amount * 100), 0) / 100;
}
