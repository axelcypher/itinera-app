import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig, ItemPhoto, PhotoAlbum, PhotoAsset, TripDetail } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { keys } from '../../lib/queries';
import { TripPage } from '../../pages/TripPage';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { sortAlbums } from './PhotosDialog';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const LISBON = 'a1b00000-0000-4000-8000-000000000001';
const SUMMER = 'a1b00000-0000-4000-8000-000000000002';
const albums: PhotoAlbum[] = [
  {
    id: SUMMER,
    name: 'Sommer 2025',
    assetCount: 1,
    startDate: '2025-08-01',
    endDate: '2025-08-03',
    coverAssetId: null,
    shared: false,
  },
  {
    id: LISBON,
    name: 'Lissabon',
    assetCount: 2,
    startDate: '2026-05-01',
    endDate: '2026-05-01',
    coverAssetId: null,
    shared: true,
  },
];
const albumPhotos: Record<string, PhotoAsset[]> = {
  [LISBON]: [
    { id: 'p1', fileName: 'castelo.jpg', takenAt: '2026-05-01T10:00', lat: 38.7139, lng: -9.1335 },
    { id: 'p2', fileName: 'abend.jpg', takenAt: '2026-05-01T23:00', lat: null, lng: null },
  ],
  [SUMMER]: [{ id: 'p9', fileName: 'strand.jpg', takenAt: '2025-08-01T12:00', lat: null, lng: null }],
};

function buildTrip(overrides: Partial<TripDetail> = {}) {
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  const castelo = item(day.id, { place: place('Castelo de São Jorge', 38.7139, -9.1335) });
  const alfama = item(day.id, { place: place('Alfama', 38.7118, -9.1301) });
  day.items = [castelo, alfama];
  const trip = makeTrip({ startDate: '2026-05-01', endDate: '2026-05-01', sections: [day], ...overrides });
  return { trip, castelo, alfama };
}

const photo = (id: string, itemId: string, assetId: string, takenAt: string | null = null, hidden = false): ItemPhoto => ({
  id,
  itemId,
  assetId,
  takenAt,
  hidden,
});

const LIBRARY: AppConfig['photos'] = { webUrl: 'https://immich.example.net' };

function renderTrip(
  trip: TripDetail,
  handler: (url: string, init?: RequestInit) => Response | undefined = () => undefined,
  photos: AppConfig['photos'] = LIBRARY,
) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const handled = handler(url, init);
    if (handled) return handled;
    if (url === '/api/config') {
      return json({
        placesProvider: 'mock',
        mapsApiKey: null,
        mapId: null,
        registrationOpen: false,
        setupTokenRequired: false,
        photos,
      });
    }
    if (url === '/api/photos/albums') return json(albums);
    const album = /\/api\/photos\/albums\/(.+)$/.exec(url);
    if (album) return json(albumPhotos[album[1]!]);
    if (url.includes('/recommendations') || url === '/api/saved-places') return json([]);
    if (url.includes('/route')) return json({ sectionId: '', mode: 'DRIVE', segments: [] });
    return json(trip);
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
  return { fetchMock, client };
}

const requests = (fetchMock: ReturnType<typeof vi.fn>, method: string) =>
  fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === method);

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Fotos aus Immich zuordnen' }));
  return screen.getByRole('dialog', { name: 'Fotos aus Immich zuordnen' });
}

describe('photos from Immich', () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sorts albums from the trip’s time first', () => {
    const { matching, other } = sortAlbums(albums, { startDate: '2026-04-30', endDate: '2026-05-02' });
    expect(matching.map((a) => a.name)).toEqual(['Lissabon']);
    expect(other.map((a) => a.name)).toEqual(['Sommer 2025']);
  });

  it('suggests places for a new album, lets photos be reassigned and saves the result', async () => {
    const user = userEvent.setup();
    const { trip, castelo, alfama } = buildTrip();
    const saved = { ...trip, photoAlbumId: LISBON, photos: [photo('x1', castelo.id, 'p1'), photo('x2', alfama.id, 'p2')] };
    const { fetchMock } = renderTrip(trip, (url, init) =>
      init?.method === 'PUT' && url.endsWith('/photos') ? json({ trip: saved }) : undefined,
    );
    const dialog = await openDialog(user);

    // The album taken during the trip is picked, and its photos sorted to the places.
    expect(within(dialog).getByRole('combobox', { name: 'Album' })).toHaveValue(LISBON);
    // The status is there (empty) before the album's photos are.
    await waitFor(() =>
      expect(within(dialog).getByRole('status')).toHaveTextContent('1 von 2 Fotos nach Ort und Zeit vorgeschlagen'),
    );
    const castleGroup = within(dialog).getByRole('region', { name: /^Castelo de São Jorge · / });
    expect(within(castleGroup).getByRole('button', { name: /castelo\.jpg/ })).toBeInTheDocument();
    const rest = within(dialog).getByRole('region', { name: 'Nicht zugeordnet' });

    const evening = within(rest).getByRole('button', { name: /abend\.jpg/ });
    await user.click(evening);
    expect(evening).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByText('1 ausgewählt')).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Ort für die ausgewählten Fotos' }), 'Alfama');
    await user.click(within(dialog).getByRole('button', { name: 'Zuordnen' }));
    expect(within(dialog).getByRole('status')).toHaveTextContent('1 Foto „Alfama“ zugeordnet.');
    expect(within(dialog).queryByRole('region', { name: 'Nicht zugeordnet' })).not.toBeInTheDocument();
    expect(
      within(within(dialog).getByRole('region', { name: /^Alfama · / })).getByRole('button', { name: /abend/ }),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [put] = requests(fetchMock, 'PUT');
    expect(put![0]).toBe(`/api/trips/${trip.id}/photos`);
    expect(JSON.parse(String((put![1] as RequestInit).body))).toEqual({
      albumId: LISBON,
      assignments: [
        { assetId: 'p1', itemId: castelo.id },
        { assetId: 'p2', itemId: alfama.id },
      ],
    });
    expect(await screen.findByText('2 Fotos zugeordnet')).toBeInTheDocument();
    // The cards now show their photos.
    const strip = screen.getByRole('list', { name: 'Fotos von Castelo de São Jorge' });
    expect(within(strip).getByRole('button', { name: 'Foto 1 von 1 ansehen' }).querySelector('img')).toHaveAttribute(
      'src',
      '/api/photos/assets/p1/thumbnail?size=thumbnail',
    );
  });

  it('starts from the saved assignments of the trip’s album and can unlink it', async () => {
    const user = userEvent.setup();
    const { trip, alfama } = buildTrip();
    // Saved on purpose against the suggestion (which would be the castle).
    trip.photoAlbumId = LISBON;
    trip.photos = [photo('x1', alfama.id, 'p1')];
    const confirm = vi.spyOn(window, 'confirm');
    const { fetchMock } = renderTrip(trip, (url, init) =>
      init?.method === 'PUT' ? json({ trip: { ...trip, photoAlbumId: null, photos: [] } }) : undefined,
    );
    const dialog = await openDialog(user);
    const alfamaGroup = await within(dialog).findByRole('region', { name: /^Alfama · / });
    expect(within(alfamaGroup).getByRole('button', { name: /castelo\.jpg/ })).toBeInTheDocument();
    expect(within(dialog).getByText(/1 von 2 Fotos zugeordnet/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Übrige vorschlagen/ }));
    expect(within(dialog).getByRole('status')).toHaveTextContent('Für die übrigen Fotos gibt es keinen passenden Ort.');

    // A changed draft is not dropped without asking.
    await user.click(within(alfamaGroup).getByRole('button', { name: /castelo\.jpg/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Zuordnung lösen' }));
    confirm.mockReturnValueOnce(false);
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Album' }), SUMMER);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('combobox', { name: 'Album' })).toHaveValue(LISBON);

    confirm.mockReturnValueOnce(true);
    await user.click(within(dialog).getByRole('button', { name: 'Album trennen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(JSON.parse(String((requests(fetchMock, 'PUT')[0]![1] as RequestInit).body))).toEqual({
      albumId: null,
      assignments: [],
    });
  });

  it('shows a place’s photos in a viewer that opens them in Immich or takes them off the place', async () => {
    const user = userEvent.setup();
    const { trip, castelo } = buildTrip();
    trip.photoAlbumId = LISBON;
    trip.photos = [photo('x1', castelo.id, 'p1', '2026-05-01T10:00'), photo('x2', castelo.id, 'p2')];
    const { fetchMock } = renderTrip(trip, (url, init) =>
      init?.method === 'DELETE' ? json({ trip: { ...trip, photos: trip.photos.slice(1) } }) : undefined,
    );
    const strip = await screen.findByRole('list', { name: 'Fotos von Castelo de São Jorge' });
    await user.click(within(strip).getByRole('button', { name: 'Foto 1 von 2 ansehen' }));

    const viewer = screen.getByRole('dialog', { name: 'Castelo de São Jorge · 1/2' });
    expect(within(viewer).getByRole('img', { name: 'Castelo de São Jorge, Foto 1 von 2' })).toHaveAttribute(
      'src',
      '/api/photos/assets/p1/thumbnail?size=preview',
    );
    // Shown whole, portrait photos too: never cropped to the frame.
    expect(within(viewer).getByRole('img', { name: 'Castelo de São Jorge, Foto 1 von 2' })).toHaveClass('object-contain');
    expect(within(viewer).getByRole('img', { name: 'Castelo de São Jorge, Foto 1 von 2' })).not.toHaveClass('object-cover');
    expect(within(viewer).getByText('Fr., 1. Mai, 10:00 Uhr')).toBeInTheDocument();
    await user.click(within(viewer).getByRole('button', { name: 'Nächstes Foto' }));
    expect(screen.getByRole('dialog', { name: 'Castelo de São Jorge · 2/2' })).toBeInTheDocument();
    expect(within(viewer).getByText('Aufnahmezeit unbekannt')).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('dialog', { name: 'Castelo de São Jorge · 1/2' })).toBeInTheDocument();
    expect(within(viewer).getByRole('link', { name: 'In Immich öffnen' })).toHaveAttribute(
      'href',
      'https://immich.example.net/photos/p1',
    );

    await user.click(within(viewer).getByRole('button', { name: /Vom Ort entfernen/ }));
    await waitFor(() => expect(requests(fetchMock, 'DELETE').map(([url]) => url)).toEqual([`/api/trips/${trip.id}/photos/x1`]));
    expect(await screen.findByRole('dialog', { name: 'Castelo de São Jorge · 1/1' })).toBeInTheDocument();
  });

  it('stays out of sight without a photo library for the account', async () => {
    const { trip, castelo } = buildTrip();
    trip.photos = [photo('x1', castelo.id, 'p1')];
    renderTrip(trip, undefined, null);
    expect(await screen.findByText('Castelo de São Jorge')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('list', { name: /Fotos von/ })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Fotos aus Immich zuordnen' })).not.toBeInTheDocument();
  });

  it('explains a failing library', async () => {
    const user = userEvent.setup();
    const { trip } = buildTrip();
    renderTrip(trip, (url) =>
      url === '/api/photos/albums'
        ? json({ error: 'photos_unavailable', message: 'Immich ist nicht erreichbar' }, 502)
        : undefined,
    );
    const dialog = await openDialog(user);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Immich ist nicht erreichbar');
  });

  it('explains a linked album that is gone from Immich instead of loading forever', async () => {
    const user = userEvent.setup();
    const { trip } = buildTrip();
    const GONE = 'a1b00000-0000-4000-8000-0000000000ff';
    trip.photoAlbumId = GONE;
    renderTrip(trip, (url) =>
      url === `/api/photos/albums/${GONE}` ? json({ error: 'not_found', message: 'Album nicht gefunden' }, 404) : undefined,
    );
    const dialog = await openDialog(user);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Das Album gibt es in Immich nicht (mehr). Bitte ein anderes wählen oder das Album trennen.',
    );
    const select = within(dialog).getByRole('combobox', { name: 'Album' });
    expect(select).toHaveValue(GONE);
    expect(within(select).getByRole('option', { name: 'Verknüpftes Album (nicht gefunden)' })).toBeInTheDocument();
    await user.selectOptions(select, LISBON);
    expect(await within(dialog).findByRole('region', { name: /^Castelo de São Jorge · / })).toBeInTheDocument();
  });

  it('Escape clears the selection first, and closing asks before dropping changes', async () => {
    const user = userEvent.setup();
    const { trip } = buildTrip();
    const confirm = vi.spyOn(window, 'confirm');
    renderTrip(trip);
    const dialog = await openDialog(user);
    const tile = await within(dialog).findByRole('button', { name: /abend\.jpg/ });
    await user.click(tile);
    await user.keyboard('{Escape}');
    expect(tile).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('dialog', { name: 'Fotos aus Immich zuordnen' })).toBeInTheDocument();

    // Suggestions alone are not a change: closing needs no question.
    await user.click(tile);
    await user.click(within(dialog).getByRole('button', { name: 'Zuordnung lösen' }));
    // Focus stays in the dialog, on the announcement of what happened.
    await waitFor(() => expect(within(dialog).getByRole('status')).toHaveFocus());
    expect(within(dialog).getByRole('status')).toHaveTextContent('1 Foto nicht mehr zugeordnet.');

    confirm.mockReturnValueOnce(false);
    await user.keyboard('{Escape}');
    expect(confirm).toHaveBeenCalledWith('Fenster schließen? Die geänderten Zuordnungen gehen verloren.');
    expect(screen.getByRole('dialog', { name: 'Fotos aus Immich zuordnen' })).toBeInTheDocument();
    confirm.mockReturnValueOnce(true);
    await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('has one tab stop per group; arrow keys move between its photos', async () => {
    const user = userEvent.setup();
    const { trip, castelo } = buildTrip();
    trip.photoAlbumId = LISBON;
    trip.photos = [photo('x1', castelo.id, 'p1'), photo('x2', castelo.id, 'p2')];
    renderTrip(trip);
    const dialog = await openDialog(user);
    const group = await within(dialog).findByRole('region', { name: /^Castelo de São Jorge · / });
    const [first, second] = within(group).getAllByRole('button', { name: /\.jpg/ });
    expect(first).toHaveAttribute('tabindex', '0');
    expect(second).toHaveAttribute('tabindex', '-1');
    first!.focus();
    await user.keyboard('{ArrowRight}');
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute('tabindex', '0');
    expect(first).toHaveAttribute('tabindex', '-1');
    await user.keyboard('{Home}');
    expect(first).toHaveFocus();
  });

  it('opens a single photo without focusing the remove button', async () => {
    const user = userEvent.setup();
    const { trip, castelo } = buildTrip();
    trip.photos = [photo('x1', castelo.id, 'p1')];
    renderTrip(trip);
    const strip = await screen.findByRole('list', { name: 'Fotos von Castelo de São Jorge' });
    await user.click(within(strip).getByRole('button', { name: 'Foto 1 von 1 ansehen' }));
    expect(screen.getByRole('link', { name: 'In Immich öffnen' })).toHaveFocus();
  });

  it('counts photos of a place removed meanwhile as not assigned, and leaves them out when saving', async () => {
    const user = userEvent.setup();
    const { trip, castelo } = buildTrip();
    trip.photoAlbumId = LISBON;
    // x9 belongs to a place that is gone from the plan (removed, waiting for undo).
    trip.photos = [photo('x1', castelo.id, 'p1'), photo('x9', 'removed-place', 'p2')];
    const { fetchMock } = renderTrip(trip, (url, init) => (init?.method === 'PUT' ? json({ trip }) : undefined));
    const dialog = await openDialog(user);
    const rest = await within(dialog).findByRole('region', { name: 'Nicht zugeordnet' });
    expect(within(rest).getByRole('button', { name: /abend\.jpg/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(requests(fetchMock, 'PUT')).toHaveLength(1));
    expect(JSON.parse(String((requests(fetchMock, 'PUT')[0]![1] as RequestInit).body))).toEqual({
      albumId: LISBON,
      assignments: [{ assetId: 'p1', itemId: castelo.id }],
    });
  });

  it('hides and shows photos in the viewer, and all of a place from its menu', async () => {
    const user = userEvent.setup();
    const { trip, castelo } = buildTrip();
    trip.photoAlbumId = LISBON;
    trip.photos = [photo('x1', castelo.id, 'p1'), photo('x2', castelo.id, 'p2')];
    let current = trip;
    const { fetchMock } = renderTrip(trip, (url, init) => {
      if (init?.method !== 'PATCH') return undefined;
      const { photoIds, hidden } = JSON.parse(String(init.body)) as { photoIds: string[]; hidden: boolean };
      current = { ...current, photos: current.photos.map((p) => (photoIds.includes(p.id) ? { ...p, hidden } : p)) };
      return json({ trip: current });
    });
    const strip = await screen.findByRole('list', { name: 'Fotos von Castelo de São Jorge' });
    await user.click(within(strip).getByRole('button', { name: 'Foto 1 von 2 ansehen' }));
    const viewer = screen.getByRole('dialog', { name: 'Castelo de São Jorge · 1/2' });
    await user.click(within(viewer).getByRole('button', { name: 'Ausblenden' }));
    expect(await within(viewer).findByRole('button', { name: 'Einblenden' })).toBeInTheDocument();
    expect(within(viewer).getByText(/nicht in der Präsentation und nicht im geteilten Link/)).toBeInTheDocument();
    // Still on the place, dimmed and marked.
    expect(within(strip).getByRole('button', { name: 'Foto 1 von 2 ansehen (ausgeblendet)' })).toBeInTheDocument();

    await user.click(within(viewer).getByRole('button', { name: 'Einblenden' }));
    expect(await within(viewer).findByRole('button', { name: 'Ausblenden' })).toBeInTheDocument();
    const bodies = requests(fetchMock, 'PATCH').map(([url, init]) => [url, JSON.parse(String((init as RequestInit).body))]);
    expect(bodies).toEqual([
      [`/api/trips/${trip.id}/photos`, { photoIds: ['x1'], hidden: true }],
      [`/api/trips/${trip.id}/photos`, { photoIds: ['x1'], hidden: false }],
    ]);
    await user.click(within(viewer).getByRole('button', { name: 'Schließen' }));

    await user.click(screen.getByRole('button', { name: 'Optionen für Castelo de São Jorge' }));
    await user.click(screen.getByRole('menuitem', { name: 'Alle Fotos ausblenden' }));
    await waitFor(() => expect(requests(fetchMock, 'PATCH')).toHaveLength(3));
    expect(JSON.parse(String((requests(fetchMock, 'PATCH')[2]![1] as RequestInit).body))).toEqual({
      photoIds: ['x1', 'x2'],
      hidden: true,
    });
    await user.click(screen.getByRole('button', { name: 'Optionen für Castelo de São Jorge' }));
    expect(screen.getByRole('menuitem', { name: 'Alle Fotos einblenden' })).toBeInTheDocument();
  });

  it('hides and shows selected photos in the dialog, saved with the assignments', async () => {
    const user = userEvent.setup();
    const { trip, castelo, alfama } = buildTrip();
    trip.photoAlbumId = LISBON;
    trip.photos = [photo('x1', castelo.id, 'p1', null, true), photo('x2', alfama.id, 'p2')];
    const { fetchMock } = renderTrip(trip, (url, init) => (init?.method === 'PUT' ? json({ trip }) : undefined));
    const dialog = await openDialog(user);
    const castle = await within(dialog).findByRole('button', { name: /castelo\.jpg.*ausgeblendet/ });
    expect(within(dialog).getByText(/2 von 2 Fotos zugeordnet, davon 1 ausgeblendet/)).toBeInTheDocument();
    const evening = within(dialog).getByRole('button', { name: /abend\.jpg/ });
    expect(evening).not.toHaveAccessibleName(/ausgeblendet/);

    // Both selected: one is hidden, one is not, so both ways are offered.
    await user.click(castle);
    await user.click(evening);
    await user.click(within(dialog).getByRole('button', { name: 'Ausblenden' }));
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      '2 Fotos ausgeblendet – nicht in der Präsentation und im geteilten Link.',
    );
    expect(within(dialog).getByRole('button', { name: /abend\.jpg.*ausgeblendet/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /castelo\.jpg/ }));
    expect(within(dialog).queryByRole('button', { name: 'Ausblenden' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Einblenden' }));
    expect(within(dialog).getByRole('status')).toHaveTextContent('1 Foto wieder eingeblendet.');

    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(requests(fetchMock, 'PUT')).toHaveLength(1));
    expect(JSON.parse(String((requests(fetchMock, 'PUT')[0]![1] as RequestInit).body))).toEqual({
      albumId: LISBON,
      assignments: [
        { assetId: 'p1', itemId: castelo.id, hidden: false },
        { assetId: 'p2', itemId: alfama.id, hidden: true },
      ],
    });
  });

  it('saves only the flags changed in the dialog, not ones changed elsewhere meanwhile', async () => {
    const user = userEvent.setup();
    const { trip, castelo, alfama } = buildTrip();
    trip.photoAlbumId = LISBON;
    trip.photos = [photo('x1', castelo.id, 'p1'), photo('x2', alfama.id, 'p2', null, true)];
    const { fetchMock, client } = renderTrip(trip, (url, init) => (init?.method === 'PUT' ? json({ trip }) : undefined));
    const dialog = await openDialog(user);
    expect(await within(dialog).findByRole('button', { name: /abend\.jpg.*ausgeblendet/ })).toBeInTheDocument();

    // On the phone, the castle is hidden and the evening shown again; the open dialog follows.
    act(() =>
      client.setQueryData(keys.trip(trip.id), {
        ...trip,
        photos: [photo('x1', castelo.id, 'p1', null, true), photo('x2', alfama.id, 'p2')],
      }),
    );
    expect(await within(dialog).findByRole('button', { name: /castelo\.jpg.*ausgeblendet/ })).toBeInTheDocument();
    const evening = within(dialog).getByRole('button', { name: /abend\.jpg/ });
    expect(evening).not.toHaveAccessibleName(/ausgeblendet/);

    await user.click(evening);
    await user.click(within(dialog).getByRole('button', { name: 'Ausblenden' }));
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(requests(fetchMock, 'PUT')).toHaveLength(1));
    // The castle's flag is left out, so the server keeps it hidden.
    expect(JSON.parse(String((requests(fetchMock, 'PUT')[0]![1] as RequestInit).body))).toEqual({
      albumId: LISBON,
      assignments: [
        { assetId: 'p1', itemId: castelo.id },
        { assetId: 'p2', itemId: alfama.id, hidden: true },
      ],
    });
  });

  it('hides only assigned photos, as only those are saved', async () => {
    const user = userEvent.setup();
    const { trip, castelo } = buildTrip();
    const { fetchMock } = renderTrip(trip, (url, init) => (init?.method === 'PUT' ? json({ trip }) : undefined));
    const dialog = await openDialog(user);
    // Suggested: the castle photo to the castle, the evening one to no place.
    const rest = await within(dialog).findByRole('region', { name: 'Nicht zugeordnet' });
    await user.click(within(rest).getByRole('button', { name: /abend\.jpg/ }));
    expect(within(dialog).queryByRole('button', { name: 'Ausblenden' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Einblenden' })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /castelo\.jpg/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Ausblenden' }));
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      '1 Foto ausgeblendet – nicht in der Präsentation und im geteilten Link. Nicht zugeordnete Fotos lassen sich nicht ausblenden.',
    );
    expect(within(rest).getByRole('button', { name: /abend\.jpg/ })).not.toHaveAccessibleName(/ausgeblendet/);

    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(requests(fetchMock, 'PUT')).toHaveLength(1));
    expect(JSON.parse(String((requests(fetchMock, 'PUT')[0]![1] as RequestInit).body))).toEqual({
      albumId: LISBON,
      assignments: [{ assetId: 'p1', itemId: castelo.id, hidden: true }],
    });
  });
});
