import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LegRoute, SectionRoute, TransitRide, TripDetail } from '@itinera/shared';
import { ToastProvider } from '../../../components/ui/Toast';
import { keys } from '../../../lib/queries';
import { TripPage } from '../../../pages/TripPage';
import { item, place, reservation, section, trip as makeTrip } from '../../../test/fixtures';
import { TripUiProvider, useTripUi } from '../TripUi';
import { TimelineView } from './TimelineView';
import { legSummary } from '../travel';
import { tripTimelineDay, type TripTimelineEntry } from './tripTimeline';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const leg = (overrides: Partial<LegRoute> = {}): LegRoute => ({
  mode: 'TRANSIT',
  durationSeconds: 18 * 60,
  distanceMeters: 4200,
  polyline: null,
  estimated: false,
  fallbackMode: null,
  manual: false,
  track: null,
  transit: null,
  lineChoice: null,
  ...overrides,
});

const ginza: TransitRide = {
  lineId: 'ginza',
  lineName: '銀座線',
  lineNameEn: 'Ginza Line',
  operator: 'Tokyo Metro',
  color: '#f39700',
  kind: 'subway',
  lineRef: 'G',
  fromStation: 'Asakusa',
  toStation: 'Ueno',
  stops: 3,
  minutes: 6,
  polyline: '',
};

/** Two days in two stages: Tokyo (with legs, lodgings and a train) and Kyoto (one place, the night's ryokan). */
function buildTrip() {
  const tokyo = section({
    type: 'day',
    date: '2026-05-01',
    title: '',
    stageTitle: 'Tokio',
    subtitle: 'Asakusa',
    travelMode: 'TRANSIT',
  });
  const kyoto = section({ type: 'day', date: '2026-05-02', title: '', stageTitle: 'Kyoto', travelMode: 'WALK' });
  const sensoji = item(tokyo.id, {
    place: { ...place('Senso-ji', 35.71, 139.79), category: 'Tempel' },
    startTime: '09:45',
    endTime: '11:45',
  });
  const tickets = item(tokyo.id, { type: 'note', place: null, text: 'Tickets abholen' });
  const asakusa = item(tokyo.id, { place: place('Mittag Asakusa', 35.712, 139.796), startTime: '12:30' });
  tokyo.items = [sensoji, tickets, asakusa];
  const inari = item(kyoto.id, { place: place('Fushimi Inari', 34.97, 135.77) });
  kyoto.items = [inari];
  const gracery = reservation({
    id: 'gracery',
    type: 'lodging',
    title: 'Hotel Gracery',
    startAt: '2026-04-30T15:00',
    endAt: '2026-05-01T10:00',
    place: place('Hotel Gracery', 35.69, 139.7),
  });
  const train = reservation({
    id: 'train',
    type: 'transport',
    title: 'Shinkansen Nozomi',
    startAt: '2026-05-01T15:00',
    endAt: '2026-05-01T17:15',
    details: { from: 'Tokio', to: 'Kyoto' },
  });
  const ryokan = reservation({
    id: 'ryokan',
    type: 'lodging',
    title: 'Ryokan Sakura',
    startAt: '2026-05-01T18:00',
    endAt: '2026-05-03T10:00',
    place: place('Ryokan Sakura', 35.0, 135.76),
  });
  const trip = makeTrip({
    title: 'Japan im Mai',
    startDate: '2026-05-01',
    endDate: '2026-05-02',
    timeZone: 'Asia/Tokyo',
    sections: [tokyo, kyoto],
    reservations: [gracery, train, ryokan],
  });
  // What the route answers for the Tokyo day: the way between its places and those to and from its lodgings.
  const tokyoRoute: SectionRoute = {
    sectionId: tokyo.id,
    mode: 'TRANSIT',
    segments: [
      {
        ...leg({
          transit: {
            network: 'japan',
            minutes: 18,
            walkMeters: 300,
            localMeters: 0,
            rides: [ginza],
            polyline: '',
            distanceMeters: 4200,
            chosen: false,
          },
        }),
        fromItemId: sensoji.id,
        toItemId: asakusa.id,
      },
    ],
    start: {
      ...leg({ mode: 'WALK', durationSeconds: 25 * 60, distanceMeters: 1900 }),
      from: { type: 'lodging', id: 'gracery' },
      to: { type: 'place', id: sensoji.id },
    },
    end: {
      ...leg({ mode: 'TRANSIT', durationSeconds: 3 * 3600, distanceMeters: 450_000, manual: true }),
      from: { type: 'place', id: asakusa.id },
      to: { type: 'lodging', id: 'ryokan' },
    },
  };
  return { trip, tokyo, kyoto, sensoji, asakusa, tickets, train, tokyoRoute };
}

const describeEntry = (entry: TripTimelineEntry) =>
  entry.kind === 'place'
    ? `${entry.number}:${entry.place.name}`
    : entry.kind === 'stop'
      ? `stop:${entry.place.name}`
      : entry.kind === 'leg'
        ? `leg:${entry.from.name}>${entry.to.name}`
        : `${entry.dayReservation.label}:${entry.dayReservation.reservation.id}`;

describe('tripTimelineDay', () => {
  it('lays the day out in the plan’s order: legs after their places, reservations by time, without notes', () => {
    const { trip, tokyo, tokyoRoute } = buildTrip();
    const day = tripTimelineDay(trip, { ...tokyo, date: tokyo.date! }, tokyoRoute);
    expect(day.entries.map(describeEntry)).toEqual([
      'leg:Hotel Gracery>Senso-ji',
      '1:Senso-ji',
      'leg:Senso-ji>Mittag Asakusa',
      'Check-out:gracery',
      '2:Mittag Asakusa',
      'leg:Mittag Asakusa>Ryokan Sakura',
      'Abfahrt:train',
      'Check-in:ryokan',
    ]);
    expect(day.places).toBe(2);
    expect(day.travel).toEqual({
      seconds: 25 * 60 + 18 * 60 + 3 * 3600,
      meters: 1900 + 4200 + 450_000,
      legs: 3,
      estimated: false,
    });
  });

  it('shows no legs before the route has answered, and the night’s lodging on top of a later day', () => {
    const { trip, tokyo, kyoto } = buildTrip();
    const waiting = tripTimelineDay(trip, { ...tokyo, date: tokyo.date! }, undefined);
    expect(waiting.entries.some((e) => e.kind === 'leg')).toBe(false);
    expect(waiting.travel.legs).toBe(0);
    const second = tripTimelineDay(trip, { ...kyoto, date: kyoto.date! }, undefined);
    expect(second.entries.map(describeEntry)).toEqual(['Übernachtung:ryokan', '1:Fushimi Inari']);
  });
});

describe('legSummary (shared by the itinerary and the timeline)', () => {
  const munich = place('München', 48.1, 11.5);
  const lisbon = place('Lissabon', 38.7, -9.1);
  it('words a planned transit leg as approximate and an estimate over 1000 km as a flight', () => {
    expect(
      legSummary(
        leg({
          transit: {
            network: 'japan',
            minutes: 18,
            walkMeters: 0,
            localMeters: 0,
            rides: [],
            polyline: '',
            distanceMeters: 4200,
            chosen: false,
          },
        }),
        lisbon,
        lisbon,
      ),
    ).toEqual({
      duration: 'ca. 18 Min.',
      distance: '4,2 km',
      flight: false,
    });
    expect(legSummary(leg({ estimated: true, distanceMeters: 1_500_000, durationSeconds: 4 * 3600 }), munich, lisbon)).toEqual({
      duration: 'ca. 4 Std.',
      distance: 'ca. 1.500 km',
      flight: true,
    });
  });

  it('takes a time entered by hand as exact and no flight, its distance then the great circle', () => {
    expect(
      legSummary(leg({ estimated: true, manual: true, distanceMeters: 1_500_000, durationSeconds: 3 * 3600 }), munich, lisbon),
    ).toEqual({ duration: '3 Std.', distance: 'Luftlinie 1.500 km', flight: false });
  });
});

describe('TimelineView', () => {
  let routeFails = false;
  beforeEach(() => {
    routeFails = false;
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderView(trip: TripDetail, routes: Record<string, SectionRoute>) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (routeFails) return json({ error: 'kaputt' }, 500);
        const sectionId = /sections\/([^/]+)\/route/.exec(url)?.[1] ?? '';
        return json(routes[sectionId] ?? { sectionId, mode: 'WALK', segments: [], start: null, end: null });
      }),
    );
    const onOpen = vi.fn();
    let ui: ReturnType<typeof useTripUi> | null = null;
    function Probe() {
      ui = useTripUi();
      return null;
    }
    const wrap = (children: ReactNode) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TripUiProvider>
          <Probe />
          {children}
        </TripUiProvider>
      </QueryClientProvider>
    );
    render(wrap(<TimelineView trip={trip} onOpenReservation={onOpen} />));
    return { onOpen, ui: () => ui! };
  }

  it('shows the trip day by day under its stages, with places, times, legs, lodgings and reservations', async () => {
    const { trip, tokyo, tokyoRoute } = buildTrip();
    renderView(trip, { [tokyo.id]: tokyoRoute });
    expect(screen.getByRole('heading', { level: 2, name: 'Zeitstrahl' })).toBeInTheDocument();
    expect(screen.getByText(/2 Tage/)).toBeInTheDocument();
    const tokio = screen.getByRole('region', { name: 'Tokio' });
    const day = within(tokio).getByRole('region', { name: 'Tag 1 · Freitag, 1. Mai' });
    expect(within(day).getByText('Asakusa')).toBeInTheDocument();
    const list = within(day).getByRole('list', { name: 'Ablauf Tag 1' });

    // The legs come with the route: mode, time (about, for a planned transit leg), distance and the line ridden.
    expect(await within(list).findByLabelText('Weg Senso-ji → Mittag Asakusa: ÖPNV, ca. 18 Min., 4,2 km')).toBeInTheDocument();
    expect(within(list).getByText('Ginza Line')).toBeInTheDocument();
    expect(within(list).getByLabelText('Weg Hotel Gracery → Senso-ji: Zu Fuß, 25 Min., 1,9 km')).toHaveTextContent(
      'von Hotel Gracery',
    );
    // A time entered by hand is no estimate.
    expect(within(list).getByLabelText('Weg Mittag Asakusa → Ryokan Sakura: ÖPNV, 3 Std. (manuell), 450 km')).toHaveTextContent(
      'zu Ryokan Sakura',
    );
    expect(within(list).getByLabelText(/^Weg Mittag Asakusa → Ryokan Sakura/)).toHaveTextContent('manuell');

    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(8);
    expect(rows[1]).toHaveTextContent('09:45');
    expect(rows[1]).toHaveTextContent('Senso-ji');
    expect(rows[1]).toHaveTextContent('bis 11:45');
    expect(rows[1]).toHaveTextContent('Tempel');
    expect(rows[3]).toHaveTextContent('10:00Check-out');
    expect(rows[4]).toHaveTextContent('12:30');
    expect(rows[6]).toHaveTextContent('15:00');
    expect(rows[6]).toHaveTextContent('AbfahrtShinkansen Nozomi · Tokio → Kyotobis 17:15');
    expect(rows[7]).toHaveTextContent('18:00Check-in');
    // Notes stay in the plan.
    expect(screen.queryByText('Tickets abholen')).not.toBeInTheDocument();
    // What the day adds up to.
    expect(within(day).getByText('2 Orte · 3 Std. 43 Min. unterwegs · 456 km')).toBeInTheDocument();

    const kyoto = screen.getByRole('region', { name: 'Kyoto' });
    const second = within(kyoto).getByRole('list', { name: 'Ablauf Tag 2' });
    expect(within(second).getAllByRole('listitem')[0]).toHaveTextContent('Übernachtung');
    expect(within(second).getByText('Fushimi Inari')).toBeInTheDocument();
  });

  it('lets a transit station step back and a highlight stand out, and names restaurants', () => {
    const { trip, tokyo, sensoji, asakusa } = buildTrip();
    tokyo.items = tokyo.items.map((i) =>
      i.id === sensoji.id
        ? { ...i, placeKind: 'highlight' as const, restaurant: true }
        : i.id === asakusa.id
          ? { ...i, placeKind: 'transit' as const, endTime: '13:30', restaurant: true }
          : i,
    );
    renderView(trip, {});
    const list = screen.getByRole('list', { name: 'Ablauf Tag 1' });
    const row = (name: string) => within(list).getByText(name).closest('[data-place-kind]')!;
    expect(row('Senso-ji')).toHaveAttribute('data-place-kind', 'highlight');
    expect(row('Senso-ji')).toHaveTextContent('Highlight');
    // Marked as a restaurant too, whatever its kind; a transit station never is one.
    expect(row('Senso-ji')).toHaveTextContent('Restaurant');
    expect(row('Mittag Asakusa')).not.toHaveTextContent('Restaurant');
    expect(row('Mittag Asakusa')).toHaveAttribute('data-place-kind', 'transit');
    // Changing trains: no stay (the kept end stays out) and no category, a quiet line.
    expect(row('Mittag Asakusa')).toHaveTextContent('Umstieg');
    expect(row('Mittag Asakusa')).not.toHaveTextContent('bis 13:30');
    // Nor is it one of the day's or the stage's places.
    const day = screen.getByRole('region', { name: 'Tag 1 · Freitag, 1. Mai' });
    expect(within(day).getAllByText(/^1 Ort( ·|$)/)).toHaveLength(1);
    expect(screen.getByText('1. Mai · 1 Tag · 1 Ort')).toBeInTheDocument();
  });

  it('shows a place on the map with a click and opens it in the itinerary with a double click or its button', async () => {
    const { trip, tokyo, tokyoRoute, sensoji, asakusa } = buildTrip();
    const { ui } = renderView(trip, { [tokyo.id]: tokyoRoute });
    const user = userEvent.setup();
    ui().setView('timeline');

    const place = screen.getByRole('button', { name: /^Senso-ji/, pressed: false });
    await user.click(place);
    expect(place).toHaveAttribute('aria-pressed', 'true');
    expect(ui().selectedItemId).toBe(sensoji.id);
    // Still the timeline: a click only picks it on the map.
    expect(ui().view).toBe('timeline');

    await user.dblClick(screen.getByRole('button', { name: /^Mittag Asakusa/, pressed: false }));
    expect(ui().view).toBe('plan');
    expect(ui().selectedItemId).toBe(asakusa.id);

    ui().setView('timeline');
    await user.click(screen.getByRole('button', { name: 'Senso-ji im Reiseplan öffnen' }));
    await waitFor(() => expect(ui().view).toBe('plan'));
    expect(ui().selectedItemId).toBe(sensoji.id);
  });

  it('opens a reservation and shows a single day on the map', async () => {
    const { trip, tokyo, train } = buildTrip();
    const { onOpen, ui } = renderView(trip, {});
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Abfahrt/ }));
    expect(onOpen).toHaveBeenCalledWith(train);

    const only = screen.getByRole('button', { name: 'Nur Tag 1 auf der Karte' });
    await user.click(only);
    expect(ui().mapSectionId).toBe(tokyo.id);
    const all = screen.getByRole('button', { name: 'Alle Tage auf der Karte' });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    await user.click(all);
    expect(ui().mapSectionId).toBeNull();
  });

  it('lets the map follow a place its day filter hides, from a day or from a stage', async () => {
    const { trip, tokyo, kyoto } = buildTrip();
    const { ui } = renderView(trip, {});
    const user = userEvent.setup();
    const inari = kyoto.items[0]!;
    await user.click(screen.getByRole('button', { name: 'Nur Tag 1 auf der Karte' }));
    await user.click(screen.getByRole('button', { name: /^Fushimi Inari/, pressed: false }));
    expect(ui().selectedItemId).toBe(inari.id);
    expect(ui().mapFilter).toEqual({ kind: 'day', id: kyoto.id });

    act(() => ui().setMapFilter({ kind: 'stage', id: tokyo.id }));
    await user.click(screen.getByRole('button', { name: /^Fushimi Inari/, pressed: true }));
    expect(ui().mapFilter).toBeNull();
    // A place the filter shows leaves it alone.
    act(() => ui().setMapFilter({ kind: 'stage', id: tokyo.id }));
    await user.click(screen.getByRole('button', { name: /^Senso-ji/, pressed: false }));
    expect(ui().mapFilter).toEqual({ kind: 'stage', id: tokyo.id });
  });

  it('shows a flight over midnight, a day room, a moving day without places and an empty day', async () => {
    const days = ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05'].map((date) =>
      section({ type: 'day', date, title: '' }),
    );
    const trip = makeTrip({
      startDate: '2026-06-01',
      endDate: '2026-06-05',
      sections: days,
      reservations: [
        reservation({
          id: 'flight',
          type: 'flight',
          title: 'JAL',
          startAt: '2026-06-01T22:00',
          endAt: '2026-06-02T06:30',
          details: { flightNumber: 'JL 408' },
        }),
        reservation({
          id: 'dayroom',
          type: 'lodging',
          title: 'Tageszimmer',
          startAt: '2026-06-02T12:00',
          endAt: '2026-06-02T16:00',
        }),
        reservation({
          id: 'a',
          type: 'lodging',
          title: 'Hotel A',
          startAt: '2026-06-02T18:00',
          endAt: '2026-06-03T10:00',
          place: place('Hotel A', 35.68, 139.76),
        }),
        reservation({
          id: 'b',
          type: 'lodging',
          title: 'Hotel B',
          startAt: '2026-06-03T15:00',
          endAt: '2026-06-04T09:00',
          place: place('Hotel B', 35.0, 135.76),
        }),
      ],
    });
    const move: SectionRoute = {
      sectionId: days[2]!.id,
      mode: 'TRANSIT',
      segments: [],
      start: null,
      end: {
        ...leg({ durationSeconds: 3 * 3600, distanceMeters: 450_000 }),
        from: { type: 'lodging', id: 'a' },
        to: { type: 'lodging', id: 'b' },
      },
    };
    renderView(trip, { [days[2]!.id]: move });
    const rowsOf = (number: number) =>
      within(screen.getByRole('list', { name: `Ablauf Tag ${number}` }))
        .getAllByRole('listitem')
        .map((row) => row.textContent);

    // The flight starts on its day with its arrival the next morning, and arrives there.
    expect(rowsOf(1)).toEqual(['22:00AbflugJAL · JL 408bis Di. 2.6. 06:30']);
    // A room for the day says when it ends; a night's check-out has its own row the next day.
    expect(rowsOf(2)).toEqual(['06:30AnkunftJAL · JL 408', '12:00Check-inTageszimmerbis 16:00', '18:00Check-inHotel A']);
    // Moving on without places: the way from one hotel to the next sits before the check-in.
    expect(await screen.findByLabelText('Weg Hotel A → Hotel B: ÖPNV, 3 Std., 450 km')).toBeInTheDocument();
    expect(rowsOf(3)).toEqual([
      '10:00Check-outHotel A',
      expect.stringContaining('von Hotel A zu Hotel B'),
      '15:00Check-inHotel B',
    ]);
    expect(rowsOf(4)).toEqual(['09:00Check-outHotel B']);
    const empty = screen.getByRole('region', { name: 'Tag 5 · Freitag, 5. Juni' });
    expect(within(empty).getByText('Noch nichts geplant.')).toBeInTheDocument();
    expect(within(empty).queryByRole('list')).not.toBeInTheDocument();
  });

  it('says so when the travel times cannot be had', async () => {
    routeFails = true;
    const { trip } = buildTrip();
    renderView(trip, {});
    expect(await screen.findAllByText('Fahrzeiten gerade nicht verfügbar')).toHaveLength(2);
    // The day itself still shows.
    expect(screen.getByText('Senso-ji')).toBeInTheDocument();
  });

  it('marks a leg Google could not route as the car route standing in, and a far one as an estimated flight', async () => {
    const { trip, tokyo, tokyoRoute } = buildTrip();
    const segment = tokyoRoute.segments[0]!;
    const route: SectionRoute = {
      ...tokyoRoute,
      segments: [{ ...segment, transit: null, fallbackMode: 'DRIVE', distanceMeters: 5000 }],
      start: { ...tokyoRoute.start!, estimated: true, distanceMeters: 1_500_000, durationSeconds: 4 * 3600 },
    };
    // The hotel is far away, so the way from it is estimated as a flight.
    trip.reservations[0] = { ...trip.reservations[0]!, place: place('Hotel Gracery', 48.1, 11.5) };
    renderView(trip, { [tokyo.id]: route });
    expect(
      await screen.findByLabelText('Weg Senso-ji → Mittag Asakusa: ÖPNV, Auto-Route (kein ÖPNV), 18 Min., 5 km'),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText('Weg Hotel Gracery → Senso-ji: Zu Fuß, Flug (geschätzt), ca. 4 Std., ca. 1.500 km'),
    ).toBeInTheDocument();
  });
});

describe('switching between the itinerary and the timeline', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('switches the left pane with the header button and the left rail', async () => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    const { trip } = buildTrip();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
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
        if (url.endsWith('/activity')) return json({ tracks: [], visits: [] });
        if (url.includes('/route')) return json({ sectionId: '', mode: 'WALK', segments: [], start: null, end: null });
        return json(trip);
      }),
    );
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
    const user = userEvent.setup();
    const main = screen.getByRole('main');
    expect(within(main).getByRole('heading', { name: 'Reservierungen und Anhänge' })).toBeInTheDocument();

    // The header button (small screens) toggles between the two.
    const header = screen.getAllByRole('button', { name: 'Zeitstrahl' }).find((b) => b.hasAttribute('aria-pressed'))!;
    await user.click(header);
    expect(header).toHaveAttribute('aria-pressed', 'true');
    expect(within(main).getByRole('heading', { level: 2, name: 'Zeitstrahl' })).toBeInTheDocument();
    expect(within(main).queryByRole('heading', { name: 'Reservierungen und Anhänge' })).not.toBeInTheDocument();
    await user.click(header);
    expect(within(main).getByRole('heading', { name: 'Reservierungen und Anhänge' })).toBeInTheDocument();

    // The left rail has it next to the itinerary, the budget and the statistics.
    const rail = screen.getByRole('navigation', { name: 'Reise-Navigation' });
    await user.click(within(rail).getByRole('button', { name: 'Zeitstrahl' }));
    expect(within(rail).getByRole('button', { name: 'Zeitstrahl' })).toHaveAttribute('aria-current', 'true');
    expect(within(main).getByRole('heading', { level: 2, name: 'Zeitstrahl' })).toBeInTheDocument();
    await user.click(within(rail).getByRole('button', { name: 'Reiseplan' }));
    expect(within(main).getByRole('heading', { name: 'Reservierungen und Anhänge' })).toBeInTheDocument();
  });
});
