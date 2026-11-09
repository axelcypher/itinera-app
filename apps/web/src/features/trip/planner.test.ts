import { describe, expect, it } from 'vitest';
import type { Reservation, RouteSegment } from '@itinera/shared';
import { item, section, trip as makeTrip } from '../../test/fixtures';
import { dayReservations } from './dayReservations';
import { moveAcross, moveWithin, sectionDropId, sortByTime } from './order';
import { legsByItem } from './travel';

describe('drag logic', () => {
  const containers = { list: ['a', 'b'], day: ['c', 'd'], check: ['t'] };
  const place = { type: 'place' as const, lodgingId: null };

  it('inserts at the hovered item when crossing into another section', () => {
    const next = moveAcross(containers, { activeId: 'a', overId: 'd', item: place, targetType: 'day' });
    expect(next).toEqual({ list: ['b'], day: ['c', 'a', 'd'], check: ['t'] });
  });

  it('appends when hovering a section, or puts it first when above the first item', () => {
    const base = { activeId: 'a', item: place, targetType: 'day' as const };
    expect(moveAcross(containers, { ...base, overId: sectionDropId('day') }).day).toEqual(['c', 'd', 'a']);
    expect(moveAcross(containers, { ...base, overId: sectionDropId('day'), aboveFirstItem: true }).day).toEqual(['a', 'c', 'd']);
  });

  it('refuses drops the server would refuse and leaves the order untouched', () => {
    expect(moveAcross(containers, { activeId: 'a', overId: 't', item: place, targetType: 'checklist' })).toBe(containers);
    const todo = { type: 'todo' as const, lodgingId: null };
    expect(moveAcross(containers, { activeId: 't', overId: 'c', item: todo, targetType: 'day' })).toBe(containers);
    // A stop at the lodging goes from day to day, never into a list.
    const stop = { type: 'place' as const, lodgingId: 'hotel' };
    expect(moveAcross(containers, { activeId: 'c', overId: 'a', item: stop, targetType: 'list' })).toBe(containers);
    expect(
      moveAcross({ ...containers, day2: [] }, { activeId: 'c', overId: sectionDropId('day2'), item: stop, targetType: 'day' })
        .day2,
    ).toEqual(['c']);
  });

  it('reorders within a section, including to the top via its header', () => {
    expect(moveWithin(containers, 'd', 'c').day).toEqual(['d', 'c']);
    expect(moveWithin(containers, 'a', sectionDropId('list')).list).toEqual(['b', 'a']);
    expect(moveWithin(containers, 'b', sectionDropId('list'), true).list).toEqual(['b', 'a']);
    expect(moveWithin(containers, 'a', 'a')).toBe(containers);
  });
});

describe('sortByTime', () => {
  it('sorts by start time and keeps untimed entries behind the entry they followed', () => {
    const day = 's';
    const museum = item(day, { startTime: '14:00' });
    const note = item(day, { type: 'note', place: null, text: 'Tickets am Eingang' });
    const breakfast = item(day, { startTime: '08:30' });
    const sorted = sortByTime([museum, note, breakfast]).map((i) => i.id);
    expect(sorted).toEqual([breakfast.id, museum.id, note.id]);
  });
});

describe('legsByItem', () => {
  const leg = (fromItemId: string, toItemId: string): RouteSegment => ({
    fromItemId,
    toItemId,
    mode: 'WALK',
    durationSeconds: 60,
    distanceMeters: 100,
    polyline: null,
    estimated: true,
    fallbackMode: null,
    manual: false,
    track: null,
    transit: null,
    lineChoice: null,
  });

  it('keeps legs only between places that really follow each other', () => {
    const a = item('s');
    const note = item('s', { type: 'note', place: null, text: 'x' });
    const b = item('s');
    const c = item('s');
    // Notes in between do not break a leg; a leg for an old order (a → c) is dropped.
    const legs = legsByItem([a, note, b, c], [leg(a.id, b.id), leg(b.id, c.id), leg(a.id, c.id)]);
    expect([...legs.entries()].map(([from, s]) => [from, s.toItemId])).toEqual([
      [a.id, b.id],
      [b.id, c.id],
    ]);
  });
});

describe('dayReservations', () => {
  const reservation = (overrides: Partial<Reservation>): Reservation => ({
    id: overrides.type ?? 'r',
    type: 'other',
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
    ...overrides,
  });
  const trip = makeTrip({
    sections: [section({ type: 'day', date: '2026-05-01' })],
    reservations: [
      reservation({ id: 'hotel', type: 'lodging', title: 'Hotel Baixa', startAt: '2026-05-01T15:00', endAt: '2026-05-04T11:00' }),
      reservation({
        id: 'flight',
        type: 'flight',
        title: 'TAP',
        startAt: '2026-05-01T09:10',
        endAt: '2026-05-01T11:40',
        details: { flightNumber: 'TP 571', from: 'FRA', to: 'LIS' },
      }),
    ],
  });

  it('shows departures and check-ins on their day, sorted by time', () => {
    const entries = dayReservations(trip, '2026-05-01');
    expect(entries.map((e) => [e.reservation.id, e.moment, e.time])).toEqual([
      ['flight', 'start', '09:10'],
      ['hotel', 'start', '15:00'],
    ]);
    expect(entries[0]!.detail).toBe('TAP · TP 571 · FRA → LIS');
  });

  it('shows the night in a lodging between check-in and check-out', () => {
    expect(dayReservations(trip, '2026-05-02').map((e) => e.moment)).toEqual(['stay']);
    expect(dayReservations(trip, '2026-05-04').map((e) => [e.moment, e.label])).toEqual([['end', 'Check-out']]);
    expect(dayReservations(trip, '2026-05-05')).toEqual([]);
  });
});
