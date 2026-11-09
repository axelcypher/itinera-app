import { describe, expect, it } from 'vitest';
import { item, section, trip as makeTrip } from '../../test/fixtures';
import { budgetLines, sum, totalsByCategory } from './budget';
import { applyContainers, changedSections, moveToSection, toContainers } from './order';
import { patchedItem } from './useTripActions';

describe('drag-and-drop order', () => {
  const list = section({ type: 'list' });
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  const a = item(list.id);
  const b = item(list.id);
  const c = item(day.id);
  list.items = [a, b];
  day.items = [c];
  const trip = makeTrip({ sections: [list, day] });

  it('reports only the sections whose order changed', () => {
    const containers = toContainers(trip);
    expect(changedSections(trip, containers)).toEqual([]);
    const swapped = { ...containers, [list.id]: [b.id, a.id] };
    expect(changedSections(trip, swapped)).toEqual([{ sectionId: list.id, itemIds: [b.id, a.id] }]);
  });

  it('moves an item into another section, reporting both sides', () => {
    const next = moveToSection(trip, a.id, day.id);
    expect(next[list.id]).toEqual([b.id]);
    expect(next[day.id]).toEqual([c.id, a.id]);
    expect(
      changedSections(trip, next)
        .map((s) => s.sectionId)
        .sort(),
    ).toEqual([list.id, day.id].sort());
  });

  it('applies a new order to the cached trip with fresh positions and section ids', () => {
    const next = applyContainers(trip, moveToSection(trip, a.id, day.id));
    const movedDay = next.sections.find((s) => s.id === day.id)!;
    expect(movedDay.items.map((i) => i.id)).toEqual([c.id, a.id]);
    expect(movedDay.items[1]).toMatchObject({ sectionId: day.id, position: 1 });
    // The original stays untouched (React Query data must not be mutated).
    expect(trip.sections[0]!.items).toHaveLength(2);
  });
});

describe('budget', () => {
  const trip = makeTrip({
    budget: 500,
    expenses: [
      {
        id: 'e1',
        title: 'Tram',
        amount: 0.1,
        category: 'transport',
        date: '2026-05-01',
        itemId: null,
        split: null,
        notes: '',
        createdAt: '',
      },
      {
        id: 'e2',
        title: 'Bus',
        amount: 0.2,
        category: 'transport',
        date: null,
        itemId: null,
        split: null,
        notes: '',
        createdAt: '',
      },
    ],
    reservations: [
      {
        id: 'r1',
        type: 'lodging',
        title: 'Hotel',
        confirmationCode: '',
        startAt: '2026-05-01T15:00',
        endAt: null,
        place: null,
        details: {},
        cost: 300,
        costSplit: null,
        notes: '',
        createdAt: '',
      },
      {
        id: 'r2',
        type: 'flight',
        title: '',
        confirmationCode: '',
        startAt: null,
        endAt: null,
        place: null,
        details: {},
        cost: null,
        costSplit: null,
        notes: '',
        createdAt: '',
      },
    ],
  });

  it('includes reservation costs and skips reservations without one', () => {
    const lines = budgetLines(trip);
    expect(lines.map((l) => l.key).sort()).toEqual(['e:e1', 'e:e2', 'r:r1']);
    expect(lines.find((l) => l.key === 'r:r1')).toMatchObject({ category: 'lodging', amount: 300, date: '2026-05-01' });
  });

  it('adds money without float drift', () => {
    expect(sum([{ amount: 0.1 }, { amount: 0.2 }])).toBe(0.3);
  });

  it('groups totals by category, largest first', () => {
    expect(totalsByCategory(budgetLines(trip)).map((t) => t.category)).toEqual(['lodging', 'transport']);
  });
});

describe('patchedItem', () => {
  it('changes a restaurant’s food one criterion at a time, as the server does', () => {
    const rated = item('day', { restaurant: true, foodRating: { taste: 5, service: 3, ambience: null, value: null } });
    const next = patchedItem(patchedItem(rated, { foodRating: { ambience: 4 } }), { foodRating: { service: null } });
    expect(next.foodRating).toEqual({ taste: 5, service: null, ambience: 4, value: null });
    expect(patchedItem(rated, { rating: 2 })).toMatchObject({ rating: 2, foodRating: rated.foodRating });
  });
});
