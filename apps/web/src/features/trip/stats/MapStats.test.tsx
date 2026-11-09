import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TripDetail, TripStats } from '@itinera/shared';
import { ToastProvider } from '../../../components/ui/Toast';
import { keys } from '../../../lib/queries';
import { item, place, section, trip as makeTrip } from '../../../test/fixtures';
import { TripMap } from '../TripMap';
import { TripUiProvider, useTripUi } from '../TripUi';
import type { TripActions } from '../useTripActions';

const fakeMap = {
  fitBounds: vi.fn(),
  setCenter: vi.fn(),
  setZoom: vi.fn(),
  panTo: vi.fn(),
  panBy: vi.fn(),
  getBounds: vi.fn(() => ({ contains: () => true })),
  getDiv: vi.fn(() => ({ offsetWidth: 800, offsetHeight: 600 })),
  getCenter: vi.fn(() => ({ toJSON: () => ({ lat: 38.7, lng: -9.14 }) })),
  getZoom: vi.fn(() => 14),
  moveCamera: vi.fn(),
};
vi.mock('@vis.gl/react-google-maps', () => ({
  APIProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  Map: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  AdvancedMarker: ({ title }: { title: string }) => <span>{title}</span>,
  RenderingType: { RASTER: 'RASTER', VECTOR: 'VECTOR' },
  useMap: () => fakeMap,
}));

// deck.gl needs WebGL, which jsdom does not have: the lazily loaded module is replaced.
const { heatmap, createHeatmap } = vi.hoisted(() => {
  const heatmap = { setPoints: vi.fn(), destroy: vi.fn() };
  return { heatmap, createHeatmap: vi.fn((_map: unknown) => heatmap) };
});
vi.mock('./deckHeatmap', () => ({ createHeatmap }));

const ALBUM = 'album-1';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const PHOTO_STATS: TripStats = {
  photos: {
    heat: [
      { lat: 38.714, lng: -9.134, date: '2026-05-01', weight: 3 },
      { lat: 38.712, lng: -9.13, date: '2026-05-02', weight: 1 },
      { lat: 38.714, lng: -9.134, date: '2026-05-02', weight: 2 },
    ],
    total: 1234,
    located: 6,
    byDate: [{ date: '2026-05-01', count: 900 }],
  },
  photosError: null,
};

function buildTrip(album: string | null = ALBUM): TripDetail {
  const day1 = section({ type: 'day', date: '2026-05-01', title: '' });
  const day2 = section({ type: 'day', date: '2026-05-02', title: '' });
  day1.items = [item(day1.id, { place: place('Castelo', 38.714, -9.134), startTime: '10:00', endTime: '12:00' })];
  day2.items = [item(day2.id, { place: place('Alfama', 38.712, -9.13) })];
  return makeTrip({ sections: [day1, day2], photoAlbumId: album });
}

let stats: { body: unknown; status: number };
const statsRequests = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes(`/stats`)).length;

function renderMap(trip: TripDetail) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.config, {
    placesProvider: 'mock',
    mapsApiKey: 'browser-key',
    mapId: null,
    registrationOpen: false,
    setupTokenRequired: false,
    photos: { webUrl: 'https://immich.example.net' },
  });
  const tree = (t: TripDetail) => (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <TripUiProvider>
          <StatsPageSwitch />
          <TripMap trip={t} actions={{} as TripActions} onOpenReservation={vi.fn()} />
        </TripUiProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
  const view = render(tree(trip));
  return { ...view, rerender: (t: TripDetail) => view.rerender(tree(t)) };
}

/** Stands in for the left rail: opens and closes the statistics page, which the map follows. */
function StatsPageSwitch() {
  const ui = useTripUi();
  return (
    <button aria-pressed={ui.view === 'stats'} onClick={() => ui.setView(ui.view === 'stats' ? 'plan' : 'stats')}>
      Statistik-Seite
    </button>
  );
}

const statsPage = () => screen.getByRole('button', { name: 'Statistik-Seite' });
const panel = () => screen.getByRole('region', { name: 'Statistiken' });

describe('map statistics', () => {
  beforeEach(() => {
    stats = { body: PHOTO_STATS, status: 200 };
    vi.stubGlobal('google', {
      maps: {
        LatLngBounds: class {
          extend() {}
        },
        Polyline: class {},
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/stats')) return json(stats.body, stats.status);
        if (url.includes('/saved-places')) return json([]);
        if (url.endsWith('/activity')) return json({ tracks: [], visits: [] });
        return json({});
      }),
    );
    createHeatmap.mockClear();
    heatmap.setPoints.mockClear();
    heatmap.destroy.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it('stays away while the statistics page is closed: the planner map, no button of its own, nothing loaded', () => {
    renderMap(buildTrip());
    expect(statsPage()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('button', { name: 'Statistiken' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Statistiken' })).not.toBeInTheDocument();
    expect(statsRequests()).toBe(0);
    expect(createHeatmap).not.toHaveBeenCalled();
  });

  it('shows cards and a photo heatmap while the statistics page is open', async () => {
    const user = userEvent.setup();
    const view = renderMap(buildTrip());
    await user.click(statsPage());

    expect(await within(panel()).findByText('Heatmap aus 6 Fotos mit Standort')).toBeInTheDocument();
    expect(within(panel()).getByText('Fotos im Album').previousSibling).toHaveTextContent('1.234');
    expect(within(panel()).getByText('Reisetage').previousSibling).toHaveTextContent('2');
    // All days: the same spot on two days is one point with both days' weight.
    await waitFor(() =>
      expect(heatmap.setPoints).toHaveBeenLastCalledWith([
        { lat: 38.714, lng: -9.134, weight: 5 },
        { lat: 38.712, lng: -9.13, weight: 1 },
      ]),
    );
    expect(createHeatmap).toHaveBeenCalledWith(fakeMap);
    // The heat never moves the map.
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);

    // Leaving the page takes the map back to planning.
    await user.click(statsPage());
    expect(screen.queryByRole('region', { name: 'Statistiken' })).not.toBeInTheDocument();
    view.unmount();
    expect(heatmap.destroy).toHaveBeenCalledTimes(1);
  });

  it('keeps one overlay for the map: closing empties it, opening again reuses it', async () => {
    const user = userEvent.setup();
    const view = renderMap(buildTrip());
    await user.click(statsPage());
    await waitFor(() => expect(heatmap.setPoints).toHaveBeenLastCalledWith(expect.arrayContaining([expect.anything()])));

    await user.click(statsPage());
    expect(heatmap.setPoints).toHaveBeenLastCalledWith([]);
    await user.click(statsPage());
    await waitFor(() => expect(heatmap.setPoints.mock.lastCall?.[0]).toHaveLength(2));
    expect(createHeatmap).toHaveBeenCalledTimes(1);
    expect(heatmap.destroy).not.toHaveBeenCalled();
    view.unmount();
    expect(heatmap.destroy).toHaveBeenCalledTimes(1);
  });

  it('filters the heat and its caption to the day the map shows', async () => {
    const user = userEvent.setup();
    renderMap(buildTrip());
    await user.click(statsPage());
    await waitFor(() => expect(heatmap.setPoints).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Tag 2' }));
    expect(heatmap.setPoints).toHaveBeenLastCalledWith([
      { lat: 38.712, lng: -9.13, weight: 1 },
      { lat: 38.714, lng: -9.134, weight: 2 },
    ]);
    expect(within(panel()).getByText('Heatmap aus 3 Fotos mit Standort an diesem Tag')).toBeInTheDocument();
  });

  it('follows a stage: its days’ heat, caption and cards', async () => {
    const user = userEvent.setup();
    const trip = buildTrip();
    const day3 = section({ type: 'day', date: '2026-05-03', title: '' });
    day3.items = [item(day3.id, { place: place('Belém', 38.69, -9.21) })];
    // The stage runs from the second day to the end.
    trip.sections = [trip.sections[0]!, { ...trip.sections[1]!, stageTitle: 'Altstadt' }, day3];
    trip.endDate = '2026-05-03';
    trip.expenses = [
      {
        id: 'e1',
        title: 'Fado',
        amount: 40,
        category: 'food',
        date: '2026-05-02',
        itemId: null,
        split: null,
        notes: '',
        createdAt: '',
      },
      {
        id: 'e2',
        title: 'Tram',
        amount: 3,
        category: 'transport',
        date: '2026-05-01',
        itemId: null,
        split: null,
        notes: '',
        createdAt: '',
      },
      { id: 'e3', title: 'SIM', amount: 10, category: 'other', date: null, itemId: null, split: null, notes: '', createdAt: '' },
    ];
    stats = {
      body: {
        ...PHOTO_STATS,
        photos: { ...PHOTO_STATS.photos!, byDate: [...PHOTO_STATS.photos!.byDate, { date: '2026-05-02', count: 30 }] },
      },
      status: 200,
    };
    renderMap(trip);
    await user.click(statsPage());
    await waitFor(() => expect(heatmap.setPoints).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: 'Etappe Altstadt' }));
    // The first day's photos stay off; the stage's days are summed per spot.
    expect(heatmap.setPoints).toHaveBeenLastCalledWith([
      { lat: 38.712, lng: -9.13, weight: 1 },
      { lat: 38.714, lng: -9.134, weight: 2 },
    ]);
    expect(within(panel()).getByText('Heatmap aus 3 Fotos mit Standort in der Etappe „Altstadt“')).toBeInTheDocument();
    expect(within(panel()).getByText('Reisetage').previousSibling).toHaveTextContent('2');
    expect(within(panel()).getByText(/^Etappe Altstadt · /)).toBeInTheDocument();
    expect(within(panel()).getByText('geplante Orte').previousSibling).toHaveTextContent('2');
    expect(within(panel()).getByText('Fotos in dieser Etappe').previousSibling).toHaveTextContent('30');
    // Expenses by their date, and said what was left out.
    const budget = within(panel()).getByText('Ausgaben in dieser Etappe');
    expect(budget.previousSibling?.textContent?.replace(/\s/g, ' ')).toBe('40 €');
    expect(budget.nextSibling).toHaveTextContent('nach Datum, Unterkünfte je Nacht · nicht mitgezählt: 1 ohne Datum');

    // Back to the whole trip.
    await user.click(screen.getByRole('button', { name: 'Alle' }));
    expect(within(panel()).getByText('Reisetage').previousSibling).toHaveTextContent('3');
    expect(within(panel()).getByText('Ausgaben')).toBeInTheDocument();
  });

  it('without an album: heat from the days’ places, said so, no photo cards and no request', async () => {
    const user = userEvent.setup();
    const view = renderMap(buildTrip(null));
    await user.click(statsPage());
    expect(within(panel()).getByText('Heatmap aus geplanten Orten')).toBeInTheDocument();
    expect(within(panel()).getByText('geplante Orte')).toBeInTheDocument();
    expect(within(panel()).queryByText('Fotos im Album')).not.toBeInTheDocument();
    // Two hours planned at the castle.
    await waitFor(() =>
      expect(heatmap.setPoints).toHaveBeenLastCalledWith([
        { lat: 38.714, lng: -9.134, weight: 2 },
        { lat: 38.712, lng: -9.13, weight: 1 },
      ]),
    );
    // Editing the plan changes the heat right away, without asking the server.
    const edited = buildTrip(null);
    edited.sections[1]!.items = [];
    view.rerender(edited);
    expect(heatmap.setPoints).toHaveBeenLastCalledWith([{ lat: 38.714, lng: -9.134, weight: 2 }]);
    expect(statsRequests()).toBe(0);
  });

  it('keeps the plan’s heat and cards when the photo numbers cannot be loaded', async () => {
    stats = { body: { error: 'rate_limited', message: 'Zu viele Anfragen' }, status: 429 };
    const user = userEvent.setup();
    renderMap(buildTrip());
    await user.click(statsPage());
    expect(await within(panel()).findByText('Heatmap aus geplanten Orten – Zu viele Anfragen')).toBeInTheDocument();
    expect(within(panel()).getByText('Reisetage')).toBeInTheDocument();
  });

  it('says so in the caption, and offers a reload, when the heatmap code cannot be loaded; a retry clears it', async () => {
    createHeatmap.mockImplementationOnce(() => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const user = userEvent.setup();
    renderMap(buildTrip());
    await user.click(statsPage());
    expect(await within(panel()).findByText(/Die Heatmap konnte nicht geladen werden/)).toBeInTheDocument();
    expect(within(panel()).getByRole('button', { name: 'Seite neu laden' })).toBeInTheDocument();
    // Only the caption: no toast on top of it.
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    await user.click(statsPage());
    await user.click(statsPage());
    expect(await within(panel()).findByText('Heatmap aus 6 Fotos mit Standort')).toBeInTheDocument();
    expect(within(panel()).queryByRole('button', { name: 'Seite neu laden' })).not.toBeInTheDocument();
    expect(createHeatmap).toHaveBeenCalledTimes(2);
  });
});
