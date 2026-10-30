import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaceSnapshot, TripMutationResult } from '@itinera/shared';
import { Popover } from '../../components/ui/Popover';
import { ToastProvider, useToast } from '../../components/ui/Toast';
import { routeQueryOptions } from '../../lib/queries';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { ExploreSection } from './ExploreSection';
import { TripUiProvider, useTripUi } from './TripUi';
import type { TripActions } from './useTripActions';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const providers = (client: QueryClient) =>
  function Providers({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );
  };

afterEach(() => vi.unstubAllGlobals());

describe('route requests', () => {
  it('carry order and leg modes, and a mode change gets its own cache key', async () => {
    const day = section({ type: 'day', date: '2026-05-01', title: '' });
    const a = item(day.id, { place: place('A') });
    const b = item(day.id, { place: place('B') });
    day.items = [a, b];
    const trip = makeTrip({ sections: [day] });
    const fetchMock = vi.fn(async () => json({ sectionId: day.id, mode: 'DRIVE', segments: [] }));
    vi.stubGlobal('fetch', fetchMock);

    const before = routeQueryOptions(trip.id, day);
    const walking = { ...day, items: [{ ...a, legMode: 'WALK' as const, legTo: b.id }, b] };
    const after = routeQueryOptions(trip.id, walking);
    expect(after.queryKey).not.toEqual(before.queryKey);

    await new QueryClient().fetchQuery(after);
    const url = String((fetchMock.mock.calls[0] as unknown as [string])[0]);
    expect(url).toContain(`items=${encodeURIComponent(`${a.id},${b.id}`)}`);
    expect(url).toContain(`modes=${encodeURIComponent('WALK,')}`);
  });

  it('carry the travel times entered by hand that still fit their leg', async () => {
    const day = section({ type: 'day', date: '2026-05-01', title: '', travelMode: 'TRANSIT' });
    const a = item(day.id, { place: place('A') });
    const b = item(day.id, { place: place('B') });
    const c = item(day.id, { place: place('C') });
    const timed = { ...a, legMinutes: 135, legMinutesTo: b.id, legMinutesMode: 'TRANSIT' as const };
    const trip = makeTrip({ sections: [day] });
    const fetchMock = vi.fn(async () => json({ sectionId: day.id, mode: 'TRANSIT', segments: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const urlFor = async (items: typeof day.items) => {
      fetchMock.mockClear();
      await new QueryClient().fetchQuery(routeQueryOptions(trip.id, { ...day, items }));
      return decodeURIComponent(String((fetchMock.mock.calls[0] as unknown as [string])[0]));
    };

    const plain = routeQueryOptions(trip.id, { ...day, items: [a, b, c] }).queryKey;
    expect(routeQueryOptions(trip.id, { ...day, items: [timed, b, c] }).queryKey).not.toEqual(plain);
    expect(await urlFor([timed, b, c])).toContain('minutes=135,,');
    // Another next place, or another mode: the time was entered for a different leg.
    expect(await urlFor([timed, c, b])).toContain('minutes=,,');
    expect(await urlFor([{ ...timed, legMode: 'WALK', legTo: b.id }, b, c])).toContain('minutes=,,');
  });
});

describe('Explore', () => {
  const recommendation: PlaceSnapshot = { ...place('Pastéis de Belém'), placeId: 'mock_pasteis_belem' };

  function renderExplore(addItem: TripActions['addItem']) {
    const trip = makeTrip({ sections: [section({ type: 'list', title: 'Orte zum Besuchen' })] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => json(url === '/api/saved-places' ? [] : [recommendation])),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Providers = providers(client);
    render(
      <Providers>
        <ExploreSection trip={trip} actions={{ addItem } as unknown as TripActions} />
      </Providers>,
    );
    return trip;
  }

  it('never offers "+" again while an add settles, and keeps focus on the card', async () => {
    let finish!: (value: TripMutationResult) => void;
    const addItem = vi.fn(() => new Promise<TripMutationResult>((resolve) => (finish = resolve)));
    const trip = renderExplore(addItem as unknown as TripActions['addItem']);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Pastéis de Belém hinzufügen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Orte zum Besuchen' }));

    expect(screen.getByRole('status', { name: 'Wird hinzugefügt' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pastéis de Belém hinzufügen' })).not.toBeInTheDocument();
    await waitFor(() => expect(document.getElementById('explore-action-mock_pasteis_belem')).toHaveFocus());

    // The answer arrives, but the cached trip does not show the place yet (overlapping change).
    await act(async () => finish({ trip }));
    expect(screen.getByRole('img', { name: 'Schon in der Reise' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pastéis de Belém hinzufügen' })).not.toBeInTheDocument();
  });

  it('offers "+" again when the add failed', async () => {
    const addItem = vi.fn(async () => undefined);
    renderExplore(addItem as unknown as TripActions['addItem']);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Pastéis de Belém hinzufügen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Orte zum Besuchen' }));
    expect(await screen.findByRole('button', { name: 'Pastéis de Belém hinzufügen' })).toBeInTheDocument();
  });
});

describe('Popover', () => {
  it('moves focus in, renders outside scroll containers and returns focus on Escape', async () => {
    render(
      <div style={{ overflow: 'auto' }} data-testid="scroller">
        <Popover
          label="Uhrzeit"
          trigger={({ toggle, triggerProps }) => (
            <button onClick={toggle} {...triggerProps}>
              Zeit
            </button>
          )}
        >
          {() => <input aria-label="Von" />}
        </Popover>
      </div>,
    );
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: 'Zeit' });
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Uhrzeit' });
    expect(screen.getByTestId('scroller').contains(dialog)).toBe(false);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Von')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

describe('Toast', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('stays while its action holds keyboard focus, even when the pointer leaves', () => {
    function Harness() {
      const toast = useToast();
      return <button onClick={() => toast.info('Entfernt', { label: 'Rückgängig', onClick: () => undefined })}>auslösen</button>;
    }
    render(
      <ToastProvider>
        <Harness />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('auslösen'));
    const undo = screen.getByRole('button', { name: 'Rückgängig' });
    fireEvent.focus(undo);
    fireEvent.mouseEnter(undo.parentElement!);
    fireEvent.mouseLeave(undo.parentElement!);
    act(() => vi.advanceTimersByTime(30_000));
    expect(screen.getByText('Entfernt')).toBeInTheDocument();
    fireEvent.blur(undo);
    act(() => vi.advanceTimersByTime(8_000));
    expect(screen.queryByText('Entfernt')).not.toBeInTheDocument();
  });
});

describe('TripUi on a phone', () => {
  it('selecting from the map without scroll keeps the map view', () => {
    function Probe({ onState }: { onState: (state: ReturnType<typeof useTripUi>) => void }) {
      const ui = useTripUi();
      useEffect(() => {
        onState(ui);
      });
      return null;
    }
    let state!: ReturnType<typeof useTripUi>;
    render(
      <TripUiProvider>
        <Probe onState={(s) => (state = s)} />
      </TripUiProvider>,
    );
    act(() => state.setMobileMap(true));
    act(() => state.selectItem('x', { scroll: false }));
    expect(state.mobileMap).toBe(true);
    expect(state.selectedItemId).toBe('x');
    act(() => state.selectItem('y', { scroll: true }));
    expect(state.mobileMap).toBe(false);
  });
});
