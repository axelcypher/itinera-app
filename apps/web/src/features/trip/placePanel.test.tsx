import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaceDetails, TripDetail } from '@itinera/shared';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { PlacePanel } from './PlacePanel';
import { TripUiProvider, useTripUi } from './TripUi';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

const castelo = { ...place('Castelo', 38.71, -9.13), photoName: 'places/mock_castelo/photos/1' };
const DETAILS: PlaceDetails = {
  ...castelo,
  website: 'https://castelodesaojorge.pt/',
  phone: '+351 218 800 620',
  openingHours: [
    'Montag: 09:00–21:00',
    'Dienstag: 09:00–21:00',
    'Mittwoch: 09:00–21:00',
    'Donnerstag: 09:00–21:00',
    'Freitag: 09:00–18:00',
  ],
  summary: 'Maurische Burg über der Altstadt.',
  photos: [
    { name: 'places/mock_castelo/photos/1', attributions: [{ name: 'Ana', uri: 'https://maps.google.com/ana' }] },
    { name: 'places/mock_castelo/photos/2', attributions: [{ name: 'Rui', uri: null }] },
  ],
  priceLevel: null,
  types: [],
};

function buildTrip(): TripDetail {
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  day.items = [
    item(day.id, { place: castelo, startTime: '10:00', endTime: '12:00', placeKind: 'highlight' }),
    item(day.id, { place: place('Taberna'), restaurant: true }),
  ];
  return makeTrip({ sections: [day] });
}

let ui!: ReturnType<typeof useTripUi>;
function UiProbe() {
  ui = useTripUi();
  return null;
}

function renderPanel(trip = buildTrip()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TripUiProvider>
        <UiProbe />
        <PlacePanel trip={trip} />
      </TripUiProvider>
    </QueryClientProvider>,
  );
  return trip;
}

describe('PlacePanel', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => json(url.includes('mock_castelo') ? DETAILS : { ...DETAILS, photos: [], summary: null })),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('slides in for the selected place with its day, time and Google details', async () => {
    const trip = renderPanel();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    act(() => ui.selectItem(trip.sections[0]!.items[0]!.id));

    const panel = screen.getByRole('complementary', { name: 'Details zu Castelo' });
    expect(within(panel).getByRole('heading', { name: 'Castelo' })).toBeInTheDocument();
    expect(panel).toHaveTextContent('Highlight');
    expect(panel).toHaveTextContent('Tag 1 · Freitag, 1. Mai · 10:00–12:00');
    expect(await within(panel).findByText('Maurische Burg über der Altstadt.')).toBeInTheDocument();
    // The planned day's opening hours.
    expect(within(panel).getByRole('button', { name: /Freitag: 09:00–18:00/ })).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'castelodesaojorge.pt' })).toBeInTheDocument();

    await userEvent.setup().click(within(panel).getByRole('button', { name: 'Im Reiseplan zeigen' }));
    expect(ui.view).toBe('plan');
  });

  it('folds away to a tab at the edge and out again, and goes with the selection', async () => {
    const trip = renderPanel();
    const user = userEvent.setup();
    act(() => ui.selectItem(trip.sections[0]!.items[0]!.id));
    const panel = screen.getByRole('complementary', { name: 'Details zu Castelo' });

    await user.click(within(panel).getByRole('button', { name: 'Details einklappen' }));
    expect(ui.detailsFolded).toBe(true);
    const tab = within(panel).getByRole('button', { name: 'Details zu Castelo ausklappen' });
    expect(tab).toHaveAttribute('aria-expanded', 'false');
    // Out of reach while folded.
    expect(panel.querySelector('#place-panel-body')).toHaveAttribute('inert');

    // Folded stays folded for the next place, until the details are asked for again.
    act(() => ui.selectItem(trip.sections[0]!.items[1]!.id));
    expect(screen.getByRole('button', { name: 'Details zu Taberna ausklappen' })).toBeInTheDocument();
    act(() => ui.showDetails(trip.sections[0]!.items[0]!.id));
    expect(screen.getByRole('button', { name: 'Details einklappen' })).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByRole('button', { name: 'Auswahl aufheben' }));
    expect(ui.selectedItemId).toBeNull();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('folds away with Escape from anywhere, but not while a field or dialog takes it, and keeps off the statistics', async () => {
    const trip = renderPanel();
    const user = userEvent.setup();
    act(() => ui.selectItem(trip.sections[0]!.items[0]!.id));
    // Focus is not in the panel (a name was clicked in the plan).
    await user.keyboard('{Escape}');
    expect(ui.detailsFolded).toBe(true);

    act(() => ui.showDetails(trip.sections[0]!.items[0]!.id));
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    await user.keyboard('{Escape}');
    expect(ui.detailsFolded).toBe(false);
    field.remove();

    act(() => ui.setView('stats'));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    act(() => ui.setView('plan'));
    expect(screen.getByRole('complementary', { name: 'Details zu Castelo' })).toBeInTheDocument();
  });

  it('shows Google’s photos large, one after the other, with their authors', async () => {
    const trip = renderPanel();
    const user = userEvent.setup();
    act(() => ui.selectItem(trip.sections[0]!.items[0]!.id));
    await user.click(await screen.findByRole('button', { name: 'Foto 2 von 2 vergrößern' }));

    const viewer = screen.getByRole('dialog', { name: 'Castelo · 2/2' });
    expect(within(viewer).getByRole('img', { name: 'Castelo, Foto 2 von 2' })).toHaveAttribute(
      'src',
      expect.stringContaining('w=1600'),
    );
    expect(viewer).toHaveTextContent('Foto: Rui');
    await user.click(within(viewer).getByRole('button', { name: 'Nächstes Foto' }));
    expect(screen.getByRole('dialog', { name: 'Castelo · 1/2' })).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByRole('link', { name: 'Ana' })).toHaveAttribute(
      'href',
      'https://maps.google.com/ana',
    );
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('dialog', { name: 'Castelo · 2/2' })).toBeInTheDocument();
  });
});
