import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig, Item, TripDetail, UpdateItemInput } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { keys } from '../../lib/queries';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { PlaceCard } from './ItemCards';
import { TripUiProvider } from './TripUi';
import type { TripActions } from './useTripActions';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

/** A day with one place, as a trip. */
function dayWith(overrides: Partial<Item>) {
  const day = section({ type: 'day', date: '2026-05-01' });
  const start = item(day.id, overrides);
  day.items = [start];
  return { start, trip: makeTrip({ sections: [day] }) };
}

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
    const [current, setCurrent] = useState<Item>(start);
    updateItem.mockImplementation(async (_id: string, patch: UpdateItemInput) => {
      setCurrent((i) => ({ ...i, ...patch }) as Item);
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
