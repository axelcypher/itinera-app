import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SavedPlace, TripDetail } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { keys } from '../../lib/queries';
import { SavedPlacesPage } from '../../pages/SavedPlacesPage';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import type { TripActions } from '../trip/useTripActions';
import { SavedPlacesSection } from './SavedPlacesSection';
import { countryOf, groupByCountry, savedForTrip } from './savedPlaces';

const json = (body: unknown, status = 200) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

let counter = 0;
const saved = (name: string, lat: number, lng: number, address: string, notes = ''): SavedPlace => ({
  id: `5a7ed000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
  place: { ...place(name, lat, lng), address },
  notes,
  createdAt: '2026-01-01T00:00:00.000Z',
});

// Lisbon area, Porto (~275 km away), Kyoto.
const pena = saved('Palácio da Pena', 38.7876, -9.3906, 'Estrada da Pena, 2710-609 Sintra, Portugal', 'Früh hin, sonst voll');
const lxFactory = saved('LX Factory', 38.7036, -9.1787, 'R. Rodrigues de Faria 103, 1300-501 Lisboa, Portugal');
const livraria = saved('Livraria Lello', 41.1469, -8.6149, 'R. das Carmelitas 144, 4050-161 Porto, Portugal');
const fushimi = saved('Fushimi Inari', 34.9671, 135.7727, '68 Fukakusa Yabunouchicho, Fushimi Ward, Kyoto, 612-0882, Japan');
const noAddress = saved('Irgendwo', 0, 0, '');

describe('Merkliste helpers', () => {
  it('reads the country from the end of a Google address', () => {
    expect(countryOf(pena.place.address)).toBe('Portugal');
    expect(countryOf(fushimi.place.address)).toBe('Japan');
    expect(countryOf('Some Street 1, 12345')).toBeNull();
    expect(countryOf(null)).toBeNull();
  });

  it('groups by country, alphabetically, places without one last', () => {
    const groups = groupByCountry([fushimi, noAddress, pena, livraria]);
    expect(groups.map((g) => g.country)).toEqual(['Japan', 'Portugal', null]);
    expect(groups[1]!.places.map((p) => p.place.name)).toEqual(['Palácio da Pena', 'Livraria Lello']);
  });

  it('finds the saved places near a trip, nearest first, also near its planned places', () => {
    const lisbon = makeTrip({ destination: { name: 'Lissabon', placeId: null, lat: 38.72, lng: -9.14 }, sections: [] });
    expect(savedForTrip(lisbon, [fushimi, livraria, pena, lxFactory]).map((n) => n.entry.place.name)).toEqual([
      'LX Factory',
      'Palácio da Pena',
    ]);
    // A day trip to Porto brings Porto's places near as well.
    const day = section({ type: 'day', date: '2026-05-01' });
    day.items = [item(day.id, { place: place('Ribeira', 41.1407, -8.6132) })];
    expect(savedForTrip({ ...lisbon, sections: [day] }, [livraria, fushimi]).map((n) => n.entry.place.name)).toEqual([
      'Livraria Lello',
    ]);
  });

  it('counts a whole country as near when the trip goes to that country', () => {
    // "Japan" as a destination is the country's centre, hundreds of kilometres from Kyoto.
    const japan = makeTrip({ destination: { name: 'Japan', placeId: null, lat: 36.2, lng: 138.25 }, sections: [] });
    expect(savedForTrip(japan, [pena, fushimi]).map((n) => n.entry.place.name)).toEqual(['Fushimi Inari']);
    // With "all", the far ones follow the near ones, marked as such.
    expect(savedForTrip(japan, [pena, fushimi], { all: true }).map((n) => [n.entry.place.name, n.near])).toEqual([
      ['Fushimi Inari', true],
      ['Palácio da Pena', false],
    ]);
  });
});

function setup(initial: SavedPlace[], respond: (url: string, init?: RequestInit) => Response | undefined = () => undefined) {
  let list = [...initial];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const handled = respond(url, init);
    if (handled) return handled;
    if (url === '/api/saved-places' && (init?.method ?? 'GET') === 'GET') return json(list);
    if (url.startsWith('/api/places/autocomplete')) {
      return json([{ placeId: 'mock_belem_tower', primaryText: 'Torre de Belém', secondaryText: 'Lissabon', types: [] }]);
    }
    if (url === '/api/saved-places' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { placeId: string; notes?: string };
      const existing = list.find((s) => s.place.placeId === body.placeId);
      if (existing) return json(existing);
      const known = [pena, lxFactory, fushimi].find((s) => s.place.placeId === body.placeId);
      const created = {
        ...(known ?? saved('Torre de Belém', 38.6916, -9.216, 'Av. Brasília, 1400-038 Lisboa, Portugal')),
        id: `5a7ed000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
        notes: body.notes ?? '',
      };
      created.place = { ...created.place, placeId: body.placeId };
      list = [created, ...list];
      return json(created, 201);
    }
    const id = /\/api\/saved-places\/([^/]+)$/.exec(url)?.[1];
    if (id && init?.method === 'DELETE') {
      list = list.filter((s) => s.id !== id);
      return json(undefined, 204);
    }
    if (id && init?.method === 'PATCH') {
      const notes = (JSON.parse(String(init.body)) as { notes: string }).notes;
      list = list.map((s) => (s.id === id ? { ...s, notes } : s));
      return json(list.find((s) => s.id === id));
    }
    return json({ error: 'not_found', message: 'nicht gefunden' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (ui: React.ReactNode) => (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
  return { fetchMock, client, wrap };
}

describe('Merkliste page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists the saved places by country and adds new ones from the search', async () => {
    const user = userEvent.setup();
    const { fetchMock, wrap } = setup([fushimi, pena]);
    render(wrap(<SavedPlacesPage />));
    expect(await screen.findByRole('region', { name: 'Japan' })).toHaveTextContent('Fushimi Inari');
    expect(screen.getByRole('region', { name: 'Portugal' })).toHaveTextContent('Palácio da Pena');
    expect(screen.getByText('2 Orte gemerkt')).toBeInTheDocument();

    await user.type(screen.getByRole('combobox', { name: 'Ort zur Merkliste hinzufügen' }), 'Bel');
    await user.click(await screen.findByText('Torre de Belém'));
    expect(await screen.findByText('„Torre de Belém“ gemerkt')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Portugal' })).getByText('Torre de Belém')).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toMatchObject({ placeId: 'mock_belem_tower' });
  });

  it('edits notes, removes a place and brings it back', async () => {
    const user = userEvent.setup();
    const { fetchMock, wrap } = setup([pena]);
    render(wrap(<SavedPlacesPage />));
    const field = await screen.findByRole('textbox', { name: 'Notiz zu Palácio da Pena' });
    await user.clear(field);
    await user.type(field, 'Mit Tickets online');
    await user.tab();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(`/api/saved-places/${pena.id}`, expect.objectContaining({ method: 'PATCH' })),
    );

    await user.click(screen.getByRole('button', { name: 'Palácio da Pena von der Merkliste nehmen' }));
    expect(screen.queryByText('Palácio da Pena')).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    const posts = fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST');
    // The notes come back with it.
    expect(JSON.parse(String((posts[0]![1] as RequestInit).body))).toMatchObject({ notes: 'Mit Tickets online' });
  });

  it('filters a long list by name, place or note', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 6 }, (_, i) => saved(`Ort ${i}`, 0, 0, 'Lisboa, Portugal'));
    const { wrap } = setup([...many, pena]);
    render(wrap(<SavedPlacesPage />));
    await user.type(await screen.findByRole('searchbox', { name: 'Merkliste durchsuchen' }), 'früh');
    expect(screen.getByText('1 von 7 Orten')).toBeInTheDocument();
    expect(screen.getByText('Palácio da Pena')).toBeInTheDocument();
    expect(screen.queryByText('Ort 0')).not.toBeInTheDocument();

    await user.clear(screen.getByRole('searchbox', { name: 'Merkliste durchsuchen' }));
    await user.type(screen.getByRole('searchbox', { name: 'Merkliste durchsuchen' }), 'gibtsnicht');
    expect(screen.getByText('Nichts gefunden für „gibtsnicht“.')).toBeInTheDocument();
  });

  it('drops the filter when the list gets too short for the field', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 5 }, (_, i) => saved(`Ort ${i}`, 0, 0, 'Lisboa, Portugal'));
    const { wrap } = setup([...many, pena]);
    render(wrap(<SavedPlacesPage />));
    await user.type(await screen.findByRole('searchbox', { name: 'Merkliste durchsuchen' }), 'früh');
    await user.click(screen.getByRole('button', { name: 'Palácio da Pena von der Merkliste nehmen' }));
    // Five left: no field any more, and no hidden filter either.
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.getByText('5 Orte gemerkt')).toBeInTheDocument();
    expect(screen.getByText('Ort 0')).toBeInTheDocument();
  });

  it('explains an empty list', async () => {
    const { wrap } = setup([]);
    render(wrap(<SavedPlacesPage />));
    expect(await screen.findByText('Noch nichts gemerkt.')).toBeInTheDocument();
  });
});

describe('Merkliste in a trip', () => {
  afterEach(() => vi.unstubAllGlobals());

  const lisbonTrip = (): TripDetail => {
    const ideas = section({ type: 'list', title: 'Orte zum Besuchen' });
    const day = section({ type: 'day', date: '2026-05-01' });
    day.items = [item(day.id, { place: { ...place('LX Factory', 38.7036, -9.1787), placeId: lxFactory.place.placeId } })];
    return makeTrip({ destination: { name: 'Lissabon', placeId: null, lat: 38.72, lng: -9.14 }, sections: [ideas, day] });
  };

  it('offers the saved places near the trip and adds them with their notes', async () => {
    const user = userEvent.setup();
    const trip = lisbonTrip();
    const { wrap } = setup([fushimi, pena, lxFactory]);
    const addItem = vi.fn(async () => ({ trip }));
    render(wrap(<SavedPlacesSection trip={trip} actions={{ addItem } as unknown as TripActions} />));
    const list = await screen.findByRole('list', { name: 'Gemerkte Orte' });
    // Kyoto is far away; LX Factory is already part of the trip.
    expect(within(list).queryByText('Fushimi Inari')).not.toBeInTheDocument();
    expect(within(list).getByRole('img', { name: 'Schon in der Reise' })).toBeInTheDocument();
    expect(within(list).getByText('Früh hin, sonst voll')).toBeInTheDocument();

    await user.click(within(list).getByRole('button', { name: 'Palácio da Pena hinzufügen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Orte zum Besuchen' }));
    expect(addItem).toHaveBeenCalledWith(trip.sections[0]!.id, {
      type: 'place',
      placeId: pena.place.placeId,
      notes: 'Früh hin, sonst voll',
    });
    expect(await screen.findByText('Palácio da Pena → „Orte zum Besuchen“')).toBeInTheDocument();
    // Added here: "+" does not come back while the cached trip lags behind.
    expect(within(list).getAllByRole('img', { name: 'Schon in der Reise' })).toHaveLength(2);

    // The far ones on request.
    await user.click(screen.getByRole('button', { name: 'Alle 3 gemerkten Orte zeigen' }));
    expect(within(list).getByText('Fushimi Inari')).toBeInTheDocument();
    expect(within(list).getByText(/weiter weg/)).toBeInTheDocument();
  });

  it('points to the Merkliste when nothing saved is near', async () => {
    const { wrap } = setup([fushimi]);
    render(wrap(<SavedPlacesSection trip={lisbonTrip()} actions={{} as TripActions} />));
    expect(
      await screen.findByText(/Dein gemerkter Ort liegt nicht in der Nähe dieser Reise \(Umkreis 50 km\)/),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Merkliste' })).toHaveAttribute('href', '/merkliste');
  });

  it('a place card puts its place on the Merkliste and takes it off again', async () => {
    const user = userEvent.setup();
    const { client, fetchMock, wrap } = setup([]);
    const { PlaceCard } = await import('../trip/ItemCards');
    const { TripUiProvider } = await import('../trip/TripUi');
    const trip = lisbonTrip();
    const day = trip.sections[1]!;
    const placeItem = { ...day.items[0]!, notes: 'Sonntags Markt' };
    client.setQueryData(keys.config, {
      placesProvider: 'mock',
      mapsApiKey: null,
      mapId: null,
      registrationOpen: false,
      setupTokenRequired: false,
      photos: null,
    });
    render(
      wrap(
        <TripUiProvider>
          <PlaceCard trip={trip} item={placeItem} actions={{} as TripActions} handle={{}} color="#f00" number={1} />
        </TripUiProvider>,
      ),
    );
    await waitFor(() => expect(client.getQueryData(keys.savedPlaces)).toEqual([]));
    await user.click(screen.getByRole('button', { name: 'Optionen für LX Factory' }));
    await user.click(screen.getByRole('menuitem', { name: 'Auf die Merkliste' }));
    expect(await screen.findByText('„LX Factory“ ist auf der Merkliste – für spätere Reisen')).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')!;
    // The card's notes come along.
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ placeId: 'mock_lx_factory', notes: 'Sonntags Markt' });
    await user.click(screen.getByRole('button', { name: 'Optionen für LX Factory' }));
    await user.click(screen.getByRole('menuitem', { name: 'Von der Merkliste nehmen' }));
    expect(await screen.findByText('„LX Factory“ von der Merkliste genommen')).toBeInTheDocument();
  });

  it('Explore puts a find on the Merkliste without adding it to the trip', async () => {
    const user = userEvent.setup();
    const trip = lisbonTrip();
    const { fetchMock, wrap } = setup([], (url) =>
      url.includes('/recommendations')
        ? json([{ ...place('Palácio da Pena', 38.7876, -9.3906), placeId: pena.place.placeId }])
        : undefined,
    );
    const { ExploreSection } = await import('../trip/ExploreSection');
    render(wrap(<ExploreSection trip={trip} actions={{} as TripActions} />));
    const bookmark = await screen.findByRole('button', { name: 'Palácio da Pena auf die Merkliste' });
    expect(bookmark).toHaveAttribute('aria-pressed', 'false');
    await user.click(bookmark);
    expect(await screen.findByText('„Palácio da Pena“ ist auf der Merkliste')).toBeInTheDocument();
    await waitFor(() => expect(bookmark).toHaveAttribute('aria-pressed', 'true'));
    const posts = fetchMock.mock.calls.filter(
      ([url, init]) => url === '/api/saved-places' && (init as RequestInit)?.method === 'POST',
    );
    expect(posts).toHaveLength(1);
  });
});
