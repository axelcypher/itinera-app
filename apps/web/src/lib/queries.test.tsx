import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { TripDetail, TripMutationResult } from '@itinera/shared';
import { ToastProvider } from '../components/ui/Toast';
import { trip as makeTrip } from '../test/fixtures';
import { ApiError } from './api';
import { keys, useOptimisticTrip, useTripMutation } from './queries';

function setup(initial: TripDetail) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.trip(initial.id), initial);
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(() => ({ mutate: useTripMutation(initial.id), optimistic: useOptimisticTrip(initial.id) }), {
    wrapper,
  });
  const cached = () => client.getQueryData<TripDetail>(keys.trip(initial.id))!;
  const tripRefetches = () => invalidate.mock.calls.filter(([filters]) => filters?.queryKey?.[0] === 'trip').length;
  return { result, cached, tripRefetches };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useTripMutation', () => {
  const base = makeTrip({ title: 'Start' });
  const answer = (title: string): TripMutationResult => ({ trip: { ...base, title } });

  it('writes the answer of a lone mutation to the cache', async () => {
    const { result, cached, tripRefetches } = setup(base);
    await act(() => result.current.mutate(async () => answer('Neu')));
    expect(cached().title).toBe('Neu');
    expect(tripRefetches()).toBe(0);
  });

  it('never lets an older answer overwrite a newer optimistic state, and refetches once at the end', async () => {
    const { result, cached, tripRefetches } = setup(base);
    const first = deferred<TripMutationResult>();
    const second = deferred<TripMutationResult>();

    let p1!: Promise<unknown>;
    let p2!: Promise<unknown>;
    act(() => {
      result.current.optimistic((t) => ({ ...t, title: 'eins' }));
      p1 = result.current.mutate(() => first.promise);
      result.current.optimistic((t) => ({ ...t, title: 'zwei' }));
      p2 = result.current.mutate(() => second.promise);
    });

    // Answers arrive in reverse order.
    await act(async () => {
      second.resolve(answer('zwei'));
      await p2;
    });
    expect(cached().title).toBe('zwei');
    await act(async () => {
      first.resolve(answer('eins'));
      await p1;
    });
    expect(cached().title).toBe('zwei');
    expect(tripRefetches()).toBe(1);
  });

  it('puts the confirmed trip back when a mutation fails, even if the refetch cannot run', async () => {
    // invalidateQueries is mocked: like being offline, no refetch will repair the cache.
    const { result, cached, tripRefetches } = setup(base);
    let outcome: unknown;
    await act(async () => {
      result.current.optimistic((t) => ({ ...t, title: 'optimistisch' }));
      expect(cached().title).toBe('optimistisch');
      outcome = await result.current.mutate(() => Promise.reject(new ApiError(0, 'network', 'Keine Verbindung')));
    });
    expect(outcome).toBeUndefined();
    expect(cached().title).toBe('Start');
    expect(tripRefetches()).toBe(1);
  });

  it('rolls back to the state before the whole batch when one of overlapping changes fails', async () => {
    const { result, cached } = setup(base);
    const ok = deferred<TripMutationResult>();
    let p1!: Promise<unknown>;
    let p2!: Promise<unknown>;
    act(() => {
      result.current.optimistic((t) => ({ ...t, title: 'eins' }));
      p1 = result.current.mutate(() => ok.promise);
      result.current.optimistic((t) => ({ ...t, title: 'zwei' }));
      p2 = result.current.mutate(() => Promise.reject(new Error('offline')));
    });
    await act(async () => {
      await p2;
      ok.resolve(answer('eins'));
      await p1;
    });
    // The failed change is gone; the refetch (mocked here) brings the server's view of the first one.
    expect(cached().title).toBe('Start');
  });

  it('starts a fresh batch after a successful lone change', async () => {
    const { result, cached } = setup(base);
    await act(async () => {
      result.current.optimistic((t) => ({ ...t, title: 'A' }));
      await result.current.mutate(async () => answer('A'));
    });
    await act(async () => {
      result.current.optimistic((t) => ({ ...t, title: 'B' }));
      await result.current.mutate(() => Promise.reject(new Error('offline')));
    });
    expect(cached().title).toBe('A');
  });
});
