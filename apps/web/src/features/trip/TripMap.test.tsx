import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createContext, useContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Reservation, TripDetail } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { keys } from '../../lib/queries';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { DAY_COLORS } from '../../lib/sections';
import { MONOCHROME_STYLE } from './mapStyles/monochrome';
import { TripMap } from './TripMap';
import { PANEL_WIDTH } from './PlacePanel';
import { TripUiProvider, useTripUi } from './TripUi';
import type { TripActions } from './useTripActions';

// A stand-in for Google Maps: markers become buttons, the map exposes a POI click.
// The map's size: a phone showing the list keeps the map in the page at 0×0.
const mapDiv = { offsetWidth: 800, offsetHeight: 600 };
const newFakeMap = () => ({
  fitBounds: vi.fn(),
  setCenter: vi.fn(),
  setZoom: vi.fn(),
  panTo: vi.fn(),
  panBy: vi.fn(),
  getBounds: vi.fn((): { contains: (p: unknown) => boolean } | undefined => ({ contains: () => true })),
  getDiv: vi.fn(() => mapDiv),
  getCenter: vi.fn(() => ({ toJSON: () => ({ lat: 38.7, lng: -9.14 }) })),
  getZoom: vi.fn(() => 14),
  moveCamera: vi.fn(),
});
type FakeMap = ReturnType<typeof newFakeMap>;
// One stand-in per map, each with its own spies: the planner's map (the one most tests look at) and the statistics'.
const fakeMap = newFakeMap();
const statsMap = newFakeMap();
const fakeMaps: Record<string, FakeMap> = { 'trip-planner': fakeMap, 'trip-stats': statsMap };
const mapName = (map: FakeMap) => Object.keys(fakeMaps).find((name) => fakeMaps[name] === map);
const MapName = createContext('');
// The props each map was last rendered with, by its id.
const mapProps = new Map<string, Record<string, unknown>>();
const showMap = (shown: boolean) =>
  Object.assign(mapDiv, shown ? { offsetWidth: 800, offsetHeight: 600 } : { offsetWidth: 0, offsetHeight: 0 });
vi.mock('@vis.gl/react-google-maps', () => ({
  APIProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  Map: (props: { children: ReactNode; id: string; onClick?: (e: unknown) => void }) => {
    const { children, onClick, id } = props;
    mapProps.set(id, props);
    return (
      <MapName.Provider value={id}>
        <div data-testid={id}>
          {onClick && (
            <button onClick={() => onClick({ detail: { placeId: 'mock_pasteis_belem' }, stop: vi.fn() })}>POI anklicken</button>
          )}
          {children}
        </div>
      </MapName.Provider>
    );
  },
  AdvancedMarker: ({ title, onClick, children }: { title: string; onClick?: () => void; children: ReactNode }) => (
    <button aria-label={`Marker ${title}`} onClick={onClick}>
      {children}
    </button>
  ),
  RenderingType: { RASTER: 'RASTER', VECTOR: 'VECTOR' },
  // By id: the map once it has been made (rendered), as the API provider has it; else the enclosing map.
  useMap: (id?: string) => {
    const name = useContext(MapName);
    return id === undefined ? fakeMaps[name] : mapProps.has(id) ? fakeMaps[id] : null;
  },
}));

// deck.gl needs WebGL, which jsdom does not have: the lazily loaded module is replaced.
const { heatmap, createHeatmap } = vi.hoisted(() => {
  const heatmap = { setPoints: vi.fn(), destroy: vi.fn() };
  return { heatmap, createHeatmap: vi.fn((_map: unknown) => heatmap) };
});
vi.mock('./stats/deckHeatmap', () => ({ createHeatmap }));

class FakeBounds {
  extend() {}
}
const polylineOptions: google.maps.PolylineOptions[] = [];
const polylineMaps: string[] = [];
/** The lines on a map now, with their last options. */
const livePolylines = new Map<FakePolyline, google.maps.PolylineOptions | null>();
class FakePolyline {
  constructor({ map }: { map: FakeMap }) {
    polylineMaps.push(mapName(map) ?? '?');
    livePolylines.set(this, null);
  }
  setMap(map: unknown) {
    if (!map) livePolylines.delete(this);
  }
  setOptions(options: google.maps.PolylineOptions) {
    polylineOptions.push(options);
    livePolylines.set(this, options);
  }
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function buildTrip(): TripDetail {
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  day.items = [item(day.id, { place: place('Castelo', 38.71, -9.13) }), item(day.id, { place: place('Alfama', 38.712, -9.13) })];
  const hotel: Reservation = {
    id: 'hotel',
    type: 'lodging',
    title: 'Hotel Baixa',
    confirmationCode: '',
    startAt: null,
    endAt: null,
    place: place('Hotel Baixa', 38.7105, -9.1376),
    details: {},
    cost: null,
    costSplit: null,
    notes: '',
    createdAt: '',
  };
  return makeTrip({ sections: [section({ type: 'list' }), day], reservations: [hotel] });
}

let ui!: ReturnType<typeof useTripUi>;
function UiProbe() {
  ui = useTripUi();
  return null;
}

function renderMap(
  trip: TripDetail,
  overrides: Partial<{ addItem: TripActions['addItem']; onOpenReservation: (r: Reservation) => void }> = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.config, {
    placesProvider: 'mock',
    mapsApiKey: 'browser-key',
    mapId: null,
    registrationOpen: false,
    setupTokenRequired: false,
    photos: null,
  });
  const addItem = overrides.addItem ?? vi.fn(async () => ({ trip }));
  const onOpenReservation = overrides.onOpenReservation ?? vi.fn();
  const actions = { addItem } as unknown as TripActions;
  const ui = (t: TripDetail) => (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <TripUiProvider>
          <UiProbe />
          <TripMap trip={t} actions={actions} onOpenReservation={onOpenReservation} />
        </TripUiProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
  const view = render(ui(trip));
  return { addItem, onOpenReservation, rerender: (t: TripDetail) => view.rerender(ui(t)) };
}

describe('TripMap', () => {
  beforeEach(() => {
    vi.stubGlobal('google', { maps: { LatLngBounds: FakeBounds, Polyline: FakePolyline } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/route')) return json({ sectionId: '', mode: 'DRIVE', segments: [] });
        if (url.endsWith('/activity')) return json({ tracks: [], visits: [] });
        if (url.includes('/places/mock_pasteis_belem'))
          return json({ ...place('Pastéis de Belém'), placeId: 'mock_pasteis_belem', photos: [], openingHours: [] });
        return json({});
      }),
    );
    // Back to the stand-ins' own answers (a test may have changed the view they report).
    [fakeMap, statsMap].forEach((map) => Object.values(map).forEach((fn) => fn.mockReset()));
    showMap(true);
    polylineOptions.length = 0;
    polylineMaps.length = 0;
    livePolylines.clear();
    mapProps.clear();
    createHeatmap.mockClear();
    heatmap.setPoints.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it('shows numbered markers for the day and opens the lodging from its marker', async () => {
    const trip = buildTrip();
    const { onOpenReservation } = renderMap(trip);
    expect(screen.getByRole('button', { name: 'Marker Castelo' })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'Marker Alfama' })).toHaveTextContent('2');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Marker Unterkunft: Hotel Baixa' }));
    expect(onOpenReservation).toHaveBeenCalledWith(trip.reservations[0]);
  });

  it('draws no marker of its own for a stop at the lodging, whose marker is there already', () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const [castle, alfama] = day.items;
    day.items = [castle!, item(day.id, { place: trip.reservations[0]!.place, lodgingId: 'hotel' }), alfama!];
    renderMap(trip);
    expect(screen.getByRole('button', { name: 'Marker Castelo' })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'Marker Alfama' })).toHaveTextContent('2');
    expect(screen.getAllByRole('button', { name: /Hotel Baixa/ }).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Marker Unterkunft: Hotel Baixa',
    ]);
  });

  it('weighs markers by place kind: a hollow transit ring, a highlight with a star on the marker and in its title', () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    day.items = [
      { ...day.items[0]!, placeKind: 'highlight' },
      { ...day.items[1]!, placeKind: 'transit' },
    ];
    renderMap(trip);
    const highlight = screen.getByRole('button', { name: 'Marker ★ Castelo' });
    const transit = screen.getByRole('button', { name: 'Marker Alfama' });
    // The numbers stay those of the plan.
    expect(highlight).toHaveTextContent('1');
    expect(transit).toHaveTextContent('2');
    const marker = (button: HTMLElement) => button.querySelector<HTMLElement>('[data-place-kind]')!;
    expect(marker(highlight)).toHaveAttribute('data-place-kind', 'highlight');
    expect(marker(transit)).toHaveAttribute('data-place-kind', 'transit');
    // The highlight wears its star on the marker; the transit marker is a ring in the day's colour.
    expect(highlight.querySelector('[data-highlight-star]')).not.toBeNull();
    expect(transit.querySelector('[data-highlight-star]')).toBeNull();
    expect(marker(transit).style.borderColor).toBe(marker(highlight).style.backgroundColor);
  });

  it('draws the car route standing in for transit along the road, dotted', async () => {
    const trip = buildTrip();
    const [a, b] = trip.sections[1]!.items;
    const leg = { fromItemId: a!.id, toItemId: b!.id, durationSeconds: 600, distanceMeters: 4000, estimated: false };
    const segments = [{ ...leg, mode: 'TRANSIT', polyline: '_p~iF~ps|U_ulLnnqC', fallbackMode: 'DRIVE' }];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ sectionId: '', mode: 'TRANSIT', segments })),
    );
    renderMap(trip);
    await waitFor(() => expect(polylineOptions.some((o) => o.path)).toBe(true));
    const drawn = polylineOptions.filter((o) => o.path).at(-1)!;
    expect(drawn.path).toHaveLength(2);
    expect(drawn.strokeOpacity).toBe(0);
    expect(drawn.icons?.[0]?.icon?.fillOpacity).toBeGreaterThan(0);
    // The map says what the dots mean, as the leg in the plan does.
    expect(screen.getByRole('list', { name: 'Linien auf der Karte' })).toHaveTextContent('Auto-Route (kein ÖPNV)');
    expect(screen.queryByText('Luftlinie, geschätzt')).not.toBeInTheDocument();
  });

  describe('the ways from and back to the lodging', () => {
    const hotel = { lat: 38.7105, lng: -9.1376 };
    const paths = () => polylineOptions.flatMap((o) => (o.path ? [o.path as google.maps.LatLngLiteral[]] : []));
    /** The day starts and ends at the hotel; the route answers with straight-line estimates. */
    const lodgingDay = (first?: (dayId: string) => ReturnType<typeof item>) => {
      const trip = buildTrip();
      trip.reservations = [{ ...trip.reservations[0]!, startAt: '2026-04-30T15:00', endAt: '2026-05-02T11:00' }];
      const day = trip.sections[1]!;
      if (first) day.items = [first(day.id), day.items[1]!];
      const [from, alfama] = day.items;
      const estimate = {
        mode: 'DRIVE',
        durationSeconds: 300,
        distanceMeters: 900,
        polyline: null,
        estimated: true,
        fallbackMode: null,
      };
      const answer = {
        sectionId: day.id,
        mode: 'DRIVE',
        segments: [{ ...estimate, fromItemId: from!.id, toItemId: alfama!.id, manual: false }],
        start: { ...estimate, from: { type: 'lodging', id: 'hotel' }, to: { type: 'place', id: from!.id }, manual: false },
        end: { ...estimate, from: { type: 'place', id: alfama!.id }, to: { type: 'lodging', id: 'hotel' }, manual: false },
      };
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => json(answer)),
      );
      return trip;
    };

    it('are drawn like the legs between places', async () => {
      renderMap(lodgingDay());
      await waitFor(() => expect(paths()).toContainEqual([hotel, { lat: 38.71, lng: -9.13 }]));
      expect(paths()).toContainEqual([{ lat: 38.712, lng: -9.13 }, hotel]);
      expect(screen.getByRole('list', { name: 'Linien auf der Karte' })).toHaveTextContent('Luftlinie, geschätzt');
    });

    it('leave a place hidden on the map off it, like its other legs', async () => {
      renderMap(lodgingDay((dayId) => item(dayId, { place: place('Doha', 25.27, 51.6), hiddenOnMap: true })));
      await waitFor(() => expect(paths()).toContainEqual([{ lat: 38.712, lng: -9.13 }, hotel]));
      expect(paths().every((path) => path.every((p) => p.lat !== 25.27))).toBe(true);
    });
  });

  it('adds a clicked Google place to a chosen day', async () => {
    const trip = buildTrip();
    const { addItem } = renderMap(trip);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'POI anklicken' }));
    expect(await screen.findByText('Pastéis de Belém')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Hinzufügen/ }));
    await user.click(screen.getByRole('menuitem', { name: /Tag 1/ }));
    expect(addItem).toHaveBeenCalledWith(trip.sections[1]!.id, { type: 'place', placeId: 'mock_pasteis_belem' });
    expect(await screen.findByText(/hinzugefügt/)).toBeInTheDocument();
  });

  it('on a phone: fits when the map first shows, then keeps the view; a marker tap keeps the map open', async () => {
    const trip = buildTrip();
    // The list is shown first; the map waits at 0×0.
    showMap(false);
    const { rerender } = renderMap(trip);
    await waitFor(() => expect(fakeMap.getDiv).toHaveBeenCalled());
    expect(fakeMap.fitBounds).not.toHaveBeenCalled();
    showMap(true);
    act(() => ui.setMobileMap(true));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);

    // The user zooms in, goes to the list, edits something and comes back: the view stays.
    showMap(false);
    act(() => ui.setMobileMap(false));
    const day = trip.sections[1]!;
    const reordered = { ...trip, sections: [trip.sections[0]!, { ...day, items: [...day.items].reverse() }] };
    act(() => rerender(reordered));
    showMap(true);
    act(() => ui.setMobileMap(true));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);

    // A fit asked for while the list was shown (hiding a place) is made when the map shows again.
    showMap(false);
    act(() => ui.setMobileMap(false));
    const [first, ...rest] = reordered.sections[1]!.items;
    act(() =>
      rerender({
        ...reordered,
        sections: [reordered.sections[0]!, { ...day, items: [{ ...first!, hiddenOnMap: true }, ...rest] }],
      }),
    );
    expect(fakeMap.setCenter).not.toHaveBeenCalled();
    showMap(true);
    act(() => ui.setMobileMap(true));
    // Only Castelo is left on the map: centred on it.
    expect(fakeMap.setCenter).toHaveBeenLastCalledWith({ lat: 38.71, lng: -9.13 });

    await userEvent.setup().click(screen.getByRole('button', { name: 'Marker Castelo' }));
    expect(ui.mobileMap).toBe(true);
    expect(ui.selectedItemId).toBe(trip.sections[1]!.items[0]!.id);
    // The place's details come up over the map; folded away, the map's own card shows it.
    expect(screen.queryByRole('button', { name: 'Im Plan zeigen' })).not.toBeInTheDocument();
    act(() => ui.setDetailsFolded(true));
    expect(await screen.findByRole('button', { name: 'Im Plan zeigen' })).toBeInTheDocument();
  });

  it('fits the view once, keeps the user’s view on edits and refits when the day filter changes', async () => {
    fakeMap.panTo.mockClear();
    const trip = buildTrip();
    const { rerender } = renderMap(trip);
    await waitFor(() => expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1));

    // A reorder inside the visible area keeps pan and zoom.
    const day = trip.sections[1]!;
    const reordered = { ...trip, sections: [trip.sections[0]!, { ...day, items: [...day.items].reverse() }] };
    act(() => rerender(reordered));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);

    // A new place outside the view is panned to at the same zoom, not fitted together with everything.
    fakeMap.getBounds.mockReturnValue({ contains: () => false });
    const added = {
      ...reordered,
      sections: [
        reordered.sections[0]!,
        { ...day, items: [...day.items, item(day.id, { place: place('Porto', 41.15, -8.61) })] },
      ],
    };
    act(() => rerender(added));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);
    expect(fakeMap.panTo).toHaveBeenLastCalledWith({ lat: 41.15, lng: -8.61 });

    // Any other edit, even with places out of view, leaves the view alone.
    fakeMap.panTo.mockClear();
    const renamed = { ...added, title: 'Anders' };
    act(() => rerender(renamed));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);
    expect(fakeMap.panTo).not.toHaveBeenCalled();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Tag 1' }));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(2);
    // And on request.
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ansicht anpassen' }));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(3);
    fakeMap.getBounds.mockReturnValue({ contains: () => true });
  });

  it('makes the current day’s route stand out: today, else the day of the place picked', async () => {
    const trip = buildTrip();
    const day1 = trip.sections[1]!;
    const day2 = section({ type: 'day', date: '2026-05-02', title: '' });
    day2.items = [
      item(day2.id, { place: place('Pena', 38.787, -9.39) }),
      item(day2.id, { place: place('Regaleira', 38.796, -9.396) }),
    ];
    trip.sections.push(day2);
    const legOf = (day: typeof day1) => ({
      fromItemId: day.items[0]!.id,
      toItemId: day.items[1]!.id,
      mode: 'DRIVE',
      durationSeconds: 600,
      distanceMeters: 4000,
      polyline: day === day1 ? '_p~iF~ps|U_ulLnnqC' : 'abcdEfghI',
      estimated: false,
      fallbackMode: null,
      manual: false,
      track: null,
      transit: null,
      lineChoice: null,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/activity')) return json({ tracks: [], visits: [] });
        const day = [day1, day2].find((d) => url.includes(`/sections/${d.id}/route`));
        return json({ sectionId: '', mode: 'DRIVE', segments: day ? [legOf(day)] : [] });
      }),
    );
    renderMap(trip);
    await waitFor(() => expect(livePolylines.size).toBe(2));
    const weights = () => [...livePolylines.values()].map((o) => o?.strokeWeight).sort();
    // Before the trip, nothing picked: all alike.
    expect(weights()).toEqual([4, 4]);
    act(() => ui.selectItem(day2.items[0]!.id));
    await waitFor(() => expect(weights()).toEqual([3, 7]));
    const focus = [...livePolylines.values()].find((o) => o?.strokeWeight === 7)!;
    expect(focus.strokeColor).toBe(DAY_COLORS[1]);
    expect(focus.zIndex).toBeGreaterThan([...livePolylines.values()].find((o) => o?.strokeWeight === 3)!.zIndex!);
    // While the trip runs, today wins over the place picked.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-05-01T10:00:00Z'));
    act(() => ui.selectItem(day2.items[1]!.id));
    const focused = () => [...livePolylines.values()].find((o) => o?.strokeWeight === 7)?.strokeColor;
    await waitFor(() => expect(focused()).toBe(DAY_COLORS[0]));
    vi.useRealTimers();
  });

  it('shows a stage alone: its days’ markers and lines, fitted to them; a stage that goes shows everything again', async () => {
    const trip = buildTrip();
    const day1 = trip.sections[1]!;
    const day2 = section({ type: 'day', date: '2026-05-02', title: '', stageTitle: 'Sintra' });
    day2.items = [
      item(day2.id, { place: place('Pena', 38.787, -9.39) }),
      item(day2.id, { place: place('Regaleira', 38.796, -9.396) }),
    ];
    const day3 = section({ type: 'day', date: '2026-05-03', title: '' });
    day3.items = [item(day3.id, { place: place('Cabo da Roca', 38.78, -9.5) })];
    trip.sections.push(day2, day3);
    // One leg on each of the first two days.
    const legOf = (day: typeof day1) => ({
      fromItemId: day.items[0]!.id,
      toItemId: day.items[1]!.id,
      mode: 'DRIVE',
      durationSeconds: 600,
      distanceMeters: 4000,
      polyline: '_p~iF~ps|U_ulLnnqC',
      estimated: false,
      fallbackMode: null,
      manual: false,
      track: null,
      transit: null,
      lineChoice: null,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const day = [day1, day2].find((d) => url.includes(`/sections/${d.id}/route`));
        return json({ sectionId: '', mode: 'DRIVE', segments: day ? [legOf(day)] : [] });
      }),
    );
    const { rerender } = renderMap(trip);
    await waitFor(() => expect(livePolylines.size).toBe(2));
    await waitFor(() => expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1));
    // The stage's chip comes before its days.
    const chips = within(screen.getByRole('group', { name: 'Auf der Karte zeigen' }))
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(chips).toEqual(['Alle', 'Tag 1', 'Sintra', 'Tag 2', 'Tag 3']);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Etappe Sintra' }));
    expect(ui.mapFilter).toEqual({ kind: 'stage', id: day2.id });
    expect(screen.getByRole('button', { name: 'Etappe Sintra' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'Marker Castelo' })).not.toBeInTheDocument();
    for (const name of ['Pena', 'Regaleira', 'Cabo da Roca']) {
      expect(screen.getByRole('button', { name: `Marker ${name}` })).toBeInTheDocument();
    }
    // Only the stage's leg is drawn, in its day's colour.
    expect(livePolylines.size).toBe(1);
    expect([...livePolylines.values()][0]?.strokeColor).toBe('#2f80ed');
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(2);

    // A day chip takes over from the stage.
    await user.click(screen.getByRole('button', { name: 'Tag 3' }));
    expect(ui.mapFilter).toEqual({ kind: 'day', id: day3.id });
    expect(screen.getByRole('button', { name: 'Etappe Sintra' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('button', { name: 'Marker Pena' })).not.toBeInTheDocument();
    // One place: centred on it.
    expect(fakeMap.setCenter).toHaveBeenLastCalledWith({ lat: 38.78, lng: -9.5 });

    // The stage removed while the map shows it: everything again, fitted to all of it.
    await user.click(screen.getByRole('button', { name: 'Etappe Sintra' }));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(3);
    act(() => rerender({ ...trip, sections: trip.sections.map((s) => (s.id === day2.id ? { ...s, stageTitle: null } : s)) }));
    expect(screen.queryByRole('button', { name: 'Etappe Sintra' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alle' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Marker Castelo' })).toBeInTheDocument();
    expect(livePolylines.size).toBe(2);
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(4);
  });

  it('leaves places hidden on the map out: no marker, no route line, not in the fitted view', async () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const doha = item(day.id, { place: place('Doha Hamad Airport', 25.2731, 51.6081), hiddenOnMap: true });
    day.items = [doha, ...day.items];
    const [, castelo, alfama] = day.items;
    // Estimated legs are straight lines from place to place, so the drawn paths name their ends.
    const leg = (from: typeof doha, to: typeof doha) => ({
      fromItemId: from.id,
      toItemId: to.id,
      mode: 'DRIVE',
      durationSeconds: 600,
      distanceMeters: 4000,
      polyline: null,
      estimated: true,
      fallbackMode: null,
      manual: false,
      track: null,
      transit: null,
      lineChoice: null,
    });
    const segments = [leg(doha, castelo!), leg(castelo!, alfama!)];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ sectionId: day.id, mode: 'DRIVE', segments })),
    );
    const { rerender } = renderMap(trip);
    await waitFor(() => expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: /Marker Doha/ })).not.toBeInTheDocument();
    // The others keep the numbers of the plan (Doha is 1 there).
    expect(screen.getByRole('button', { name: 'Marker Castelo' })).toHaveTextContent('2');
    await waitFor(() => expect(polylineOptions.some((o) => o.path)).toBe(true));
    const paths = polylineOptions.flatMap((o) => (o.path ? [o.path as google.maps.LatLngLiteral[]] : []));
    expect(paths.every((path) => path.every((p) => p.lat !== 25.2731))).toBe(true);
    expect(paths).toContainEqual([
      { lat: 38.71, lng: -9.13 },
      { lat: 38.712, lng: -9.13 },
    ]);
    expect(screen.getByRole('list', { name: 'Linien auf der Karte' })).toHaveTextContent('Luftlinie, geschätzt');

    // Showing it again fits the view anew (hiding is about what the map covers).
    const shown = {
      ...trip,
      sections: [trip.sections[0]!, { ...day, items: [{ ...doha, hiddenOnMap: false }, ...day.items.slice(1)] }],
    };
    act(() => rerender(shown));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: /Marker Doha/ })).toBeInTheDocument();

    // And so does hiding one.
    const hidden = {
      ...shown,
      sections: [
        shown.sections[0]!,
        { ...day, items: [{ ...doha, hiddenOnMap: false }, { ...castelo!, hiddenOnMap: true }, alfama!] },
      ],
    };
    act(() => rerender(hidden));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('button', { name: 'Marker Castelo' })).not.toBeInTheDocument();
  });

  it('does not refit when hidden places come or go, or change on a day the map does not show', async () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const doha = item(day.id, { place: place('Doha Hamad Airport', 25.2731, 51.6081), hiddenOnMap: true });
    day.items = [doha, ...day.items];
    const other = section({ type: 'day', date: '2026-05-02', title: '' });
    other.items = [item(other.id, { place: place('Sintra', 38.8, -9.39) })];
    trip.sections.push(other);
    const { rerender } = renderMap(trip);
    await waitFor(() => expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1));

    // Deleting the hidden place, and undoing that.
    const deleted = { ...trip, sections: [trip.sections[0]!, { ...day, items: day.items.slice(1) }, other] };
    act(() => rerender(deleted));
    act(() => rerender(trip));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);
    // Deleting the day that holds it.
    act(() => rerender({ ...trip, sections: [trip.sections[0]!, other] }));
    act(() => rerender(trip));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);

    // Hiding a place of day 2 while the map shows day 1.
    await userEvent.setup().click(screen.getByRole('button', { name: 'Tag 1' }));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(2);
    const sintraHidden = {
      ...trip,
      sections: [trip.sections[0]!, day, { ...other, items: [{ ...other.items[0]!, hiddenOnMap: true }] }],
    };
    act(() => rerender(sintraHidden));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(2);
  });

  it('shows only the places the filter view lets through, keeping their numbers, without the ways', async () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const [castelo, alfama] = day.items;
    day.items = [castelo!, { ...alfama!, restaurant: true }];
    const segment = {
      fromItemId: castelo!.id,
      toItemId: alfama!.id,
      mode: 'WALK',
      durationSeconds: 300,
      distanceMeters: 400,
      polyline: '_p~iF~ps|U_ulLnnqC',
      estimated: false,
      fallbackMode: null,
      manual: false,
      track: null,
      transit: null,
      lineChoice: null,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ sectionId: day.id, mode: 'WALK', segments: [segment] })),
    );
    renderMap(trip);
    await waitFor(() => expect(livePolylines.size).toBeGreaterThan(0));

    // Chosen elsewhere, the filter counts only while its view is open.
    act(() => ui.setPlaceFilters(new Set(['restaurant'])));
    expect(screen.getByRole('button', { name: 'Marker Castelo' })).toBeInTheDocument();
    act(() => ui.setView('filter'));
    expect(screen.queryByRole('button', { name: 'Marker Castelo' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Marker Alfama' })).toHaveTextContent('2');
    expect(livePolylines.size).toBe(0);

    act(() => ui.setView('plan'));
    expect(screen.getByRole('button', { name: 'Marker Castelo' })).toBeInTheDocument();
    await waitFor(() => expect(livePolylines.size).toBeGreaterThan(0));
  });

  it('puts a selected place in the middle of what its details leave of the map', () => {
    const trip = buildTrip();
    const [castelo, alfama] = trip.sections[1]!.items;
    renderMap(trip);
    act(() => ui.selectItem(castelo!.id));
    expect(fakeMap.panTo).toHaveBeenLastCalledWith({ lat: 38.71, lng: -9.13 });
    expect(fakeMap.panBy).toHaveBeenLastCalledWith(PANEL_WIDTH / 2, 0);

    // Folding the details away moves nothing; with them folded a place is simply centred.
    fakeMap.panBy.mockClear();
    act(() => ui.setDetailsFolded(true));
    act(() => ui.selectItem(alfama!.id));
    expect(fakeMap.panTo).toHaveBeenLastCalledWith({ lat: 38.712, lng: -9.13 });
    expect(fakeMap.panBy).not.toHaveBeenCalled();
  });

  describe('with the statistics page open', () => {
    /** Opens the statistics page in the left pane, or goes back to the plan, as the left rail does. */
    const toggleStats = () => act(() => ui.setView(ui.view === 'stats' ? 'plan' : 'stats'));
    /** Two days; the first one's leg is drawn as a line. */
    const twoDays = () => {
      const trip = buildTrip();
      const day2 = section({ type: 'day', date: '2026-05-02', title: '' });
      day2.items = [item(day2.id, { place: place('Sintra', 38.8, -9.39) })];
      trip.sections.push(day2);
      const [a, b] = trip.sections[1]!.items;
      const segment = {
        fromItemId: a!.id,
        toItemId: b!.id,
        mode: 'DRIVE',
        durationSeconds: 600,
        distanceMeters: 4000,
        polyline: '_p~iF~ps|U_ulLnnqC',
        estimated: false,
        fallbackMode: null,
        manual: false,
        track: null,
        transit: null,
        lineChoice: null,
      };
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => json({ sectionId: '', mode: 'DRIVE', segments: [segment] })),
      );
      return trip;
    };

    it('shows only the heat, on a grey raster map of its own: no markers, lines, cards or Google places', async () => {
      renderMap(twoDays());
      const user = userEvent.setup();
      act(() => ui.setDetailsFolded(true));
      await user.click(screen.getByRole('button', { name: 'Marker Castelo' }));
      expect(screen.getByRole('button', { name: 'Im Plan zeigen' })).toBeInTheDocument();
      await waitFor(() => expect(polylineMaps).toContain('trip-planner'));
      expect(mapProps.get('trip-planner')).toMatchObject({ mapId: 'DEMO_MAP_ID', clickableIcons: true });

      await toggleStats();
      expect(screen.queryByRole('button', { name: /^Marker / })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Im Plan zeigen' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'POI anklicken' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Ansicht anpassen' })).not.toBeInTheDocument();
      // What stays: the numbers and the day chips (and Google's zoom buttons); the page is closed in the left pane.
      expect(screen.getByRole('region', { name: 'Statistiken' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Tag 2' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Statistiken' })).not.toBeInTheDocument();

      // A raster map in greys, without the map ID (whose cloud style would win) and without Google's places;
      // zooming in fractions like the vector map, so switching does not change the zoom by a step.
      const stats = mapProps.get('trip-stats')!;
      expect(stats).toMatchObject({
        renderingType: 'RASTER',
        styles: MONOCHROME_STYLE,
        isFractionalZoomEnabled: true,
        clickableIcons: false,
        zoomControl: true,
      });
      expect(stats).not.toHaveProperty('mapId');
      expect(stats).not.toHaveProperty('onClick');
      // Nothing of the plan is drawn on it: no markers, no lines.
      expect(screen.getByTestId('trip-stats')).toBeEmptyDOMElement();
      expect(polylineMaps.every((name) => name === 'trip-planner')).toBe(true);
      // The planner's map stays, hidden, so switching back neither reloads it nor its markers.
      expect(screen.getByTestId('trip-planner').parentElement).toHaveAttribute('aria-hidden', 'true');

      // The heat (from the planned places, there is no album) is drawn on the statistics map.
      await waitFor(() => expect(heatmap.setPoints.mock.lastCall?.[0]).toHaveLength(3));
      expect(createHeatmap).toHaveBeenCalledWith(statsMap);
    });

    it('keeps the day chips and buttons above both maps', async () => {
      renderMap(twoDays());
      const chips = screen.getByRole('group', { name: 'Auf der Karte zeigen' });
      const layers = () => [screen.getByTestId('trip-planner'), screen.getByTestId('trip-stats')].map((m) => m.parentElement!);
      expect(chips).toHaveClass('z-10');
      expect(screen.getByRole('button', { name: 'Ansicht anpassen' })).toHaveClass('z-10');
      await toggleStats();
      // The maps' layers have no z-index of their own, and come before the chips in the page.
      for (const layer of layers()) {
        expect(layer.className).not.toMatch(/(^|\s)z-/);
        expect(layer.compareDocumentPosition(chips) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      expect(layers()[0]).toHaveClass('invisible');
      expect(layers()[1]).not.toHaveClass('invisible');
    });

    it('carries the view over both ways without refitting; the day chips still filter the heat', async () => {
      renderMap(twoDays());
      await waitFor(() => expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1));

      // The statistics map is made for the switch: it starts at the planner's view (and is not moved there again).
      await toggleStats();
      expect(mapProps.get('trip-stats')).toMatchObject({ defaultCenter: { lat: 38.7, lng: -9.14 }, defaultZoom: 14 });
      expect(statsMap.moveCamera).not.toHaveBeenCalled();
      expect(statsMap.fitBounds).not.toHaveBeenCalled();
      await waitFor(() => expect(heatmap.setPoints.mock.lastCall?.[0]).toHaveLength(3));

      // A day chip filters the heat (and fits the statistics map to that day, as the planner map would).
      await userEvent.setup().click(screen.getByRole('button', { name: 'Tag 1' }));
      expect(heatmap.setPoints.mock.lastCall?.[0]).toEqual([
        { lat: 38.71, lng: -9.13, weight: 1 },
        { lat: 38.712, lng: -9.13, weight: 1 },
      ]);
      expect(statsMap.fitBounds).toHaveBeenCalledTimes(1);

      // The user moves the statistics map, then goes back: the planner map is moved to that view, not refitted.
      statsMap.getCenter.mockReturnValue({ toJSON: () => ({ lat: 38.72, lng: -9.15 }) });
      statsMap.getZoom.mockReturnValue(15.5);
      await toggleStats();
      expect(fakeMap.moveCamera).toHaveBeenCalledTimes(1);
      expect(fakeMap.moveCamera).toHaveBeenLastCalledWith({ center: { lat: 38.72, lng: -9.15 }, zoom: 15.5 });
      expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);
      expect(fakeMap.panTo).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Marker Castelo' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Ansicht anpassen' })).toBeInTheDocument();
      expect(screen.getByTestId('trip-stats').parentElement).toHaveAttribute('aria-hidden', 'true');
      // The heat is emptied, its overlay kept for the next time.
      expect(heatmap.setPoints).toHaveBeenLastCalledWith([]);

      // Opening again moves the statistics map (it exists now) to the planner's view.
      fakeMap.getCenter.mockReturnValue({ toJSON: () => ({ lat: 38.73, lng: -9.16 }) });
      await toggleStats();
      expect(statsMap.moveCamera).toHaveBeenCalledTimes(1);
      expect(statsMap.moveCamera).toHaveBeenLastCalledWith({ center: { lat: 38.73, lng: -9.16 }, zoom: 14 });
      expect(createHeatmap).toHaveBeenCalledTimes(1);
    });

    it('draws on the planner map, taking over the statistics map’s view, and comes back afterwards', async () => {
      renderMap(twoDays());
      await toggleStats();
      expect(screen.getByRole('region', { name: 'Statistiken' })).toBeInTheDocument();
      statsMap.getCenter.mockReturnValue({ toJSON: () => ({ lat: 38.72, lng: -9.15 }) });
      statsMap.getZoom.mockReturnValue(15);

      act(() => ui.setDrawing({ label: 'Wanderung am 1. Mai', kind: 'walk', date: '2026-05-01' }));
      expect(screen.queryByRole('region', { name: 'Statistiken' })).not.toBeInTheDocument();
      expect(fakeMap.moveCamera).toHaveBeenLastCalledWith({ center: { lat: 38.72, lng: -9.15 }, zoom: 15 });

      act(() => ui.setDrawing(null));
      expect(screen.getByRole('region', { name: 'Statistiken' })).toBeInTheDocument();
    });

    it('does not pan the hidden planner map to a place selected meanwhile, nor on the way back', async () => {
      const trip = twoDays();
      renderMap(trip);
      const [castelo, alfama] = trip.sections[1]!.items;
      act(() => ui.selectItem(castelo!.id));
      expect(fakeMap.panTo).toHaveBeenLastCalledWith({ lat: 38.71, lng: -9.13 });

      fakeMap.panTo.mockClear();
      await toggleStats();
      act(() => ui.selectItem(alfama!.id));
      await toggleStats();
      expect(fakeMap.panTo).not.toHaveBeenCalled();
      expect(statsMap.panTo).not.toHaveBeenCalled();
      // Selecting on the planner map pans as before.
      act(() => ui.selectItem(castelo!.id));
      expect(fakeMap.panTo).toHaveBeenLastCalledWith({ lat: 38.71, lng: -9.13 });
    });
  });
});
