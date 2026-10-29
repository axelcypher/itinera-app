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

describe('PlaceCard', () => {
  afterEach(() => vi.unstubAllGlobals());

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
