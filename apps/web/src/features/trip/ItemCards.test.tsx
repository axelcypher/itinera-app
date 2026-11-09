import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig, Item, TripDetail, UpdateItemInput } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { keys } from '../../lib/queries';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { PlaceCard } from './ItemCards';
import { TripUiProvider, useTripUi } from './TripUi';
import { patchedItem, type TripActions } from './useTripActions';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

/** A day with one place, as a trip. */
function dayWith(overrides: Partial<Item>) {
  const day = section({ type: 'day', date: '2026-05-01' });
  const start = item(day.id, overrides);
  day.items = [start];
  return { start, trip: makeTrip({ sections: [day] }) };
}

let ui!: ReturnType<typeof useTripUi>;

/** The card on its own; the stand-in for the trip actions updates the item at once, as they do (optimistically). */
function renderCard(
  start: Item,
  trip: TripDetail,
  { date, photos = null }: { date?: string; photos?: AppConfig['photos'] } = {},
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => json([])),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.config, {
    placesProvider: 'mock',
    mapsApiKey: null,
    mapId: null,
    registrationOpen: false,
    setupTokenRequired: false,
    photos,
  });
  const updateItem = vi.fn();
  function Harness() {
    ui = useTripUi();
    const [current, setCurrent] = useState<Item>(start);
    updateItem.mockImplementation(async (_id: string, patch: UpdateItemInput) => {
      setCurrent((i) => patchedItem(i, patch));
      return { trip };
    });
    const actions = { updateItem } as unknown as TripActions;
    return <PlaceCard trip={trip} item={current} actions={actions} handle={{}} color="#f00" number={1} date={date} />;
  }
  const view = render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter>
          <TripUiProvider>
            <Harness />
          </TripUiProvider>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  const kind = () => view.container.querySelector('div[data-place-kind]')!.getAttribute('data-place-kind');
  return { updateItem, kind };
}

describe('PlaceCard', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('switches the kind of its place from the menu', async () => {
    const { start, trip } = dayWith({ place: place('Kiyomizu-dera', 34.99, 135.78) });
    const { updateItem, kind } = renderCard(start, trip);
    const user = userEvent.setup();
    expect(kind()).toBe('normal');

    await user.click(screen.getByRole('button', { name: 'Optionen für Kiyomizu-dera' }));
    expect(screen.queryByRole('menuitem', { name: 'Als normale Station' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Als Highlight markieren' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { placeKind: 'highlight' });
    expect(kind()).toBe('highlight');
    expect(screen.getByText('Highlight')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Optionen für Kiyomizu-dera' }));
    await user.click(screen.getByRole('menuitem', { name: 'Als Transit-Station (nur Umstieg)' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { placeKind: 'transit' });
    expect(kind()).toBe('transit');
    expect(screen.getByText('Umstieg')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Optionen für Kiyomizu-dera' }));
    await user.click(screen.getByRole('menuitem', { name: 'Als normale Station' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { placeKind: 'normal' });
    expect(kind()).toBe('normal');
  });

  it('lets a transit station step back: no stars or rating, notes and own photos folded until it opens', async () => {
    const { start, trip } = dayWith({
      // Without a Google id: opening the card loads no details.
      place: { ...place('Shin-Osaka', 34.73, 135.5), placeId: null, category: 'Bahnhof', rating: 4.1 },
      notes: 'Gleis 22\nShinkansen nach Tokio',
      placeKind: 'transit',
    });
    trip.photos = [{ id: 'photo-1', itemId: start.id, assetId: 'asset-1', takenAt: null, hidden: false }];
    // A day in the past, so an ordinary place could be rated.
    renderCard(start, trip, { date: '2026-01-01', photos: { webUrl: 'https://immich.example.net' } });
    expect(screen.queryByRole('radiogroup', { name: /Deine Bewertung/ })).not.toBeInTheDocument();
    expect(screen.queryByText('4,1')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Notizen zu Shin-Osaka' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Fotos von Shin-Osaka' })).not.toBeInTheDocument();
    expect(screen.getByText('Gleis 22')).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: /^Shin-Osaka.*Umstieg/, expanded: false }));
    expect(screen.getByRole('textbox', { name: 'Notizen zu Shin-Osaka' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Fotos von Shin-Osaka' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: /Deine Bewertung/ })).not.toBeInTheDocument();
  });

  it('opens its details with a click on the name, and shows its photo large', async () => {
    const { start, trip } = dayWith({ place: { ...place('Castelo'), photoName: 'places/mock_castelo/photos/1' } });
    renderCard(start, trip);
    const user = userEvent.setup();
    act(() => ui.setDetailsFolded(true));
    await user.click(screen.getByTitle('Details zeigen'));
    expect(ui.selectedItemId).toBe(start.id);
    expect(ui.detailsFolded).toBe(false);
    // No details unfold in the card any more: they are in the panel.
    expect(screen.queryByText('Details werden geladen …')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Fotos von Castelo vergrößern' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Castelo' })).getByRole('img', { name: 'Castelo, Foto 1 von 1' }),
    ).toBeInTheDocument();
  });

  it('marks a restaurant and rates its food by criterion, the mean standing in for the own stars', async () => {
    const { start, trip } = dayWith({ place: place('Taberna') });
    const { updateItem } = renderCard(start, trip, { date: '2026-01-01' });
    const user = userEvent.setup();
    expect(screen.queryByRole('group', { name: 'Essen in Taberna' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Optionen für Taberna' }));
    await user.click(screen.getByRole('menuitem', { name: 'Als Restaurant markieren' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { restaurant: true });
    expect(screen.getByText('Restaurant')).toBeInTheDocument();

    const food = screen.getByRole('group', { name: 'Essen in Taberna' });
    await user.click(
      within(within(food).getByRole('radiogroup', { name: 'Geschmack in Taberna' })).getByRole('radio', { name: '5 Sterne' }),
    );
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { foodRating: { taste: 5 } });
    await user.click(
      within(within(food).getByRole('radiogroup', { name: 'Service in Taberna' })).getByRole('radio', { name: '2 Sterne' }),
    );
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { foodRating: { service: 2 } });
    // Without own stars the overall rating is the food's mean: shown, but not chosen.
    const overall = screen.getByRole('radiogroup', { name: 'Deine Bewertung für Taberna, ohne sie Ø 3,5 aus dem Essen' });
    expect(screen.getByText('Ø 3,5 aus dem Essen')).toBeInTheDocument();
    expect(within(overall).queryByRole('radio', { checked: true })).not.toBeInTheDocument();
    await user.click(within(overall).getByRole('radio', { name: '2 Sterne' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { rating: 2 });
    expect(screen.getByRole('radiogroup', { name: 'Deine Bewertung für Taberna' })).toBeInTheDocument();
  });

  it('offers to rate the food of a place Google calls a restaurant, once its day has come', async () => {
    const { start, trip } = dayWith({ place: { ...place('Cervejaria Ramiro'), category: 'Meeresfrüchte-Restaurant' } });
    const { updateItem } = renderCard(start, trip, { date: '2026-01-01' });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Essen bewerten' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { restaurant: true });
    expect(screen.getByRole('group', { name: 'Essen in Cervejaria Ramiro' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Essen bewerten' })).not.toBeInTheDocument();
  });

  it('shows the food matrix of a restaurant rated overall only, even before its day', () => {
    const { start, trip } = dayWith({ place: place('Taberna'), restaurant: true, rating: 4 });
    renderCard(start, trip, { date: '2026-05-01' });
    expect(screen.getByRole('radiogroup', { name: 'Deine Bewertung für Taberna' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Essen in Taberna' })).toBeInTheDocument();
  });

  it('keeps a transit station no restaurant, its stored mark unseen', async () => {
    const { start, trip } = dayWith({
      place: { ...place('Rossio'), category: 'Bahnhofsrestaurant' },
      placeKind: 'transit',
      restaurant: true,
      foodRating: { taste: 4, service: null, ambience: null, value: null },
    });
    renderCard(start, trip, { date: '2026-01-01' });
    expect(screen.queryByText('Restaurant')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Essen in Rossio' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Essen bewerten' })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Optionen für Rossio' }));
    expect(screen.queryByRole('menuitem', { name: /Restaurant/ })).not.toBeInTheDocument();
  });

  it('gives a transit station one time, leaving the end it kept as an ordinary place alone', async () => {
    const { start, trip } = dayWith({
      place: place('Shin-Osaka', 34.73, 135.5),
      startTime: '10:00',
      endTime: '10:40',
      placeKind: 'transit',
    });
    const { updateItem } = renderCard(start, trip);
    const user = userEvent.setup();
    expect(screen.queryByText(/10:40/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '10:00' }));
    const time = screen.getByLabelText('Um (Umstieg, ohne Aufenthalt)');
    expect(screen.queryByLabelText('Bis')).not.toBeInTheDocument();
    await user.clear(time);
    await user.type(time, '10:05');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { startTime: '10:05' });

    await user.click(screen.getByRole('button', { name: '10:05' }));
    await user.click(screen.getByRole('button', { name: 'Entfernen' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { startTime: null });
  });

  it('hides its place from the map and shows it again, marked in the plan meanwhile', async () => {
    const { start, trip } = dayWith({ place: place('Doha Hamad Airport', 25.2731, 51.6081) });
    const { updateItem } = renderCard(start, trip);
    const user = userEvent.setup();
    expect(screen.queryByText('nicht auf der Karte')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Optionen für Doha Hamad Airport' }));
    await user.click(screen.getByRole('menuitem', { name: 'Auf der Karte ausblenden' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { hiddenOnMap: true });
    expect(await screen.findByText('nicht auf der Karte')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Optionen für Doha Hamad Airport' }));
    expect(screen.queryByRole('menuitem', { name: 'Auf der Karte ausblenden' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Auf der Karte zeigen' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { hiddenOnMap: false });
    await waitFor(() => expect(screen.queryByText('nicht auf der Karte')).not.toBeInTheDocument());
  });
});
