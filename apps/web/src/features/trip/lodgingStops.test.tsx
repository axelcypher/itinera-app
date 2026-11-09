import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateItemInput, ReorderItemsInput, RouteSegment, TripDetail } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { keys } from '../../lib/queries';
import { TripPage } from '../../pages/TripPage';
import { item, place, reservation, section, trip as makeTrip } from '../../test/fixtures';
import { dayLegs } from './dayLegs';
import { filterDays } from './filter/placeFilters';
import { tripTimelineDay } from './timeline/tripTimeline';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const hotelPlace = place('Gracery Baixa', 38.7105, -9.1376);
const hotel = reservation({
  id: 'hotel',
  type: 'lodging',
  title: 'Hotel Baixa',
  startAt: '2026-04-30T15:00',
  endAt: '2026-05-03T11:00',
  place: hotelPlace,
});

/** 1 May in Lisbon: the castle, a rest at the hotel, then Alfama. */
function buildTrip(withStop = true): TripDetail {
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  const castle = item(day.id, { place: place('Castelo de São Jorge') });
  const stop = item(day.id, { place: hotelPlace, lodgingId: 'hotel', startTime: '14:00', endTime: '16:00' });
  const alfama = item(day.id, { place: place('Alfama', 38.71, -9.13) });
  day.items = withStop ? [castle, stop, alfama] : [castle, alfama];
  return makeTrip({ startDate: '2026-05-01', endDate: '2026-05-01', sections: [day], reservations: [hotel] });
}

function renderTrip(trip: TripDetail, handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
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
    if (url.includes('/route')) return json({ sectionId: '', mode: 'DRIVE', segments: [] });
    if (url.endsWith('/activity')) return json({ tracks: [], visits: [] });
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
  return fetchMock;
}

const bodyOf = (init?: RequestInit) => JSON.parse(String(init?.body)) as unknown;

describe('stops at the lodging in the plan', () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows a stop under the lodging’s name, without a number, and opens the booking from it', async () => {
    renderTrip(buildTrip(), () => json(buildTrip()));
    const day = screen.getByRole('region', { name: /Tag 1/ });
    expect(within(day).getByRole('button', { name: 'Castelo de São Jorge verschieben' })).toHaveTextContent('1');
    expect(within(day).getByRole('button', { name: 'Alfama verschieben' })).toHaveTextContent('2');
    const stop = within(day).getByRole('button', { name: 'Hotel Baixa verschieben' });
    expect(stop).not.toHaveTextContent(/\d/);
    expect(within(day).getByText('Zwischenstopp in der Unterkunft')).toBeInTheDocument();
    expect(within(day).getByText('14:00–16:00')).toBeInTheDocument();
    // Two places: the stop is none.
    expect(within(day).getByText('2 Orte')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(within(day).getByRole('button', { name: /^Hotel Baixa\s*Zwischenstopp/ }));
    expect(await screen.findByRole('dialog', { name: 'Unterkunft bearbeiten' })).toBeInTheDocument();
  });

  it('adds a stop at the day’s lodging from the button beside the search', async () => {
    const trip = buildTrip(false);
    const fetchMock = renderTrip(trip, () => json({ trip, id: 'new' }, 201));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Zwischenstopp in der Unterkunft (Hotel Baixa)' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/\/sections\/.+\/items$/),
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    const [, init] = fetchMock.mock.calls.find(([url]) => /\/items$/.test(url))!;
    expect(bodyOf(init)).toEqual({ type: 'lodgingStop', reservationId: 'hotel' } satisfies CreateItemInput);
  });

  it('asks which lodging on a day of moving on', async () => {
    const trip = buildTrip(false);
    const next = reservation({
      ...hotel,
      id: 'porto',
      title: 'Hotel Porto',
      startAt: '2026-05-01T17:00',
      endAt: '2026-05-04T10:00',
    });
    trip.reservations = [{ ...hotel, endAt: '2026-05-01T11:00' }, next];
    const fetchMock = renderTrip(trip, () => json({ trip, id: 'new' }, 201));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Zwischenstopp in der Unterkunft' }));
    expect(screen.getByRole('menuitem', { name: 'Hotel Baixa' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Hotel Porto' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => /\/items$/.test(url))).toBe(true));
    const [, init] = fetchMock.mock.calls.find(([url]) => /\/items$/.test(url))!;
    expect(bodyOf(init)).toEqual({ type: 'lodgingStop', reservationId: 'porto' });
  });

  it('adds a stop right after a place from its menu, in one change', async () => {
    const trip = buildTrip(false);
    const [castle, alfama] = trip.sections[0]!.items;
    const created = structuredClone(trip);
    const stop = item(trip.sections[0]!.id, { place: hotelPlace, lodgingId: 'hotel' });
    created.sections[0]!.items = [castle!, alfama!, stop];
    const fetchMock = renderTrip(trip, (url) =>
      /\/items$/.test(url) ? json({ trip: created, id: stop.id }, 201) : json({ trip: created }),
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Optionen für Castelo de São Jorge' }));
    await user.click(screen.getByRole('menuitem', { name: 'Danach Zwischenstopp in der Unterkunft' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/items/order'))).toBe(true));
    const [, init] = fetchMock.mock.calls.find(([url]) => url.endsWith('/items/order'))!;
    expect(bodyOf(init)).toEqual({
      sections: [{ sectionId: trip.sections[0]!.id, itemIds: [castle!.id, stop.id, alfama!.id] }],
    } satisfies ReorderItemsInput);
  });

  it('offers no stop without a lodging with a place', () => {
    const trip = buildTrip(false);
    trip.reservations = [{ ...hotel, place: null }];
    renderTrip(trip, () => json(trip));
    expect(screen.queryByRole('button', { name: /Zwischenstopp in der Unterkunft/ })).not.toBeInTheDocument();
  });
});

describe('stops at the lodging elsewhere', () => {
  it('stand in the timeline under the lodging’s name, the legs named after it, and count as no place', () => {
    const trip = buildTrip();
    const day = trip.sections[0]!;
    const [castle, stop, alfama] = day.items;
    const leg = (from: string, to: string): RouteSegment => ({
      fromItemId: from,
      toItemId: to,
      mode: 'WALK' as const,
      durationSeconds: 600,
      distanceMeters: 800,
      polyline: null,
      estimated: false,
      manual: false,
      fallbackMode: null,
      track: null,
      transit: null,
      lineChoice: null,
    });
    const route = {
      sectionId: day.id,
      mode: 'WALK' as const,
      segments: [leg(castle!.id, stop!.id), leg(stop!.id, alfama!.id)],
      start: null,
      end: null,
    };
    const timeline = tripTimelineDay(trip, { ...day, date: day.date! }, route);
    const label = (e: (typeof timeline.entries)[number]) =>
      e.kind === 'leg' ? `${e.from.name}>${e.to.name}` : e.kind === 'reservation' ? 'lodging' : `${e.kind}:${e.place.name}`;
    expect(timeline.entries.map(label)).toEqual([
      'lodging',
      'place:Castelo de São Jorge',
      'Castelo de São Jorge>Hotel Baixa',
      'stop:Hotel Baixa',
      'Hotel Baixa>Alfama',
      'place:Alfama',
    ]);
    expect(timeline.places).toBe(2);
  });

  it('go by the lodging’s name on the way from the lodging of the night before', () => {
    // Moving on: luggage first to the new hotel in Porto, then the castle.
    const trip = buildTrip(false);
    const porto = reservation({
      ...hotel,
      id: 'porto',
      title: 'Hotel Porto',
      startAt: '2026-05-01T17:00',
      endAt: '2026-05-04T10:00',
    });
    porto.place = place('Porto Grande', 41.15, -8.61);
    trip.reservations = [{ ...hotel, endAt: '2026-05-01T11:00' }, porto];
    const day = trip.sections[0]!;
    const stop = item(day.id, { place: porto.place, lodgingId: 'porto' });
    const legs = dayLegs(trip, day, [stop, ...day.items], undefined);
    expect([legs.start?.ends.from.name, legs.start?.ends.to.name]).toEqual(['Hotel Baixa', 'Hotel Porto']);
  });

  it('are left out of the filter view, which numbers the places as the plan does', () => {
    const days = filterDays(buildTrip(), new Set());
    expect(days[0]!.places.map((p) => [p.place.name, p.number])).toEqual([
      ['Castelo de São Jorge', 1],
      ['Alfama', 2],
    ]);
  });
});
