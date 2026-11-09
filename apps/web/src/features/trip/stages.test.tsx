import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TripDetail } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { keys } from '../../lib/queries';
import { TripPage } from '../../pages/TripPage';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { anchorId, FOLDED_STAGE_ATTRIBUTE, TripUiProvider, useTripUi } from './TripUi';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** 1 to 3 May: an arrival day, then the stage "Sintra" over the other two. */
function buildTrip(): TripDetail {
  const list = section({ type: 'list', title: 'Orte zum Besuchen' });
  const day1 = section({ type: 'day', date: '2026-05-01', title: '' });
  const day2 = section({ type: 'day', date: '2026-05-02', title: '', stageTitle: 'Sintra' });
  const day3 = section({ type: 'day', date: '2026-05-03', title: '' });
  day1.items = [item(day1.id, { place: place('Castelo') })];
  day2.items = [
    item(day2.id, { place: place('Pena', 38.787, -9.39) }),
    item(day2.id, { place: place('Regaleira', 38.79, -9.39) }),
  ];
  day3.items = [item(day3.id, { place: place('Cabo da Roca', 38.78, -9.5) })];
  return makeTrip({ startDate: '2026-05-01', endDate: '2026-05-03', sections: [list, day1, day2, day3] });
}

/** The planner against a server that applies section changes. */
function renderTrip(trip: TripDetail) {
  let current = trip;
  const patches: { sectionId: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/config') return json({ placesProvider: 'mock', mapsApiKey: null, mapId: null, photos: null });
      if (url.includes('/recommendations') || url === '/api/saved-places') return json([]);
      if (url.includes('/route')) return json({ sectionId: '', mode: 'DRIVE', segments: [] });
      const patch = /\/sections\/([^/]+)$/.exec(url);
      if (patch && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patches.push({ sectionId: patch[1]!, body });
        current = { ...current, sections: current.sections.map((s) => (s.id === patch[1] ? { ...s, ...body } : s)) };
        return json({ trip: current });
      }
      return json(current);
    }),
  );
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
  return { patches };
}

const day = (n: number) => screen.getByRole('region', { name: new RegExp(`^Tag ${n},`) });
const queryDay = (n: number) => screen.queryByRole('region', { name: new RegExp(`^Tag ${n},`) });

describe('stages in the planner', () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('heads a stage with its name, dates, days and places, and groups its days in the navigation', () => {
    const trip = buildTrip();
    renderTrip(trip);
    expect(screen.getByRole('heading', { name: 'Etappe Sintra, 2.–3. Mai · 2 Tage · 3 Orte' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Name der Etappe Sintra' })).toHaveValue('Sintra');
    expect(screen.getByText('2.–3. Mai · 2 Tage · 3 Orte')).toBeInTheDocument();
    // In the page, the header comes after the arrival day and before the stage's first day.
    const header = screen.getByRole('textbox', { name: /^Name der Etappe/ });
    expect(day(1).compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(header.compareDocumentPosition(day(2)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const nav = screen.getByRole('navigation', { name: 'Reise-Navigation' });
    const group = within(nav).getByRole('group', { name: 'Etappe Sintra' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Sintra', 'Sa. 2.5.', 'So. 3.5.']);
    // The arrival day stays outside of it.
    expect(within(nav).getByRole('button', { name: 'Fr. 1.5.' })).toBeInTheDocument();
    expect(within(group).queryByRole('button', { name: 'Fr. 1.5.' })).not.toBeInTheDocument();
    // The itinerary with its days comes last, after the other views, however long it grows.
    const views = within(nav)
      .getAllByRole('button')
      .map((b) => b.textContent)
      .filter((name) => ['Übersicht', 'Zeitstrahl', 'Filter', 'Budget', 'Statistik', 'Reiseplan'].includes(name!));
    expect(views).toEqual(['Übersicht', 'Zeitstrahl', 'Filter', 'Budget', 'Statistik', 'Reiseplan']);
    expect(within(nav).getAllByRole('button').at(-1)).toHaveTextContent('So. 3.5.');
  });

  it('renames a stage in place', async () => {
    const trip = buildTrip();
    const { patches } = renderTrip(trip);
    const user = userEvent.setup();
    const title = screen.getByRole('textbox', { name: /^Name der Etappe/ });
    await user.clear(title);
    await user.type(title, 'Sintra & Cascais{Enter}');
    await waitFor(() => expect(patches).toEqual([{ sectionId: trip.sections[2]!.id, body: { stageTitle: 'Sintra & Cascais' } }]));
    expect(screen.getByRole('group', { name: 'Etappe Sintra & Cascais' })).toBeInTheDocument();
  });

  it('starts a new stage at a day, named for typing over it', async () => {
    const trip = buildTrip();
    const { patches } = renderTrip(trip);
    const user = userEvent.setup();
    // A day that starts a stage does not offer another one.
    await user.click(within(day(2)).getByRole('button', { name: 'Abschnitt-Optionen' }));
    expect(screen.queryByRole('menuitem', { name: 'Neue Etappe ab hier' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    await user.click(within(day(3)).getByRole('button', { name: 'Abschnitt-Optionen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Neue Etappe ab hier' }));
    const titles = screen.getAllByRole('textbox', { name: /^Name der Etappe/ });
    expect(titles.map((t) => (t as HTMLInputElement).value)).toEqual(['Sintra', 'Etappe 2']);
    expect(titles[1]).toHaveFocus();
    await waitFor(() => expect(patches).toEqual([{ sectionId: trip.sections[3]!.id, body: { stageTitle: 'Etappe 2' } }]));
    // Typing replaces the suggested name.
    await user.keyboard('Cascais{Enter}');
    await waitFor(() => expect(patches.at(-1)?.body).toEqual({ stageTitle: 'Cascais' }));
    expect(screen.getByRole('heading', { name: 'Etappe Sintra, 2. Mai · 1 Tag · 2 Orte' })).toBeInTheDocument();
  });

  it('dissolves a stage: its days stay, and Rückgängig brings it back', async () => {
    const trip = buildTrip();
    const { patches } = renderTrip(trip);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Optionen der Etappe Sintra' }));
    const dissolve = screen.getByRole('menuitem', { name: 'Etappe auflösen' });
    // Nothing is lost: no warning colour.
    expect(dissolve).not.toHaveClass('text-red-600');
    await user.click(dissolve);
    expect(screen.queryByRole('textbox', { name: /^Name der Etappe/ })).not.toBeInTheDocument();
    expect(within(day(2)).getByText('Pena')).toBeInTheDocument();
    await waitFor(() => expect(patches).toEqual([{ sectionId: trip.sections[2]!.id, body: { stageTitle: null } }]));
    expect(screen.queryByRole('group', { name: 'Etappe Sintra' })).not.toBeInTheDocument();
    // The focus stays on the stage's first day.
    await waitFor(() => expect(within(day(2)).getByRole('button', { name: 'Zuklappen' })).toHaveFocus());

    expect(await screen.findByText('Etappe „Sintra“ aufgelöst – Tage bleiben erhalten')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(patches.at(-1)).toEqual({ sectionId: trip.sections[2]!.id, body: { stageTitle: 'Sintra' } }));
    expect(screen.getByRole('textbox', { name: 'Name der Etappe Sintra' })).toBeInTheDocument();
  });

  it('dissolving a stage after a folded one unfolds that one, where its days go and the focus stays', async () => {
    const trip = buildTrip();
    trip.sections[3] = { ...trip.sections[3]!, stageTitle: 'Cascais' };
    renderTrip(trip);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Etappe Sintra zuklappen' }));
    expect(queryDay(2)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Optionen der Etappe Cascais' }));
    await user.click(screen.getByRole('menuitem', { name: 'Etappe auflösen' }));
    expect(day(2)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Etappe Sintra zuklappen' })).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(within(day(3)).getByRole('button', { name: 'Zuklappen' })).toHaveFocus());
  });

  it('folds a stage’s days away and back, keeping each day’s own fold', async () => {
    renderTrip(buildTrip());
    const user = userEvent.setup();
    await user.click(within(day(3)).getByRole('button', { name: 'Zuklappen' }));
    await user.click(screen.getByRole('button', { name: 'Etappe Sintra zuklappen' }));
    expect(queryDay(2)).not.toBeInTheDocument();
    expect(queryDay(3)).not.toBeInTheDocument();
    expect(day(1)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Etappe Sintra aufklappen' }));
    expect(within(day(2)).getByRole('button', { name: 'Zuklappen' })).toBeInTheDocument();
    expect(within(day(3)).getByRole('button', { name: 'Aufklappen' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('takes no drag and drop in the hidden days of a folded stage', async () => {
    const trip = buildTrip();
    renderTrip(trip);
    const user = userEvent.setup();
    const handle = () =>
      within(document.getElementById(anchorId('section', trip.sections[2]!.id))!).getByRole('button', {
        name: 'Pena verschieben',
        hidden: true,
      });
    expect(handle()).toHaveAttribute('aria-disabled', 'false');
    await user.click(screen.getByRole('button', { name: 'Etappe Sintra zuklappen' }));
    expect(handle()).toHaveAttribute('aria-disabled', 'true');
    // A place of a shown day still moves.
    expect(within(day(1)).getByRole('button', { name: 'Castelo verschieben' })).toHaveAttribute('aria-disabled', 'false');
    await user.click(screen.getByRole('button', { name: 'Etappe Sintra aufklappen' }));
    expect(handle()).toHaveAttribute('aria-disabled', 'false');
  });

  it('unfolds a stage to go to one of its days from the navigation', async () => {
    renderTrip(buildTrip());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Etappe Sintra zuklappen' }));
    expect(queryDay(3)).not.toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Reise-Navigation' });
    await user.click(within(nav).getByRole('button', { name: 'So. 3.5.' }));
    await waitFor(() => expect(day(3)).toBeInTheDocument());
    await waitFor(() => expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalled());
    expect(vi.mocked(window.HTMLElement.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(day(3));
  });

  it('shows the stage alone on the map from its menu', async () => {
    renderTrip(buildTrip());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Optionen der Etappe Sintra' }));
    await user.click(screen.getByRole('menuitem', { name: 'Nur diese Etappe auf der Karte' }));
    await user.click(screen.getByRole('button', { name: 'Optionen der Etappe Sintra' }));
    expect(screen.getByRole('menuitem', { name: 'Alle Tage auf der Karte' })).toBeInTheDocument();
  });

  it('drops a map filter whose stage is dissolved, so it does not come back with a new stage there', async () => {
    renderTrip(buildTrip());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Optionen der Etappe Sintra' }));
    await user.click(screen.getByRole('menuitem', { name: 'Nur diese Etappe auf der Karte' }));
    await user.click(screen.getByRole('button', { name: 'Optionen der Etappe Sintra' }));
    await user.click(screen.getByRole('menuitem', { name: 'Etappe auflösen' }));
    // A new stage at the same day starts unfiltered.
    await user.click(within(day(2)).getByRole('button', { name: 'Abschnitt-Optionen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Neue Etappe ab hier' }));
    await user.click(screen.getByRole('button', { name: /^Optionen der Etappe Etappe/ }));
    expect(screen.getByRole('menuitem', { name: 'Nur diese Etappe auf der Karte' })).toBeInTheDocument();
  });
});

describe('going to a place in a folded stage', () => {
  let ui!: ReturnType<typeof useTripUi>;
  /** A day of stage "s1", hidden while the stage is folded, as the planner renders it. */
  function FoldedDay() {
    ui = useTripUi();
    const folded = ui.collapsedStages.has('s1');
    return (
      <section hidden={folded} {...{ [FOLDED_STAGE_ATTRIBUTE]: folded ? 's1' : undefined }}>
        <div id={anchorId('item', 'pena')}>Pena</div>
      </section>
    );
  }

  it('unfolds the stage and scrolls to the place (as a marker on the map does)', async () => {
    const scrollIntoView = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
    render(
      <TripUiProvider>
        <FoldedDay />
      </TripUiProvider>,
    );
    act(() => ui.setStageCollapsed('s1', true));
    expect(screen.getByText('Pena')).not.toBeVisible();

    act(() => ui.selectItem('pena', { scroll: true }));
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(ui.collapsedStages.has('s1')).toBe(false);
    expect(screen.getByText('Pena')).toBeVisible();
    expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByText('Pena'));
  });
});
