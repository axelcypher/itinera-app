import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig, PlaceDetails, PublicTrip, TripCover, TripDetail, TripSummary } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import type * as ImageModule from '../../lib/image';
import { downscaleImage } from '../../lib/image';
import { keys } from '../../lib/queries';
import { HomePage } from '../../pages/HomePage';
import { PresentPage } from '../../pages/PresentPage';
import { SharePage } from '../../pages/SharePage';
import { TripPage } from '../../pages/TripPage';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';

// jsdom has no canvas: the downscale is the browser's job, the dialog only hands its result on.
vi.mock('../../lib/image', async (original) => ({
  ...(await original<typeof ImageModule>()),
  downscaleImage: vi.fn(async () => new Blob(['small'], { type: 'image/jpeg' })),
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const LIBRARY: AppConfig['photos'] = { webUrl: 'https://immich.example.net' };
const ALBUM = 'a1b00000-0000-4000-8000-000000000001';
const DESTINATION_PHOTO = 'places/mock_lisbon_city/photos/first';
const CASTLE_PHOTO = 'places/mock_castelo/photos/one';

const upload: TripCover = { kind: 'upload', version: 'v1', position: 20 };
const immich = (assetId = 'a2'): TripCover => ({ kind: 'immich', assetId, version: 'v2', position: 50 });
const ANA = [{ name: 'Ana', uri: 'https://maps.google.com/contrib/ana' }];
const google = (photoName = DESTINATION_PHOTO): Extract<TripCover, { kind: 'google' }> => ({
  kind: 'google',
  photoName,
  credit: ANA,
  position: 50,
});

const destination: PlaceDetails = {
  ...place('Lissabon'),
  placeId: 'mock_lisbon_city',
  photoName: DESTINATION_PHOTO,
  website: null,
  phone: null,
  openingHours: [],
  summary: null,
  photos: [
    { name: DESTINATION_PHOTO, attributions: ANA },
    { name: 'places/mock_lisbon_city/photos/second', attributions: [{ name: 'Bruno', uri: null }] },
  ],
  priceLevel: null,
  types: [],
};

function buildTrip(overrides: Partial<TripDetail> = {}) {
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  const castelo = item(day.id, { place: { ...place('Castelo'), photoName: CASTLE_PHOTO } });
  const alfama = item(day.id, { place: place('Alfama') });
  day.items = [castelo, alfama];
  return makeTrip({
    startDate: '2026-05-01',
    endDate: '2026-05-01',
    sections: [day],
    cover: google(),
    photoAlbumId: ALBUM,
    photos: [
      { id: 'x1', itemId: castelo.id, assetId: 'a1', takenAt: '2026-05-01T09:00', hidden: true },
      { id: 'x2', itemId: castelo.id, assetId: 'a2', takenAt: '2026-05-01T10:00', hidden: false },
    ],
    ...overrides,
  });
}

const config = (photos: AppConfig['photos']): AppConfig => ({
  placesProvider: 'mock',
  mapsApiKey: null,
  mapId: null,
  registrationOpen: false,
  setupTokenRequired: false,
  photos,
  oidc: null,
  passwordLogin: true,
});

/** The planner, with a server that answers cover changes with `next` (the trip with its new cover). */
function renderPlanner(trip: TripDetail, photos: AppConfig['photos'] = LIBRARY) {
  let current = trip;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/config') return json(config(photos));
    if (url === '/api/auth/me') return json({ user: { id: 'u', email: 'a@b.c', name: 'Reisende' } });
    if (url === '/api/places/mock_lisbon_city') return json(destination);
    if (url === `/api/photos/albums/${ALBUM}`) {
      return json([
        { id: 'a1', fileName: 'versteckt.jpg', takenAt: null, lat: null, lng: null },
        { id: 'a2', fileName: 'castelo.jpg', takenAt: null, lat: null, lng: null },
        { id: 'a3', fileName: 'tram.jpg', takenAt: null, lat: null, lng: null },
      ]);
    }
    if (url.includes('/recommendations') || url === '/api/saved-places') return json([]);
    if (url.includes('/route')) return json({ sectionId: '', mode: 'DRIVE', segments: [] });
    if (url.startsWith(`/api/trips/${trip.id}/cover`) && init?.method) {
      const cover: TripCover | null =
        init.method === 'DELETE'
          ? google()
          : init.method === 'POST'
            ? { ...upload, position: 50 }
            : init.method === 'PATCH'
              ? { ...current.cover!, position: (JSON.parse(init.body as string) as { position: number }).position }
              : (() => {
                  const body = JSON.parse(init.body as string) as { kind: string; photoName?: string; assetId?: string };
                  return body.kind === 'google' ? google(body.photoName) : immich(body.assetId);
                })();
      current = { ...current, cover };
      return json({ trip: current });
    }
    return json(current);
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
  return { fetchMock };
}

const coverCalls = (fetchMock: ReturnType<typeof vi.fn>, tripId: string) =>
  fetchMock.mock.calls
    .filter(([url, init]) => String(url).startsWith(`/api/trips/${tripId}/cover`) && (init as RequestInit | undefined)?.method)
    .map(([url, init]) => {
      const { method, body } = init as RequestInit;
      return { url: String(url), method, body: typeof body === 'string' ? (JSON.parse(body) as unknown) : body };
    });

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Titelbild ändern' }));
  return screen.getByRole('dialog', { name: 'Titelbild ändern' });
}

/** The image an element (header, card, slide) shows as the cover. */
const coverImage = (url: string) => document.querySelector<HTMLImageElement>(`img[src="${url}"]`);

describe('cover dialog', () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("offers the destination's and the places' Google photos and saves a pick", async () => {
    const user = userEvent.setup();
    const trip = buildTrip();
    const { fetchMock } = renderPlanner(trip);
    const dialog = await openDialog(user);
    expect(within(dialog).getByRole('button', { name: 'Fotos der Orte' })).toHaveAttribute('aria-pressed', 'true');
    const ofDestination = await within(dialog).findByRole('region', { name: 'Lissabon' });
    const tiles = within(ofDestination).getAllByRole('button');
    expect(tiles.map((t) => t.getAttribute('aria-label'))).toEqual(['Lissabon, Foto 1', 'Lissabon, Foto 2']);
    // Google's photos with their authors.
    expect(tiles.map((t) => t.getAttribute('title'))).toEqual(['Lissabon, Foto 1 – Foto: Ana', 'Lissabon, Foto 2 – Foto: Bruno']);
    expect(within(tiles[1]!).getByText('Bruno')).toBeInTheDocument();
    expect(within(dialog).getByText('Google-Fotos können sich mit der Zeit ändern.')).toBeInTheDocument();
    // The current cover is marked.
    expect(tiles[0]).toHaveAttribute('aria-pressed', 'true');
    // Places without a photo of their own are left out.
    const ofPlaces = within(dialog).getByRole('region', { name: 'Orte der Reise' });
    expect(
      within(ofPlaces)
        .getAllByRole('button')
        .map((t) => t.getAttribute('aria-label')),
    ).toEqual(['Castelo']);

    await user.click(within(ofPlaces).getByRole('button', { name: 'Castelo' }));
    expect(coverCalls(fetchMock, trip.id)).toEqual([
      { url: `/api/trips/${trip.id}/cover`, method: 'PUT', body: { kind: 'google', photoName: CASTLE_PHOTO } },
    ]);
    await waitFor(() =>
      expect(within(ofPlaces).getByRole('button', { name: 'Castelo' })).toHaveAttribute('aria-pressed', 'true'),
    );
    expect(await within(dialog).findByText('Foto als Titelbild gespeichert.')).toHaveAttribute('role', 'status');
    // The header follows.
    expect(coverImage(`/api/places/photo?name=${encodeURIComponent(CASTLE_PHOTO)}&w=1200`)).not.toBeNull();
    // A second pick says so again: the live region is emptied first.
    await user.click(within(ofDestination).getByRole('button', { name: 'Lissabon, Foto 2' }));
    await waitFor(() => expect(within(dialog).queryByText('Foto als Titelbild gespeichert.')).not.toBeInTheDocument());
    expect(await within(dialog).findByText('Foto als Titelbild gespeichert.')).toHaveAttribute('role', 'status');
  });

  it("offers the album's shown photos first, the rest of the album on request", async () => {
    const user = userEvent.setup();
    const trip = buildTrip();
    const { fetchMock } = renderPlanner(trip);
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole('button', { name: 'Immich-Album' }));
    const assigned = within(dialog).getByRole('region', { name: 'Den Orten zugeordnet' });
    // The hidden photo is not offered.
    expect(
      within(assigned)
        .getAllByRole('button')
        .map((t) => t.getAttribute('aria-label')),
    ).toEqual(['Foto von Castelo']);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/photos/albums/'))).toBe(false);

    await user.click(within(dialog).getByRole('button', { name: 'Ganzes Album durchsuchen' }));
    const rest = await within(dialog).findByRole('region', { name: 'Weitere Fotos des Albums' });
    expect(
      within(rest)
        .getAllByRole('button')
        .map((t) => t.getAttribute('aria-label')),
    ).toEqual(['tram.jpg']);
    await user.click(within(rest).getByRole('button', { name: 'tram.jpg' }));
    expect(coverCalls(fetchMock, trip.id)).toEqual([
      { url: `/api/trips/${trip.id}/cover`, method: 'PUT', body: { kind: 'immich', assetId: 'a3' } },
    ]);
    await waitFor(() => expect(coverImage(`/api/trips/${trip.id}/cover?v=v2`)).not.toBeNull());
  });

  it('explains when there is no album or no library', async () => {
    const user = userEvent.setup();
    renderPlanner(buildTrip({ photoAlbumId: null, photos: [] }));
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole('button', { name: 'Immich-Album' }));
    expect(within(dialog).getByText(/mit keinem Immich-Album verknüpft/)).toBeInTheDocument();
  });

  it('uploads an own image after scaling it down', async () => {
    const user = userEvent.setup();
    const trip = buildTrip();
    const { fetchMock } = renderPlanner(trip);
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole('button', { name: 'Hochladen' }));
    const photo = new File(['big original'], 'urlaub.png', { type: 'image/png' });
    await user.upload(within(dialog).getByLabelText('Bild hochladen'), photo);

    await waitFor(() => expect(coverCalls(fetchMock, trip.id)).toHaveLength(1));
    expect(downscaleImage).toHaveBeenCalledWith(photo);
    const [call] = coverCalls(fetchMock, trip.id);
    expect(call).toMatchObject({ url: `/api/trips/${trip.id}/cover/upload`, method: 'POST' });
    const sent = (call!.body as FormData).get('file') as File;
    expect(sent.name).toBe('titelbild.jpg');
    // The scaled-down image, not the original.
    expect([sent.type, sent.size]).toEqual(['image/jpeg', 'small'.length]);
    await waitFor(() => expect(coverImage(`/api/trips/${trip.id}/cover?v=v1`)).not.toBeNull());
  });

  it('refuses other file types without uploading', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const trip = buildTrip();
    const { fetchMock } = renderPlanner(trip);
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole('button', { name: 'Hochladen' }));
    await user.upload(within(dialog).getByLabelText('Bild hochladen'), new File(['GIF89a'], 'a.gif', { type: 'image/gif' }));
    expect(await screen.findByText('Bitte ein JPEG-, PNG- oder WebP-Bild wählen.')).toBeInTheDocument();
    expect(downscaleImage).not.toHaveBeenCalled();
    expect(coverCalls(fetchMock, trip.id)).toEqual([]);
  });

  it("resets to the destination's photo and saves the crop when done", async () => {
    const user = userEvent.setup();
    const trip = buildTrip({ cover: upload });
    const { fetchMock } = renderPlanner(trip);
    const dialog = await openDialog(user);
    expect(within(dialog).getByRole('button', { name: 'Hochladen' })).toHaveAttribute('aria-pressed', 'true');
    const crop = within(dialog).getByRole('slider', { name: 'Bildausschnitt' });
    expect(crop).toHaveValue('20');

    await user.click(within(dialog).getByRole('button', { name: 'Zurücksetzen' }));
    await waitFor(() =>
      expect(coverCalls(fetchMock, trip.id)).toEqual([{ url: `/api/trips/${trip.id}/cover`, method: 'DELETE' }]),
    );
    // A new picture starts in the middle.
    await waitFor(() => expect(crop).toHaveValue('50'));

    fireEvent.change(crop, { target: { value: '60' } });
    expect(crop).toHaveValue('60');
    await user.click(within(dialog).getByRole('button', { name: 'Fertig' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(coverCalls(fetchMock, trip.id).at(-1)).toEqual({
      url: `/api/trips/${trip.id}/cover`,
      method: 'PATCH',
      body: { position: 60 },
    });
  });
});

describe('cover in the planner header and on the trip cards', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it.each([
    ['google', google(), `/api/places/photo?name=${encodeURIComponent(DESTINATION_PHOTO)}&w=1200`],
    ['upload', upload, 'cover?v=v1'],
    ['immich', immich(), 'cover?v=v2'],
  ] as const)('shows a %s cover in the header, cropped as chosen', async (_kind, cover, suffix) => {
    const trip = buildTrip({ cover });
    renderPlanner(trip);
    await screen.findByRole('button', { name: 'Titelbild ändern' });
    const url = suffix.startsWith('/') ? suffix : `/api/trips/${trip.id}/${suffix}`;
    const image = coverImage(url);
    expect(image).toHaveAttribute('alt', 'Lissabon');
    expect(image!.style.objectPosition).toBe(`50% ${cover.position}%`);
    // Only Google's photos name their author.
    const credit = screen.queryByText('Foto:', { exact: false });
    if (cover.kind === 'google') {
      expect(within(credit!).getByRole('link', { name: 'Ana' })).toHaveAttribute('href', ANA[0]!.uri);
    } else {
      expect(credit).toBeNull();
    }
  });

  it('names no one when the author of a Google cover is unknown', async () => {
    renderPlanner(buildTrip({ cover: { ...google(), credit: [] } }));
    await screen.findByRole('button', { name: 'Titelbild ändern' });
    expect(screen.queryByText('Foto:', { exact: false })).toBeNull();
  });

  const homeTrips = (): TripSummary[] => [
    { ...buildTrip({ title: 'Mit Upload', cover: upload }), placeCount: 2 },
    { ...buildTrip({ title: 'Mit Google', cover: google() }), placeCount: 2 },
    { ...buildTrip({ title: 'Ohne Bild', cover: null }), placeCount: 0 },
  ];

  function renderHome(trips: TripSummary[]) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url === '/api/trips' ? json(trips) : json({ error: 'not_found', message: 'x' }, 404))),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MemoryRouter>
            <HomePage />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );
  }

  it('shows each kind of cover on the home page', async () => {
    const trips = homeTrips();
    window.localStorage.setItem('itinera.home.view', 'cards');
    renderHome(trips);
    await screen.findByText('Mit Upload');
    expect(coverImage(`/api/trips/${trips[0]!.id}/cover?v=v1`)!.style.objectPosition).toBe('50% 20%');
    expect(coverImage(`/api/places/photo?name=${encodeURIComponent(DESTINATION_PHOTO)}&w=800`)).not.toBeNull();
    expect(document.querySelectorAll('img[alt="Lissabon"]')).toHaveLength(2);
    // Only the Google cover names its author, and not inside the card's link.
    const credits = screen.getAllByText('Foto:', { exact: false });
    expect(credits).toHaveLength(1);
    expect(within(credits[0]!).getByRole('link', { name: 'Ana' }).closest('a[href^="/trips"]')).toBeNull();
  });

  it('shows the covers on the home page’s timeline too, the Google author outside the link', async () => {
    const trips = homeTrips();
    renderHome(trips);
    const timeline = await screen.findByRole('list', { name: 'Zeitleiste deiner Reisen' });
    expect(coverImage(`/api/trips/${trips[0]!.id}/cover?v=v1`)!.style.objectPosition).toBe('50% 20%');
    expect(coverImage(`/api/places/photo?name=${encodeURIComponent(DESTINATION_PHOTO)}&w=200`)).not.toBeNull();
    const credits = within(timeline).getAllByText('Foto:', { exact: false });
    expect(credits).toHaveLength(1);
    expect(within(credits[0]!).getByRole('link', { name: 'Ana' }).closest('a[href^="/trips"]')).toBeNull();
  });
});

const TOKEN = 'T'.repeat(43);

function renderShare(trip: PublicTrip, search = '') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === `/api/public/${TOKEN}` ? json(trip) : json({ error: 'not_found', message: 'Nicht gefunden' }, 404),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/share/${TOKEN}${search}`]}>
        <Routes>
          <Route path="/share/:token" element={<SharePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function publicTrip(cover: TripCover | null): PublicTrip {
  const { title, destination, startDate, endDate, sections } = buildTrip();
  return { title, destination, startDate, endDate, cover, sections, photos: [] };
}

describe('cover behind the public link', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it.each([
    ['upload', upload, `/api/public/${TOKEN}/cover?v=v1`],
    ['immich', { ...immich(), assetId: '' }, `/api/public/${TOKEN}/cover?v=v2`],
    ['google', google(), `/api/public/${TOKEN}/place-photo?name=${encodeURIComponent(DESTINATION_PHOTO)}&w=1200`],
  ] as const)('shows a %s cover through the link, and hides it with the photos', async (_kind, cover, url) => {
    const user = userEvent.setup();
    renderShare(publicTrip(cover));
    await screen.findByRole('heading', { level: 1, name: 'Reise nach Lissabon' });
    expect(coverImage(url)!.style.objectPosition).toBe(`50% ${cover.position}%`);
    expect(screen.queryByRole('link', { name: 'Ana' }) !== null).toBe(cover.kind === 'google');
    await user.click(screen.getByRole('switch', { name: 'Fotos anzeigen' }));
    expect(coverImage(url)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Ana' })).toBeNull();
  });

  it("opens the link's presentation on the uploaded cover", async () => {
    renderShare(publicTrip(upload), '?ansicht=praesentation');
    await screen.findByRole('button', { name: /Präsentation starten/ });
    expect(coverImage(`/api/public/${TOKEN}/cover?v=v1`)!.style.objectPosition).toBe('50% 20%');
  });
});

describe('cover on the presentation title page', () => {
  afterEach(() => vi.unstubAllGlobals());

  function renderPresentation(trip: TripDetail) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url === '/api/config' ? json(config(LIBRARY)) : json(trip))),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(keys.trip(trip.id), trip);
    client.setQueryData(keys.config, config(LIBRARY));
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/trips/${trip.id}/present`]}>
          <Routes>
            <Route path="/trips/:tripId/present" element={<PresentPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('prefers an own cover to the first photo of a station', async () => {
    const trip = buildTrip({ cover: immich('a9') });
    renderPresentation(trip);
    await screen.findByRole('button', { name: /Präsentation starten/ });
    expect(coverImage(`/api/trips/${trip.id}/cover?v=v2`)).not.toBeNull();
    expect(coverImage('/api/photos/assets/a2/thumbnail?size=preview')).toBeNull();
  });

  it('keeps a Google cover behind the own photos, which need no author named', async () => {
    const trip = buildTrip({ cover: google(CASTLE_PHOTO) });
    renderPresentation(trip);
    await screen.findByRole('button', { name: /Präsentation starten/ });
    expect(coverImage('/api/photos/assets/a2/thumbnail?size=preview')).not.toBeNull();
    expect(document.querySelector('img[src*="/api/places/photo"]')).toBeNull();
    expect(screen.queryByText('Foto:', { exact: false })).toBeNull();
  });

  it('shows the Google cover when no station has own photos', async () => {
    const trip = buildTrip({ cover: { ...google(CASTLE_PHOTO), position: 80 }, photos: [] });
    renderPresentation(trip);
    await screen.findByRole('button', { name: /Präsentation starten/ });
    expect(coverImage(`/api/places/photo?name=${encodeURIComponent(CASTLE_PHOTO)}&w=1200`)!.style.objectPosition).toBe('50% 80%');
    expect(screen.getByRole('link', { name: 'Ana' })).toHaveAttribute('href', ANA[0]!.uri);
  });
});
