import type { ExpenseCategory, TripDetail } from '@itinera/shared';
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
  amount: number;
  category: ExpenseCategory;
  date: string | null;
}

export function budgetLines(trip: TripDetail): BudgetLine[] {
  const expenses: BudgetLine[] = trip.expenses.map((e) => ({
    key: `e:${e.id}`,
    source: 'expense',
    id: e.id,
    title: e.title,
    amount: e.amount,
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
      amount: r.cost!,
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

/** Sum in cents to avoid float drift (0.1 + 0.2). */
export function sum(lines: { amount: number }[]): number {
  return lines.reduce((total, line) => total + Math.round(line.amount * 100), 0) / 100;
}
