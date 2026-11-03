import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TripDetail } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { section, trip as makeTrip } from '../../test/fixtures';
import { ExpenseDialog } from './ExpenseDialog';
import { ReservationDialog } from './ReservationDialog';
import { DatesDialog } from './TripHeader';
import type { TripActions } from './useTripActions';

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );

function fakeActions(trip: TripDetail, ok = true) {
  const mutate = vi.fn(async (call: () => Promise<unknown>) => {
    await call();
    return ok ? { trip } : undefined;
  });
  return { actions: { mutate } as unknown as TripActions, mutate };
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('ExpenseDialog', () => {
  const trip = makeTrip({ sections: [section({ type: 'day', date: '2026-05-01', title: '' })] });

  it('refuses an amount that is not a number and does not submit', async () => {
    const { actions, mutate } = fakeActions(trip);
    wrap(<ExpenseDialog trip={trip} actions={actions} expense={null} onClose={vi.fn()} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Betrag/), 'zwölf');
    await user.type(screen.getByLabelText('Wofür?'), 'Essen');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Betrag bitte als Zahl angeben');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('sends German decimals, category and day, then closes', async () => {
    const fetchMock = vi.fn(async () => json({ trip }));
    vi.stubGlobal('fetch', fetchMock);
    const { actions } = fakeActions(trip);
    const onClose = vi.fn();
    wrap(<ExpenseDialog trip={trip} actions={actions} expense={null} onClose={onClose} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Betrag/), '12,50');
    await user.type(screen.getByLabelText('Wofür?'), 'Pastéis');
    await user.click(screen.getByRole('button', { name: 'Essen & Trinken' }));
    await user.selectOptions(screen.getByLabelText('Tag'), '2026-05-01');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ title: 'Pastéis', amount: 12.5, category: 'food', date: '2026-05-01', itemId: null });
  });

  it('splits an amount among people and shows the own part that counts', async () => {
    const fetchMock = vi.fn(async () => json({ trip }));
    vi.stubGlobal('fetch', fetchMock);
    const { actions } = fakeActions(trip);
    const onClose = vi.fn();
    wrap(<ExpenseDialog trip={trip} actions={actions} expense={null} onClose={onClose} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Betrag/), '100');
    await user.type(screen.getByLabelText('Wofür?'), 'Abendessen');
    await user.click(screen.getByRole('button', { name: 'Gleichmäßig teilen' }));
    await user.clear(screen.getByLabelText('Personen, du eingeschlossen'));
    await user.type(screen.getByLabelText('Personen, du eingeschlossen'), '3');
    expect(screen.getByText(/Ins Budget zählt dein Anteil/)).toHaveTextContent('33,33');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ amount: 100, split: { people: 3 } });
  });

  it('refuses an own part above the amount and keeps an existing split', async () => {
    const expense = {
      id: 'e1',
      title: 'Taxi',
      amount: 40,
      category: 'transport' as const,
      date: null,
      itemId: null,
      split: { share: 15 },
      notes: '',
      createdAt: '',
    };
    const { actions, mutate } = fakeActions(trip);
    wrap(<ExpenseDialog trip={trip} actions={actions} expense={expense} onClose={vi.fn()} />);
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: 'Fester Anteil' })).toHaveAttribute('aria-pressed', 'true');
    const share = screen.getByLabelText(/Dein Anteil/);
    expect(share).toHaveValue('15');
    await user.clear(share);
    await user.type(share, '45');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Dein Anteil ist höher als der Betrag');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('stays open when saving fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ trip })),
    );
    const { actions } = fakeActions(trip, false);
    const onClose = vi.fn();
    wrap(<ExpenseDialog trip={trip} actions={actions} expense={null} onClose={onClose} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Betrag/), '3');
    await user.type(screen.getByLabelText('Wofür?'), 'Tram');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Speichern' })).not.toBeDisabled());
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ReservationDialog', () => {
  const trip = makeTrip({ startDate: '2026-05-01', endDate: '2026-05-03' });

  it('refuses a check-out before the check-in', async () => {
    const { actions, mutate } = fakeActions(trip);
    wrap(<ReservationDialog trip={trip} actions={actions} reservation={null} type="lodging" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Check-in'), { target: { value: '2026-05-03T15:00' } });
    fireEvent.change(screen.getByLabelText('Check-out'), { target: { value: '2026-05-01T11:00' } });
    // The browser's own min check would already stop this; the dialog's check is the second line of defence.
    fireEvent.submit(document.getElementById('reservation-form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Check-out liegt vor Check-in');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('sends a flight with its details and cost', async () => {
    const fetchMock = vi.fn(async () => json({ trip }));
    vi.stubGlobal('fetch', fetchMock);
    const { actions } = fakeActions(trip);
    const onClose = vi.fn();
    wrap(<ReservationDialog trip={trip} actions={actions} reservation={null} type="flight" onClose={onClose} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Fluggesellschaft'), 'TAP');
    await user.type(screen.getByLabelText('Flugnummer'), 'TP 571');
    await user.type(screen.getByLabelText('Von'), 'FRA');
    await user.type(screen.getByLabelText('Nach'), 'LIS');
    await user.type(screen.getByLabelText(/Kosten/), '189,90');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({
      type: 'flight',
      title: 'TAP',
      cost: 189.9,
      details: { flightNumber: 'TP 571', from: 'FRA', to: 'LIS' },
    });
    expect(body).not.toHaveProperty('placeId');
  });

  it('offers to share a cost only once there is one', async () => {
    const fetchMock = vi.fn(async () => json({ trip }));
    vi.stubGlobal('fetch', fetchMock);
    const { actions } = fakeActions(trip);
    const onClose = vi.fn();
    wrap(<ReservationDialog trip={trip} actions={actions} reservation={null} type="lodging" onClose={onClose} />);
    const user = userEvent.setup();
    expect(screen.queryByRole('button', { name: 'Gleichmäßig teilen' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/Kosten/), '320');
    await user.click(screen.getByRole('button', { name: 'Gleichmäßig teilen' }));
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ cost: 320, costSplit: { people: 2 } });
  });

  it('takes zones for a flight, so it may land at an earlier local time', async () => {
    const fetchMock = vi.fn(async () => json({ trip }));
    vi.stubGlobal('fetch', fetchMock);
    const { actions } = fakeActions(trip);
    const onClose = vi.fn();
    wrap(<ReservationDialog trip={trip} actions={actions} reservation={null} type="flight" onClose={onClose} />);
    const user = userEvent.setup();
    fireEvent.change(screen.getByLabelText('Abflug'), { target: { value: '2026-05-01T17:00' } });
    fireEvent.change(screen.getByLabelText('Ankunft'), { target: { value: '2026-05-01T06:00' } });
    const departureZone = screen.getByRole('combobox', { name: 'Zeitzone Abflug' });
    expect(departureZone).toHaveAttribute('placeholder', 'Europe/Lisbon');
    await user.type(screen.getByRole('combobox', { name: 'Zeitzone Ankunft' }), 'Pacific/Honolulu');
    await user.type(departureZone, 'Asia/Tokio');
    expect(screen.getByText(/Unbekannte Zeitzone/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Zeitzone Abflug: unbekannte Zeitzone');

    // Eastbound the same local times are impossible (19:00 in Honolulu is the next morning in Tokyo).
    await user.clear(departureZone);
    await user.type(departureZone, 'Pacific/Honolulu');
    const arrivalZone = screen.getByRole('combobox', { name: 'Zeitzone Ankunft' });
    await user.clear(arrivalZone);
    await user.type(arrivalZone, 'Asia/Tokyo');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ankunft liegt vor Abflug');

    await user.clear(departureZone);
    await user.type(departureZone, 'Asia/Tokyo');
    await user.clear(arrivalZone);
    await user.type(arrivalZone, 'Pacific/Honolulu');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({
      startAt: '2026-05-01T17:00',
      endAt: '2026-05-01T06:00',
      details: { startZone: 'Asia/Tokyo', endZone: 'Pacific/Honolulu' },
    });
  });

  it('closes on Escape, but not when Escape only closes the open suggestion list', async () => {
    const onClose = vi.fn();
    const { actions } = fakeActions(trip);
    wrap(<ReservationDialog trip={trip} actions={actions} reservation={null} type="lodging" onClose={onClose} />);
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json([{ placeId: 'mock_hotel_baixa', primaryText: 'Hotel Baixa', secondaryText: '', types: [] }])),
    );
    const search = screen.getByRole('combobox', { name: 'Hotel / Adresse suchen' });
    await user.type(search, 'Hot');
    expect(await screen.findByRole('option', { name: /Hotel Baixa/ })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText('Name'));
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('DatesDialog', () => {
  it('changes the trip zone and refuses unknown ones', async () => {
    const trip = makeTrip();
    const updateTrip = vi.fn(async () => ({ trip }));
    const onClose = vi.fn();
    wrap(<DatesDialog trip={trip} open onClose={onClose} actions={{ updateTrip } as unknown as TripActions} />);
    const user = userEvent.setup();
    const zone = screen.getByRole('combobox', { name: 'Zeitzone vor Ort' });
    expect(zone).toHaveValue('Europe/Lisbon');
    await user.clear(zone);
    await user.type(zone, 'Lissabon');
    expect(screen.getByRole('button', { name: 'Übernehmen' })).toBeDisabled();
    await user.clear(zone);
    await user.type(zone, 'Atlantic/Azores');
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(updateTrip).toHaveBeenCalledWith({ startDate: trip.startDate, endDate: trip.endDate, timeZone: 'Atlantic/Azores' });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
