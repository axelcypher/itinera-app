import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Reservation, RouteSegment, TripDetail } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { keys } from '../../lib/queries';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { dayReservations, dayTimeline } from './dayReservations';
import { ReservationDialog } from './ReservationDialog';
import { TravelLeg } from './travel';
import { useDragOrder } from './useDragOrder';
import { useTripActions, type TripActions } from './useTripActions';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

const reservation = (overrides: Partial<Reservation>): Reservation => ({
  id: 'r',
  type: 'other',
  title: '',
  confirmationCode: '',
  startAt: null,
  endAt: null,
  place: null,
  details: {},
  cost: null,
  notes: '',
  createdAt: '',
  ...overrides,
});

describe('day timeline', () => {
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  const breakfast = item(day.id, { startTime: '08:00' });
  const museum = item(day.id, { startTime: '14:00' });
  const note = item(day.id, { type: 'note', place: null, text: 'Tickets' });
  const trip = makeTrip({
    sections: [day],
    reservations: [
      reservation({ id: 'flight', type: 'flight', startAt: '2026-05-01T10:30' }),
      reservation({ id: 'dinner', type: 'restaurant', startAt: '2026-05-01T19:30' }),
      reservation({ id: 'hotel', type: 'lodging', startAt: '2026-04-30T15:00', endAt: '2026-05-03T11:00' }),
    ],
  });

  it('puts reservations between the plan items by time, the night’s lodging on top', () => {
    const rows = dayTimeline([breakfast, museum, note], dayReservations(trip, '2026-05-01')).map((r) =>
      r.kind === 'item' ? r.item.id : r.entry.reservation.id,
    );
    expect(rows).toEqual(['hotel', breakfast.id, 'flight', museum.id, note.id, 'dinner']);
  });

  it('places morning reservations before untimed items and later ones after them', () => {
    const a = item(day.id);
    const rows = dayTimeline([a], dayReservations(trip, '2026-05-01')).map((r) =>
      r.kind === 'item' ? 'item' : r.entry.reservation.id,
    );
    expect(rows).toEqual(['hotel', 'flight', 'item', 'dinner']);
  });
});

describe('TravelLeg', () => {
  const segment: RouteSegment = {
    fromItemId: 'a',
    toItemId: 'b',
    mode: 'DRIVE',
    durationSeconds: 600,
    distanceMeters: 4000,
    polyline: null,
    estimated: false,
    fallbackMode: null,
  };

  it('offers the travel mode of this leg as radio items and reports the choice', async () => {
    const onChangeMode = vi.fn();
    render(
      <TravelLeg
        segment={segment}
        from={place('A')}
        to={place('B')}
        dayMode="DRIVE"
        legMode={null}
        onChangeMode={onChangeMode}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Verkehrsmittel dieser Etappe/ }));
    expect(screen.getByRole('menuitemradio', { name: /Wie der Tag/ })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('menuitemradio', { name: 'Zu Fuß' }));
    expect(onChangeMode).toHaveBeenCalledWith('WALK');
    expect(screen.getByRole('button', { name: /Verkehrsmittel dieser Etappe/ })).toHaveFocus();
  });

  it('says when the car route stands in for a transit leg without a connection', () => {
    const fallback: RouteSegment = { ...segment, mode: 'TRANSIT', polyline: 'abc', fallbackMode: 'DRIVE' };
    const leg = (s: RouteSegment, legMode: 'WALK' | null = null) => (
      <TravelLeg segment={s} from={place('A')} to={place('B')} dayMode="TRANSIT" legMode={legMode} onChangeMode={vi.fn()} />
    );
    const { rerender } = render(leg(fallback));
    // The reason in short on the card, in full on hover.
    expect(screen.getByTitle('Auto-Route – keine ÖPNV-Verbindung gefunden')).toHaveTextContent('Auto-Route (kein ÖPNV)');
    expect(screen.getByText(/10 Min\. · 4 km/)).not.toHaveTextContent('ca.');

    // A leg on its own route says nothing, nor does the old answer while another mode is loading.
    rerender(leg({ ...segment, mode: 'TRANSIT' }));
    expect(screen.queryByText(/Auto-Route/)).not.toBeInTheDocument();
    rerender(leg(fallback, 'WALK'));
    expect(screen.queryByText(/Auto-Route/)).not.toBeInTheDocument();
  });
});

describe('ReservationDialog', () => {
  it('keeps an existing reservation without a date undated', async () => {
    const trip = makeTrip();
    const existing = reservation({ id: 'car', type: 'rental_car', title: 'Sixt' });
    const fetchMock = vi.fn(async () => json({ trip }));
    vi.stubGlobal('fetch', fetchMock);
    const actions = {
      mutate: vi.fn(async (call: () => Promise<unknown>) => {
        await call();
        return { trip };
      }),
    } as unknown as TripActions;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <ReservationDialog trip={trip} actions={actions} reservation={existing} type="rental_car" onClose={vi.fn()} />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText('Abholung')).toHaveValue('');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.startAt).toBeNull();
  });
});

describe('a failed drop', () => {
  it('rolls the cache back and hands the order back to it', async () => {
    const list = section({ type: 'list' });
    const day = section({ type: 'day', date: '2026-05-01', title: '' });
    const a = item(list.id);
    list.items = [a];
    const trip = makeTrip({ sections: [list, day] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'conflict', message: 'veraltet' }, 409)),
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(keys.trip(trip.id), trip);
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );
    const { result } = renderHook(
      () => {
        const actions = useTripActions(trip.id);
        const cached = client.getQueryData<TripDetail>(keys.trip(trip.id))!;
        return { drag: useDragOrder(cached, actions.applyOrder), cached };
      },
      { wrapper },
    );

    act(() => result.current.drag.start(a.id));
    await act(async () => {
      result.current.drag.drop({ [list.id]: [], [day.id]: [a.id] });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(result.current.drag.containers).toEqual({ [list.id]: [a.id], [day.id]: [] }));
    expect(client.getQueryData<TripDetail>(keys.trip(trip.id))!.sections[0]!.items.map((i) => i.id)).toEqual([a.id]);
  });
});
