import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigationType } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig, PlaceDetails, TripDetail } from '@itinera/shared';
import { keys } from '../lib/queries';
import { item, place, section, trip as makeTrip } from '../test/fixtures';
import { PresentPage } from './PresentPage';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function buildTrip() {
  const day = section({ type: 'day', date: '2026-05-01', subtitle: 'Altstadt' });
  const castelo = item(day.id, { place: place('Castelo'), startTime: '09:00', endTime: '11:00', notes: 'Früh da sein' });
  const alfama = item(day.id, { place: place('Alfama') });
  const quiet = item(day.id, { place: place('Miradouro') });
  day.items = [castelo, alfama, quiet];
  const trip = makeTrip({
    title: 'Lissabon im Mai',
    startDate: '2026-05-01',
    endDate: '2026-05-01',
    sections: [day],
    photoAlbumId: 'album',
    photos: [
      { id: 'x1', itemId: castelo.id, assetId: 'a1', takenAt: '2026-05-01T09:15', hidden: false },
      { id: 'x2', itemId: castelo.id, assetId: 'a2', takenAt: '2026-05-01T10:30', hidden: false },
      { id: 'x3', itemId: alfama.id, assetId: 'a3', takenAt: '2026-05-01T12:00', hidden: false },
    ],
  });
  return { trip, castelo, alfama };
}

const details = (name: string): PlaceDetails => ({
  ...place(name),
  website: 'https://www.castelodesaojorge.pt/',
  phone: null,
  openingHours: [
    'Montag: 09:00–21:00',
    'Dienstag: 09:00–21:00',
    'Mittwoch: 09:00–21:00',
    'Donnerstag: 09:00–21:00',
    'Freitag: 09:00–21:00',
    'Samstag: 09:00–21:00',
    'Sonntag: 09:00–21:00',
  ],
  googleMapsUri: 'https://maps.example/castelo',
  summary: 'Maurische Burg hoch über der Altstadt.',
  photos: [{ name: 'places/castelo/photos/one', attributions: [{ name: 'Ana', uri: null }] }],
  priceLevel: 1,
  types: [],
});

function HistoryAction() {
  return <p data-testid="history">{useNavigationType()}</p>;
}

function renderPresentation(
  trip: TripDetail,
  photos: AppConfig['photos'] = { webUrl: 'https://immich.example.net' },
  search = '',
  fromPlanner = false,
  googleDown = false,
) {
  const fetchMock = vi.fn(async (url: string) => {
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
    if (googleDown && url.startsWith('/api/places/')) {
      return json({ error: 'places_unavailable', message: 'Google ist gerade nicht erreichbar' }, 502);
    }
    const match = /^\/api\/places\/mock_(\w+)/.exec(url);
    if (match) return json(details(match[1]![0]!.toUpperCase() + match[1]!.slice(1)));
    return json(trip);
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(keys.trip(trip.id), trip);
  client.setQueryData(keys.config, {
    placesProvider: 'mock',
    mapsApiKey: null,
    mapId: null,
    registrationOpen: false,
    setupTokenRequired: false,
    photos,
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={[
          ...(fromPlanner ? [`/trips/${trip.id}`] : []),
          { pathname: `/trips/${trip.id}/present`, search, state: fromPlanner ? { fromPlanner: true } : null },
        ]}
        initialIndex={fromPlanner ? 1 : 0}
      >
        <Routes>
          <Route path="/trips/:tripId/present" element={<PresentPage />} />
          <Route
            path="/trips/:tripId"
            element={
              <>
                <p>Planer</p>
                <HistoryAction />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { fetchMock };
}

const live = () => document.querySelector('[aria-live="polite"]')!;

describe('presentation mode', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('opens on a title page and walks through days, station overviews and photos', async () => {
    const user = userEvent.setup();
    const { trip } = buildTrip();
    renderPresentation(trip);
    expect(screen.getByRole('heading', { level: 1, name: 'Lissabon im Mai' })).toBeInTheDocument();
    expect(await screen.findByText('3 Fotos')).toBeInTheDocument();
    expect(screen.getByText('2 Stationen')).toBeInTheDocument();
    expect(document.title).toBe('Lissabon im Mai – Präsentation');

    await user.click(screen.getByRole('button', { name: /Präsentation starten/ }));
    expect(screen.getByRole('heading', { name: 'Tag 1' })).toBeInTheDocument();
    expect(screen.getByText('Altstadt')).toBeInTheDocument();
    expect(live()).toHaveTextContent('Tag 1, 2 Stationen');

    // The overview: Google's details, the plan's time and notes, and the way into the photos.
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('heading', { name: 'Castelo' })).toBeInTheDocument();
    expect(await screen.findByText('Maurische Burg hoch über der Altstadt.')).toBeInTheDocument();
    expect(screen.getByText('Freitag: 09:00–21:00')).toBeInTheDocument();
    expect(screen.getByText(/Tag 1 · Freitag, 1\. Mai · 09:00–11:00/)).toBeInTheDocument();
    expect(screen.getByText('Früh da sein')).toBeInTheDocument();
    expect(live()).toHaveTextContent('Station 1 von 2: Castelo');

    await user.click(screen.getByRole('button', { name: '2 eigene Fotos ansehen' }));
    expect(screen.getByRole('img', { name: 'Castelo, Foto 1 von 2' })).toHaveAttribute(
      'src',
      '/api/photos/assets/a1/thumbnail?size=preview',
    );
    expect(screen.getByText('Fr., 1. Mai, 09:15 Uhr')).toBeInTheDocument();
    await user.keyboard(' ');
    expect(screen.getByRole('img', { name: 'Castelo, Foto 2 von 2' })).toBeInTheDocument();
    expect(screen.getByText('Station 1/2')).toBeInTheDocument();

    // Down skips the rest of a station, up returns to its start.
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('heading', { name: 'Alfama' })).toBeInTheDocument();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('heading', { name: 'Castelo' })).toBeInTheDocument();
    await user.keyboard('{End}');
    expect(live()).toHaveTextContent('Ende der Präsentation');
    await user.click(screen.getByRole('button', { name: 'Von vorn' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Lissabon im Mai' })).toBeInTheDocument();
  });

  it('names the stage of a day’s chapter', async () => {
    const user = userEvent.setup();
    const { trip } = buildTrip();
    // The stage starts on the first day and goes on through the second, which does not start one.
    const second = section({ type: 'day', date: '2026-05-02' });
    const belem = item(second.id, { place: place('Belém') });
    second.items = [belem];
    trip.endDate = '2026-05-02';
    trip.sections = [{ ...trip.sections[0]!, stageTitle: 'Lissabon' }, second];
    trip.photos = [...trip.photos, { id: 'x4', itemId: belem.id, assetId: 'a4', takenAt: '2026-05-02T10:00', hidden: false }];
    renderPresentation(trip);
    await user.click(await screen.findByRole('button', { name: /Präsentation starten/ }));
    expect(screen.getByRole('heading', { name: 'Tag 1' }).previousSibling).toHaveTextContent('Etappe Lissabon');
    // On to the second day's chapter.
    for (let i = 0; i < 10 && !screen.queryByRole('heading', { name: 'Tag 2' }); i++) await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('heading', { name: 'Tag 2' }).previousSibling).toHaveTextContent('Etappe Lissabon');
  });

  it('leaves out the photos the owner hid', async () => {
    const user = userEvent.setup();
    const { trip } = buildTrip();
    trip.photos = trip.photos.map((p) => ({ ...p, hidden: p.id !== 'x1' }));
    renderPresentation(trip);
    // Alfama's only photo is hidden: it is a place without photos now.
    expect(await screen.findByText('1 Foto')).toBeInTheDocument();
    expect(screen.getByText('1 Station')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Präsentation starten/ }));
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'Eigenes Foto ansehen' })).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('img', { name: 'Castelo, Foto 1 von 1' })).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(live()).toHaveTextContent('Ende der Präsentation');
  });

  it('has buttons for photos and stations, and a progress bar to jump to any station', async () => {
    const user = userEvent.setup();
    const { trip } = buildTrip();
    renderPresentation(trip);
    await user.click(screen.getByRole('button', { name: 'Nächste Station' }));
    expect(screen.getByRole('heading', { name: 'Castelo' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(screen.getByRole('img', { name: 'Castelo, Foto 1 von 2' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Station 2: Alfama' }));
    expect(screen.getByRole('heading', { name: 'Alfama' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Station 2: Alfama' })).toHaveAttribute('aria-current', 'step');
    await user.click(screen.getByRole('button', { name: 'Vorherige Station' }));
    expect(screen.getByRole('heading', { name: 'Castelo' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(screen.getByRole('heading', { name: 'Tag 1' })).toBeInTheDocument();
  });

  it('keeps its place in the address, so a reload or a shared link opens the same page', async () => {
    const { trip, alfama } = buildTrip();
    renderPresentation(trip, undefined, `?s=station:${alfama.id}`);
    expect(screen.getByRole('heading', { name: 'Alfama' })).toBeInTheDocument();
  });

  it('can include places without own photos; the keys keep working after the checkbox', async () => {
    const user = userEvent.setup();
    const { trip } = buildTrip();
    renderPresentation(trip);
    await user.click(await screen.findByRole('checkbox', { name: 'Auch Orte ohne eigene Fotos zeigen' }));
    expect(screen.getByText('3 Stationen')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Station 3: Miradouro' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toHaveFocus();
    await user.keyboard('{PageDown}');
    expect(screen.getByRole('heading', { name: 'Tag 1' })).toBeInTheDocument();
    await user.keyboard('{PageDown}');
    expect(screen.getByRole('heading', { name: 'Castelo' })).toBeInTheDocument();
    await user.keyboard('{PageUp}');
    expect(screen.getByRole('heading', { name: 'Tag 1' })).toBeInTheDocument();
  });

  it('keeps focus in the presentation when the focused control goes away with its slide', async () => {
    const user = userEvent.setup();
    const { trip } = buildTrip();
    renderPresentation(trip);
    await user.click(screen.getByRole('button', { name: /Präsentation starten/ }));
    expect(screen.getByRole('region', { name: 'Lissabon im Mai' })).toHaveFocus();
  });

  it('opens on the title page for an unknown slide in the address', async () => {
    const { trip } = buildTrip();
    renderPresentation(trip, undefined, '?s=photo:gone');
    expect(screen.getByRole('heading', { level: 1, name: 'Lissabon im Mai' })).toBeInTheDocument();
  });

  it('explains an empty presentation', async () => {
    const empty = makeTrip({ title: 'Leer', sections: [section({ type: 'day', date: '2026-05-01' })] });
    renderPresentation(empty, null);
    expect(screen.getByText('Die Reise hat noch keine Orte.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Präsentation starten/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('without a photo library shows every planned place and no photo controls', async () => {
    const { trip } = buildTrip();
    renderPresentation(trip, null);
    await waitFor(() => expect(screen.getByText('3 Stationen')).toBeInTheDocument());
    expect(screen.queryByText(/Fotos$/)).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('follows swipes: sideways through photos, up and down between stations', async () => {
    const { trip } = buildTrip();
    renderPresentation(trip, undefined, `?s=photo:x1`);
    const stage = screen.getByRole('region', { name: 'Lissabon im Mai' });
    const swipe = (dx: number, dy: number) => {
      fireEvent.touchStart(stage, { touches: [{ clientX: 200, clientY: 300 }] });
      fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }] });
    };
    expect(await screen.findByRole('img', { name: 'Castelo, Foto 1 von 2' })).toBeInTheDocument();
    swipe(-120, 10);
    expect(screen.getByRole('img', { name: 'Castelo, Foto 2 von 2' })).toBeInTheDocument();
    swipe(10, -120);
    expect(screen.getByRole('heading', { name: 'Alfama' })).toBeInTheDocument();
    swipe(120, 0);
    expect(screen.getByRole('img', { name: 'Castelo, Foto 2 von 2' })).toBeInTheDocument();
  });

  it('plays as a slideshow until the end', async () => {
    vi.useFakeTimers();
    const { trip } = buildTrip();
    renderPresentation(trip, undefined, `?s=photo:x1`);
    fireEvent.click(screen.getByRole('button', { name: 'Diashow starten' }));
    expect(screen.getByRole('button', { name: 'Diashow anhalten' })).toHaveAttribute('aria-pressed', 'true');
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByRole('img', { name: 'Castelo, Foto 2 von 2' })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByRole('heading', { name: 'Alfama' })).toBeInTheDocument();
    for (let i = 0; i < 4; i++) act(() => vi.advanceTimersByTime(9000));
    expect(live()).toHaveTextContent('Ende der Präsentation');
    expect(screen.getByRole('button', { name: 'Diashow starten' })).toBeInTheDocument();
  });

  it('ends with Escape and goes back to the planner', async () => {
    const user = userEvent.setup();
    const { trip } = buildTrip();
    renderPresentation(trip);
    await user.keyboard('{Escape}');
    expect(screen.getByText('Planer')).toBeInTheDocument();
    expect(screen.getByTestId('history')).toHaveTextContent('REPLACE');
  });

  it('opened from the planner, leaving goes back in history instead of adding a page', async () => {
    const user = userEvent.setup();
    const { trip } = buildTrip();
    renderPresentation(trip, undefined, '', true);
    await user.keyboard('{ArrowRight}{ArrowRight}');
    await user.click(screen.getByRole('button', { name: 'Präsentation beenden' }));
    expect(screen.getByText('Planer')).toBeInTheDocument();
    expect(screen.getByTestId('history')).toHaveTextContent('POP');
  });

  it('credits Google for its photos and details and links the place on Google Maps', async () => {
    const { trip, castelo } = buildTrip();
    renderPresentation(trip, undefined, `?s=station:${castelo.id}`);
    const photos = await screen.findAllByRole('img', { name: 'Castelo (Foto von Google)' });
    // The collage beside the text, and the main photo above it on small screens: the same size, so one request.
    expect(photos).toHaveLength(2);
    for (const photo of photos)
      expect(photo).toHaveAttribute('src', '/api/places/photo?name=places%2Fcastelo%2Fphotos%2Fone&w=1600');
    expect(screen.getAllByText(/Foto: Ana/)).toHaveLength(2);
    expect(screen.getByRole('link', { name: /In Google Maps öffnen/ })).toHaveAttribute('href', 'https://maps.example/castelo');
  });

  it('falls back to the own photo when Google cannot be reached, instead of loading forever', async () => {
    const { trip, castelo } = buildTrip();
    renderPresentation(trip, undefined, `?s=station:${castelo.id}`, false, true);
    const own = await screen.findAllByRole('img', { name: 'Castelo' });
    expect(own[0]).toHaveAttribute('src', '/api/photos/assets/a1/thumbnail?size=preview');
    expect(screen.queryByText('Details von Google werden geladen …')).not.toBeInTheDocument();
  });
});
