import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TripDetail } from '@itinera/shared';
import { ToastProvider } from '../components/ui/Toast';
import { keys } from '../lib/queries';
import { item, place, section, trip as makeTrip } from '../test/fixtures';
import { TripPage } from './TripPage';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function buildTrip(): TripDetail {
  const list = section({ type: 'list', title: 'Orte zum Besuchen' });
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  day.items = [
    item(day.id, { place: place('Castelo de São Jorge'), notes: 'früh hin' }),
    item(day.id, { place: place('Alfama', 38.71, -9.13) }),
  ];
  return makeTrip({
    title: 'Lissabon im Mai',
    startDate: '2026-05-01',
    endDate: '2026-05-01',
    sections: [list, day],
    reservations: [
      {
        id: 'r1',
        type: 'lodging',
        title: 'Hotel Baixa',
        confirmationCode: '',
        startAt: '2026-05-01T15:00',
        endAt: '2026-05-02T11:00',
        place: null,
        details: {},
        cost: 200,
        notes: '',
        createdAt: '',
      },
    ],
  });
}

function renderTrip(
  trip: TripDetail,
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  route?: (url: string) => Response,
) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/config')
      return json({
        placesProvider: 'mock',
        mapsApiKey: null,
        mapId: null,
        registrationOpen: false,
        setupTokenRequired: false,
        photos: null,
      });
    if (url.includes('/recommendations') || url === '/api/saved-places') return json([]);
    if (url.includes('/route')) return route ? route(url) : json({ sectionId: '', mode: 'DRIVE', segments: [] });
    return handler(url, init);
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(keys.trip(trip.id), trip);
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={[`/trips/${trip.id}`]}>
          <Routes>
            <Route path="/trips/:tripId" element={<TripPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { client, fetchMock };
}

describe('TripPage', () => {
  beforeEach(() => {
    // jsdom has no layout; the planner only needs these to exist.
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders the Wanderlog-style planner: header, reservations, days with numbered places and the lodging', async () => {
    const trip = buildTrip();
    renderTrip(trip, () => json(trip));
    expect(screen.getByDisplayValue('Lissabon im Mai')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Reservierungen und Anhänge' })).toBeInTheDocument();
    const day = screen.getByRole('region', { name: /Tag 1, Freitag, 1\. Mai/ });
    expect(within(day).getByText('Castelo de São Jorge')).toBeInTheDocument();
    expect(within(day).getByRole('button', { name: 'Castelo de São Jorge verschieben' })).toHaveTextContent('1');
    expect(within(day).getByRole('button', { name: 'Alfama verschieben' })).toHaveTextContent('2');
    // The hotel shows up in the day it is checked into.
    expect(within(day).getByText('Check-in 15:00')).toBeInTheDocument();
    expect(await screen.findByText('Karte nicht verfügbar')).toBeInTheDocument();
  });

  it('shows day totals only for legs that still exist', async () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const [a, b] = day.items;
    const { client } = renderTrip(
      trip,
      () => json(trip),
      () =>
        json({
          sectionId: day.id,
          mode: 'DRIVE',
          segments: [
            {
              fromItemId: a!.id,
              toItemId: b!.id,
              mode: 'DRIVE',
              durationSeconds: 1080,
              distanceMeters: 2300,
              polyline: null,
              estimated: false,
              fallbackMode: null,
              manual: false,
            },
          ],
        }),
    );
    const region = screen.getByRole('region', { name: /Tag 1/ });
    expect(await within(region).findByText(/2 Orte · 18 Min\. auto · 2,3 km/)).toBeInTheDocument();

    // One place moves away: a single place has no route, and the old total must not linger.
    act(() => client.setQueryData(keys.trip(trip.id), { ...trip, sections: [trip.sections[0]!, { ...day, items: [a!] }] }));
    expect(await within(region).findByText('1 Ort')).toBeInTheDocument();
    expect(within(region).queryByText(/18 Min/)).not.toBeInTheDocument();
  });

  it('saves a travel time entered for a leg and counts it in the day total', async () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const [a, b] = day.items;
    const routeUrls: string[] = [];
    const segment = (url: string) => {
      const minutes = /[?&]minutes=(\d+)/.exec(decodeURIComponent(url))?.[1];
      return {
        fromItemId: a!.id,
        toItemId: b!.id,
        mode: 'DRIVE',
        durationSeconds: minutes ? Number(minutes) * 60 : 1080,
        distanceMeters: 2300,
        polyline: null,
        estimated: false,
        fallbackMode: null,
        manual: !!minutes,
      };
    };
    const timed = { ...a!, legMinutes: 135, legMinutesTo: b!.id, legMinutesMode: 'DRIVE' as const };
    const saved = { ...trip, sections: [trip.sections[0]!, { ...day, items: [timed, b!] }] };
    const { fetchMock } = renderTrip(
      trip,
      (_url, init) => (init?.method === 'PATCH' ? json({ trip: saved }) : json(trip)),
      (url) => {
        routeUrls.push(url);
        return json({ sectionId: day.id, mode: 'DRIVE', segments: [segment(url)] });
      },
    );
    const region = screen.getByRole('region', { name: /Tag 1/ });
    const user = userEvent.setup();
    await user.click(await within(region).findByRole('button', { name: 'Fahrzeit 18 Min. ändern' }));
    await user.type(within(region).getByRole('textbox', { name: 'Fahrzeit Castelo de São Jorge → Alfama' }), '2:15{Enter}');

    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')!;
    expect(patch[0]).toBe(`/api/trips/${trip.id}/items/${a!.id}`);
    // The leg as this tab shows it, which the time stays bound to.
    expect(JSON.parse(String(patch[1]!.body))).toEqual({ legMinutes: 135, legMinutesTo: b!.id, legMinutesMode: 'DRIVE' });
    // Shown at once, then counted once the day's legs come back with it.
    expect(within(region).getByText('manuell')).toBeInTheDocument();
    expect(await within(region).findByText(/2 Orte · 2 Std\. 15 Min\. auto · 2,3 km/)).toBeInTheDocument();
    expect(decodeURIComponent(routeUrls.at(-1)!)).toContain('minutes=135,');
  });

  it('keeps the planner when a background refetch fails', async () => {
    const trip = buildTrip();
    const { client } = renderTrip(trip, () => json({ error: 'internal', message: 'kaputt' }, 500));
    await act(() => client.invalidateQueries({ queryKey: keys.trip(trip.id) }));
    await waitFor(() => expect(client.getQueryState(keys.trip(trip.id))?.status).toBe('error'));
    expect(screen.getByDisplayValue('Lissabon im Mai')).toBeInTheDocument();
    expect(screen.queryByText(/konnte nicht geladen werden/)).not.toBeInTheDocument();
  });

  it('removes a place at once and offers to undo it', async () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const castelo = day.items[0]!;
    const without = { ...trip, sections: [trip.sections[0]!, { ...day, items: day.items.slice(1) }] };
    const { fetchMock } = renderTrip(trip, (url, init) => {
      if (init?.method === 'DELETE') return json({ trip: without });
      if (url.endsWith('/restore')) return json({ trip });
      return json(trip);
    });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Optionen für Castelo de São Jorge' }));
    await user.click(screen.getByRole('menuitem', { name: 'Entfernen' }));
    await waitFor(() => expect(screen.queryByText('Castelo de São Jorge')).not.toBeInTheDocument());
    // Focus goes to the next card instead of falling back to the page.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Alfama verschieben' })).toHaveFocus());

    await user.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    expect(await screen.findByText('Castelo de São Jorge')).toBeInTheDocument();
    const restore = fetchMock.mock.calls.find(([url]) => String(url).endsWith(`/items/${castelo.id}/restore`));
    expect(restore?.[1]).toMatchObject({ method: 'POST' });
  });

  it('keeps focus on the time chip after saving a time', async () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const castelo = day.items[0]!;
    const timed = {
      ...trip,
      sections: [trip.sections[0]!, { ...day, items: [{ ...castelo, startTime: '10:00', endTime: '11:00' }, day.items[1]!] }],
    };
    renderTrip(trip, (_url, init) => json(init?.method === 'PATCH' ? { trip: timed } : trip));
    const user = userEvent.setup();
    const region = screen.getByRole('region', { name: /Tag 1/ });
    await user.click(within(region).getAllByRole('button', { name: 'Zeit' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Uhrzeit für Castelo de São Jorge' });
    expect(within(dialog).getByLabelText('Von')).toHaveFocus();
    await user.type(within(dialog).getByLabelText('Von'), '10:00');
    await user.type(within(dialog).getByLabelText('Bis'), '11:00');
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    const chip = await within(region).findByRole('button', { name: '10:00–11:00' });
    await waitFor(() => expect(chip).toHaveFocus());
  });

  it('moves focus to "Neue Liste" when the only list is deleted', async () => {
    const trip = buildTrip();
    const withoutList = { ...trip, sections: [trip.sections[1]!] };
    renderTrip(trip, (_url, init) => json(init?.method === 'DELETE' ? { trip: withoutList } : trip));
    const user = userEvent.setup();
    const list = screen.getByRole('region', { name: 'Orte zum Besuchen' });
    await user.click(within(list).getByRole('button', { name: 'Abschnitt-Optionen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Liste löschen' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Orte zum Besuchen' })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: /Neue Liste/ })).toHaveFocus());
  });

  it('opens a reservation from the day plan', async () => {
    const trip = buildTrip();
    renderTrip(trip, () => json(trip));
    await userEvent.setup().click(screen.getByText('Check-in 15:00'));
    expect(await screen.findByRole('dialog', { name: 'Unterkunft bearbeiten' })).toBeInTheDocument();
  });
});
