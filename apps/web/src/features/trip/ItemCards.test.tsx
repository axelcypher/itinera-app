import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item, UpdateItemInput } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { keys } from '../../lib/queries';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { PlaceCard } from './ItemCards';
import { TripUiProvider } from './TripUi';
import type { TripActions } from './useTripActions';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function renderCard(start: Item, trip: ReturnType<typeof makeTrip>, date?: string) {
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
    photos: null,
  });
  const updateItem = vi.fn();
  // The trip actions update the item at once (optimistically); the stand-in does the same.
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
  return { updateItem, container: view.container };
}

describe('PlaceCard', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('marks a place as a highlight or a transit station, which steps back: one time, no stars, notes folded', async () => {
    const day = section({ type: 'day', date: '2026-05-01' });
    const start = item(day.id, {
      place: { ...place('Shin-Osaka', 34.73, 135.5), category: 'Bahnhof', rating: 4.1 },
      startTime: '10:00',
      endTime: '10:40',
      notes: 'Gleis 22\nShinkansen nach Tokio',
    });
    day.items = [start];
    // A day in the past: the stars can be given.
    const { updateItem, container } = renderCard(start, makeTrip({ sections: [day] }), '2026-01-01');
    const user = userEvent.setup();
    const kind = () => container.querySelector('[data-place-kind]:not(span)')!.getAttribute('data-place-kind');
    expect(kind()).toBe('normal');
    expect(screen.getByRole('radiogroup', { name: 'Deine Bewertung für Shin-Osaka' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /10:00–10:40/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Optionen für Shin-Osaka' }));
    expect(screen.queryByRole('menuitem', { name: 'Als normale Station' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Als Highlight markieren' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { placeKind: 'highlight' });
    expect(kind()).toBe('highlight');
    expect(screen.getByText('Highlight')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Optionen für Shin-Osaka' }));
    await user.click(screen.getByRole('menuitem', { name: 'Als Transit-Station (nur Umstieg)' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { placeKind: 'transit' });
    expect(kind()).toBe('transit');
    expect(screen.getByText('Umstieg')).toBeInTheDocument();
    // No stay, no stars, no Google rating; the notes show their first line until the card opens.
    expect(screen.queryByRole('radiogroup', { name: /Deine Bewertung/ })).not.toBeInTheDocument();
    expect(screen.queryByText('4,1')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Notizen zu Shin-Osaka' })).not.toBeInTheDocument();
    expect(screen.getByText('Gleis 22')).toBeInTheDocument();

    // One time only; saving it leaves the kept end alone.
    await user.click(screen.getByRole('button', { name: '10:00' }));
    const time = screen.getByLabelText('Um (Umstieg, ohne Aufenthalt)');
    expect(screen.queryByLabelText('Bis')).not.toBeInTheDocument();
    await user.clear(time);
    await user.type(time, '10:05');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(updateItem).toHaveBeenLastCalledWith(start.id, { startTime: '10:05' });
  });

  it('hides its place from the map and shows it again, marked in the plan meanwhile', async () => {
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
      photos: null,
    });
    const day = section({ type: 'day', date: '2026-05-01' });
    day.items = [item(day.id, { place: place('Doha Hamad Airport', 25.2731, 51.6081) })];
    const trip = makeTrip({ sections: [day] });
    const updateItem = vi.fn();

    // The trip actions update the item at once (optimistically); the stand-in does the same.
    function Harness() {
      const [current, setCurrent] = useState<Item>(day.items[0]!);
      updateItem.mockImplementation(async (_id: string, patch: UpdateItemInput) => {
        setCurrent((i) => ({ ...i, ...patch }) as Item);
        return { trip };
      });
      const actions = { updateItem } as unknown as TripActions;
      return <PlaceCard trip={trip} item={current} actions={actions} handle={{}} color="#f00" number={1} />;
    }
    render(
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
    const user = userEvent.setup();
    const id = day.items[0]!.id;
    expect(screen.queryByText('nicht auf der Karte')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Optionen für Doha Hamad Airport' }));
    await user.click(screen.getByRole('menuitem', { name: 'Auf der Karte ausblenden' }));
    expect(updateItem).toHaveBeenLastCalledWith(id, { hiddenOnMap: true });
    expect(await screen.findByText('nicht auf der Karte')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Optionen für Doha Hamad Airport' }));
    expect(screen.queryByRole('menuitem', { name: 'Auf der Karte ausblenden' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Auf der Karte zeigen' }));
    expect(updateItem).toHaveBeenLastCalledWith(id, { hiddenOnMap: false });
    await waitFor(() => expect(screen.queryByText('nicht auf der Karte')).not.toBeInTheDocument());
  });
});
