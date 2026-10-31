import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Reservation, TripDetail } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { keys } from '../../lib/queries';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { TripMap } from './TripMap';
import { TripUiProvider, useTripUi } from './TripUi';
import type { TripActions } from './useTripActions';

// A stand-in for Google Maps: markers become buttons, the map exposes a POI click.
// The map's size: a phone showing the list keeps the map in the page at 0×0.
const mapDiv = { offsetWidth: 800, offsetHeight: 600 };
const fakeMap = {
  fitBounds: vi.fn(),
  setCenter: vi.fn(),
  setZoom: vi.fn(),
  panTo: vi.fn(),
  getBounds: vi.fn((): { contains: (p: unknown) => boolean } | undefined => ({ contains: () => true })),
  getDiv: vi.fn(() => mapDiv),
};
const showMap = (shown: boolean) =>
  Object.assign(mapDiv, shown ? { offsetWidth: 800, offsetHeight: 600 } : { offsetWidth: 0, offsetHeight: 0 });
vi.mock('@vis.gl/react-google-maps', () => ({
  APIProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  Map: ({ children, onClick }: { children: ReactNode; onClick: (e: unknown) => void }) => (
    <div>
      <button onClick={() => onClick({ detail: { placeId: 'mock_pasteis_belem' }, stop: vi.fn() })}>POI anklicken</button>
      {children}
    </div>
  ),
  AdvancedMarker: ({ title, onClick, children }: { title: string; onClick?: () => void; children: ReactNode }) => (
    <button aria-label={`Marker ${title}`} onClick={onClick}>
      {children}
    </button>
  ),
  useMap: () => fakeMap,
}));

class FakeBounds {
  extend() {}
}
const polylineOptions: google.maps.PolylineOptions[] = [];
class FakePolyline {
  setMap() {}
  setOptions(options: google.maps.PolylineOptions) {
    polylineOptions.push(options);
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
        if (url.includes('/places/mock_pasteis_belem'))
          return json({ ...place('Pastéis de Belém'), placeId: 'mock_pasteis_belem', photos: [], openingHours: [] });
        return json({});
      }),
    );
    Object.values(fakeMap).forEach((fn) => fn.mockClear());
    showMap(true);
    polylineOptions.length = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows numbered markers for the day and opens the lodging from its marker', async () => {
    const trip = buildTrip();
    const { onOpenReservation } = renderMap(trip);
    expect(screen.getByRole('button', { name: 'Marker Castelo' })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'Marker Alfama' })).toHaveTextContent('2');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Marker Unterkunft: Hotel Baixa' }));
    expect(onOpenReservation).toHaveBeenCalledWith(trip.reservations[0]);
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
});
