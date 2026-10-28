import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TripDetail, TripMutationResult } from '@itinera/shared';
import { item, section, trip as makeTrip } from '../../test/fixtures';
import { reconcile, type Containers } from './order';
import { useDragOrder } from './useDragOrder';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

function buildTrip(): { trip: TripDetail; list: string; day: string; a: string; b: string; c: string } {
  const list = section({ type: 'list' });
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  const a = item(list.id);
  const b = item(list.id);
  const c = item(day.id);
  list.items = [a, b];
  day.items = [c];
  return { trip: makeTrip({ sections: [list, day] }), list: list.id, day: day.id, a: a.id, b: b.id, c: c.id };
}

describe('useDragOrder', () => {
  it('keeps the dropped order until the server answers, then hands back to the trip', async () => {
    const { trip, list, day, a, b, c } = buildTrip();
    const answer = deferred<TripMutationResult | undefined>();
    const applyOrder = vi.fn(() => answer.promise);
    const { result, rerender } = renderHook(({ t }) => useDragOrder(t, applyOrder), { initialProps: { t: trip } });

    act(() => result.current.start(a));
    expect(result.current.activeId).toBe(a);
    const dropped: Containers = { [list]: [b], [day]: [c, a] };
    act(() => result.current.drop(dropped));
    expect(result.current.activeId).toBeNull();
    expect(result.current.containers).toEqual(dropped);
    expect(applyOrder).toHaveBeenCalledWith(trip, dropped);

    // The cache still holds the old trip (the optimistic write lands a tick later): no snap-back.
    rerender({ t: trip });
    expect(result.current.containers).toEqual(dropped);

    await act(async () => {
      answer.resolve(undefined);
      await answer.promise;
    });
    expect(result.current.containers).toEqual({ [list]: [a, b], [day]: [c] });
  });

  it('does not let a late answer clear the order of a newer drag', async () => {
    const { trip, list, day, a, b, c } = buildTrip();
    const first = deferred<TripMutationResult | undefined>();
    const applyOrder = vi.fn(() => first.promise);
    const { result } = renderHook(() => useDragOrder(trip, applyOrder));

    act(() => result.current.start(a));
    act(() => result.current.drop({ [list]: [b, a], [day]: [c] }));
    act(() => result.current.start(c));
    act(() => result.current.preview({ [list]: [b, a, c], [day]: [] }));
    await act(async () => {
      first.resolve(undefined);
      await first.promise;
    });
    expect(result.current.activeId).toBe(c);
    expect(result.current.containers).toEqual({ [list]: [b, a, c], [day]: [] });
  });

  it('keeps places added during a drag instead of hiding them on drop', () => {
    const { trip, list, day, a, b, c } = buildTrip();
    const applyOrder = vi.fn(() => new Promise<TripMutationResult | undefined>(() => undefined));
    const { result, rerender } = renderHook(({ t }) => useDragOrder(t, applyOrder), { initialProps: { t: trip } });

    act(() => result.current.start(a));
    const added = item(day);
    const withNew = { ...trip, sections: trip.sections.map((s) => (s.id === day ? { ...s, items: [...s.items, added] } : s)) };
    rerender({ t: withNew });
    expect(result.current.containers[day]).toEqual([c, added.id]);

    act(() => result.current.drop({ [list]: [b], [day]: [a, c] }));
    expect(applyOrder).toHaveBeenCalledWith(withNew, { [list]: [b], [day]: [a, c, added.id] });
  });

  it('cancels back to the trip', () => {
    const { trip, list, day, a, b, c } = buildTrip();
    const { result } = renderHook(() => useDragOrder(trip, vi.fn()));
    act(() => result.current.start(a));
    act(() => result.current.preview({ [list]: [b], [day]: [c, a] }));
    act(() => result.current.cancel());
    expect(result.current.containers).toEqual({ [list]: [a, b], [day]: [c] });
  });
});

describe('reconcile', () => {
  it('drops items that disappeared and keeps each item once', () => {
    const { trip, list, day, a, b, c } = buildTrip();
    const gone = '00000000-0000-4000-8000-999999999999';
    expect(reconcile(trip, { [list]: [b, gone, a], [day]: [c, a] })).toEqual({ [list]: [b, a], [day]: [c] });
  });
});
