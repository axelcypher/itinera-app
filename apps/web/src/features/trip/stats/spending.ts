import {
  dayGroups,
  hasPlace,
  type ExpenseCategory,
  type PlaceSnapshot,
  type Section,
  type TripDetail,
  type TripStage,
} from '@itinera/shared';
import { budgetLines, spreadLine, sum, totalsByCategory, type BudgetLine } from '../budget';

/** What one day of the trip cost (the own parts), with the lines that make it up. */
export interface DaySpending {
  section: Section;
  date: string;
  /** 1-based, as the plan counts the days. */
  dayNumber: number;
  amount: number;
  lines: { key: string; title: string; amount: number }[];
}

/** What was spent at one place: expenses linked to a place of the plan, and bookings with a place. */
export interface PlaceSpending {
  key: string;
  name: string;
  amount: number;
  /** How many expenses and bookings add up to it. */
  count: number;
}

/** The days of a stage (or those before the first stage: stage null) and what they cost together. */
export interface StageSpending {
  stage: TripStage | null;
  days: DaySpending[];
  amount: number;
}

export interface Spending {
  /** Expenses and costed bookings; zero when there is nothing to show. */
  lineCount: number;
  /** Some line is shared, so the sums are own parts. */
  shared: boolean;
  /** The own parts of all lines: what counts towards the budget. */
  total: number;
  days: DaySpending[];
  /** The days grouped by stage, in order. */
  stages: StageSpending[];
  /** What the days cost on average: only what falls on a day of the trip. */
  dayAverage: number;
  /** Lines without a date, and lines dated outside the trip: no day can show them. */
  undated: number;
  outside: number;
  byCategory: { category: ExpenseCategory; amount: number }[];
  /** Largest first. */
  byPlace: PlaceSpending[];
  /** Spent without a place to put it on (a SIM card, a train ticket). */
  unplaced: number;
}

/** The place a line belongs to: the place item an expense is linked to, or the place of a booking. */
function linePlace(trip: TripDetail, line: BudgetLine): { key: string; place: PlaceSnapshot } | null {
  if (line.source === 'reservation') {
    const place = trip.reservations.find((r) => r.id === line.id)?.place;
    return place ? { key: place.placeId ?? `r:${line.id}`, place } : null;
  }
  const itemId = trip.expenses.find((e) => e.id === line.id)?.itemId;
  if (!itemId) return null;
  for (const section of trip.sections) {
    const item = section.items.find((i) => i.id === itemId);
    // The same place planned twice (lunch there on two days) is one place.
    if (item && hasPlace(item)) return { key: item.place.placeId ?? item.id, place: item.place };
  }
  return null;
}

/**
 * The budget broken down by day (a lodging per night), by place and by category, always with the own
 * part of a shared cost.
 */
export function tripSpending(trip: TripDetail): Spending {
  const lines = budgetLines(trip);
  const daySections = trip.sections.filter((s) => s.type === 'day' && s.date);
  const days = new Map<string, DaySpending>(
    daySections.map((section, i) => [section.date!, { section, date: section.date!, dayNumber: i + 1, amount: 0, lines: [] }]),
  );
  const cents = new Map<string, number>();
  const places = new Map<string, { name: string; cents: number; count: number }>();
  let undated = 0;
  let outside = 0;
  let unplaced = 0;

  for (const line of lines) {
    const parts = spreadLine(trip, line);
    if (parts.length === 0) undated += Math.round(line.amount * 100);
    for (const { date, cents: part } of parts) {
      const day = days.get(date);
      if (!day) {
        outside += part;
        continue;
      }
      cents.set(date, (cents.get(date) ?? 0) + part);
      day.lines.push({ key: line.key, title: line.title, amount: part / 100 });
    }

    const at = linePlace(trip, line);
    if (!at) {
      unplaced += Math.round(line.amount * 100);
      continue;
    }
    const entry = places.get(at.key) ?? { name: at.place.name, cents: 0, count: 0 };
    entry.cents += Math.round(line.amount * 100);
    entry.count++;
    places.set(at.key, entry);
  }

  for (const day of days.values()) {
    day.amount = (cents.get(day.date) ?? 0) / 100;
    day.lines.sort((a, b) => b.amount - a.amount);
  }
  const bySection = new Map([...days.values()].map((day) => [day.section.id, day]));
  const centsOf = (list: DaySpending[]) => list.reduce((total, day) => total + (cents.get(day.date) ?? 0), 0);
  const stages = dayGroups(daySections).map(({ stage, days: sections }) => {
    const list = sections.map((section) => bySection.get(section.id)!);
    return { stage, days: list, amount: centsOf(list) / 100 };
  });
  const dayList = [...days.values()];
  return {
    lineCount: lines.length,
    shared: lines.some((line) => line.split !== null),
    total: sum(lines),
    days: dayList,
    stages,
    dayAverage: dayList.length > 0 ? Math.round(centsOf(dayList) / dayList.length) / 100 : 0,
    undated: undated / 100,
    outside: outside / 100,
    byCategory: totalsByCategory(lines),
    byPlace: [...places.entries()]
      .map(([key, { name, cents: amount, count }]) => ({ key, name, amount: amount / 100, count }))
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'de')),
    unplaced: unplaced / 100,
  };
}
