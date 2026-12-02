import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item, PlaceDetails, PublicTrip, TripDetail } from '@itinera/shared';
import { ToastProvider } from '../components/ui/Toast';
import { ExportMenu } from '../features/trip/ExportMenu';
import { item, place, section, trip as makeTrip } from '../test/fixtures';
import { SharePage } from './SharePage';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const TOKEN = 'T'.repeat(43);
const CASTLE_PHOTO = 'places/mock_castelo/photos/one';

function publicTrip(): PublicTrip {
  const day = section({ type: 'day', date: '2026-05-01', subtitle: 'Altstadt' });
  const castelo = item(day.id, {
    place: { ...place('Castelo'), photoName: CASTLE_PHOTO, googleMapsUri: 'https://maps.example/castelo' },
    startTime: '09:00',
    endTime: '11:00',
    notes: 'Früh da sein',
  });
  const alfama = item(day.id, { place: place('Alfama'), startTime: '14:00' });
  day.items = [castelo, alfama];
  const rest = section({ type: 'day', date: '2026-05-02' });
  const ideas = section({ type: 'list', title: 'Ideen' });
  const cafe = item(ideas.id, { place: place('Café') });
  ideas.items = [cafe];
  const { title, destination, startDate, endDate, cover, sections } = makeTrip({
    title: 'Lissabon im Mai',
    startDate: '2026-05-01',
    endDate: '2026-05-02',
    sections: [day, rest, ideas],
  });
  return {
    title,
    destination,
    startDate,
    endDate,
    cover,
    sections,
    photos: [
      { id: 'photo-1', itemId: castelo.id, assetId: '', takenAt: '2026-05-01T10:00' },
      { id: 'photo-2', itemId: cafe.id, assetId: '', takenAt: '2026-05-01T16:00' },
    ],
  };
}

const details: PlaceDetails = {
  ...place('Castelo'),
  website: null,
  phone: null,
  openingHours: [],
  summary: 'Maurische Burg.',
  photos: [{ name: CASTLE_PHOTO, attributions: [{ name: 'Ana', uri: null }] }],
  priceLevel: null,
  types: [],
};

function Search() {
  return <p data-testid="search">{useLocation().search}</p>;
}

/** To the presentation past the plan's own links, as the browser's forward button would. */
function Elsewhere() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate({ search: '?ansicht=praesentation' }, { replace: true })}>
      Anderswo zur Präsentation
    </button>
  );
}

function renderShare(
  handler: (url: string) => Response | undefined = () => undefined,
  search = '',
  trip: PublicTrip = publicTrip(),
) {
  const fetchMock = vi.fn(async (url: string) => {
    const handled = handler(url);
    if (handled) return handled;
    if (url === `/api/public/${TOKEN}`) return json(trip);
    if (url.startsWith(`/api/public/${TOKEN}/places/`)) return json(details);
    return json({ error: 'not_found', message: 'Nicht gefunden' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/share/${TOKEN}${search}`]}>
        <Routes>
          <Route
            path="/share/:token"
            element={
              <>
                <SharePage />
                <Search />
                <Elsewhere />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { fetchMock };
}

const currentSearch = () => screen.getByTestId('search').textContent;

describe('public plan', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('shows the whole plan read-only, with everything loaded through the link', async () => {
    const { fetchMock } = renderShare();
    expect(await screen.findByRole('heading', { level: 1, name: 'Lissabon im Mai' })).toBeInTheDocument();
    expect(document.title).toBe('Lissabon im Mai – Reiseplan');
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
    const views = screen.getByRole('navigation', { name: 'Ansicht' });
    expect(within(views).getByText('Plan').closest('[aria-current]')).toHaveAttribute('aria-current', 'page');
    expect(within(views).getByRole('link', { name: 'Präsentation' })).toBeInTheDocument();

    // The days in order, with subtitle, numbered places and times.
    const day1 = screen.getByRole('region', { name: 'Tag 1 · Freitag, 1. Mai' });
    expect(within(day1).getByText('Altstadt')).toBeInTheDocument();
    const castle = within(day1).getByRole('heading', { level: 3, name: '1. Castelo' });
    const card = castle.closest('article')!;
    expect(within(card).getByText('09:00–11:00')).toBeInTheDocument();
    expect(within(card).getByText('Sehenswürdigkeit')).toBeInTheDocument();
    // Google's stars are never shown (the fixture still carries them); only the user's own count.
    expect(within(card).queryByText('4,5')).not.toBeInTheDocument();
    expect(within(card).getByText('Castelo, Lissabon')).toBeInTheDocument();
    expect(within(card).getByText('Früh da sein')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'In Google Maps öffnen' })).toHaveAttribute(
      'href',
      'https://maps.example/castelo',
    );
    // Google's photo through the link's proxy, in its smallest size.
    expect(within(card).getByRole('img', { name: 'Castelo (Foto von Google)' })).toHaveAttribute(
      'src',
      `/api/public/${TOKEN}/place-photo?name=places%2Fmock_castelo%2Fphotos%2Fone&w=400`,
    );
    const own = within(card).getByRole('list', { name: 'Fotos von Castelo' });
    expect(within(own).getByRole('link', { name: 'Foto 1 von 1 ansehen' }).querySelector('img')).toHaveAttribute(
      'src',
      `/api/public/${TOKEN}/photos/photo-1?size=thumbnail`,
    );
    expect(within(day1).getByRole('heading', { level: 3, name: '2. Alfama' })).toBeInTheDocument();
    expect(within(day1).getByText('ab 14:00')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: /^Tag 2/ })).getByText('Keine Orte geplant.')).toBeInTheDocument();
    // Lists have no numbers.
    expect(
      within(screen.getByRole('region', { name: 'Ideen' })).getByRole('heading', { level: 3, name: 'Café' }),
    ).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Tage' })).getAllByRole('link')).toHaveLength(2);

    // No session calls; the plan needs no Google lookups beyond the photos.
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls).toEqual([`/api/public/${TOKEN}`]);
  });

  it('heads the days of a stage with its name', async () => {
    const trip = publicTrip();
    trip.sections = trip.sections.map((s) => (s.date === '2026-05-01' ? { ...s, stageTitle: 'Lissabon' } : s));
    renderShare(undefined, '', trip);
    const stage = await screen.findByRole('heading', { name: 'Lissabon', level: 2 });
    expect(stage.nextSibling).toHaveTextContent('1.–2. Mai · 2 Tage · 2 Orte');
    // Before its first day.
    const day = screen.getByRole('region', { name: /^Tag 1/ });
    expect(stage.compareDocumentPosition(day) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One header for both days, which are headed below it.
    expect(screen.getAllByText('Etappe')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: /^Tag 1/, level: 3 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^Tag 2/, level: 3 })).toBeInTheDocument();
    // The day navigation names the stage before its days.
    const nav = screen.getByRole('navigation', { name: 'Tage' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['Lissabon', 'Tag 1Fr. 1.5.', 'Tag 2Sa. 2.5.']);
    expect(within(nav).getByRole('link', { name: 'Lissabon' })).toHaveAttribute('href', `#${stage.parentElement!.id}`);
  });

  it('names the kind of a highlight and a transit station in words, which keeps no stay', async () => {
    const trip = publicTrip();
    const day = trip.sections[0]!;
    const [first, second] = day.items as [Item, Item];
    day.items = [
      { ...first, placeKind: 'highlight' },
      { ...second, placeKind: 'transit', endTime: '15:00' },
    ];
    renderShare(undefined, '', trip);
    const region = await screen.findByRole('region', { name: /^Tag 1/ });
    const castle = within(region).getByRole('heading', { level: 3, name: '1. Castelo' }).closest('article')!;
    expect(within(castle).getByText('Highlight')).toBeInTheDocument();
    const alfama = within(region).getByRole('heading', { level: 3, name: '2. Alfama' }).closest('article')!;
    expect(within(alfama).getByText('Umstieg')).toBeInTheDocument();
    // The bare time: the end it kept is no stay.
    expect(within(alfama).getByText('14:00')).toBeInTheDocument();
    expect(within(alfama).queryByText(/15:00/)).not.toBeInTheDocument();
  });

  it('says once that a trip has no places yet, not for every day', async () => {
    const trip = publicTrip();
    trip.sections = trip.sections.map((s) => ({ ...s, items: [] }));
    trip.photos = [];
    renderShare(undefined, '', trip);
    expect(await screen.findByText('Die Reise hat noch keine Orte.')).toBeInTheDocument();
    expect(screen.queryByText('Keine Orte geplant.')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /^Tag / })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Tage' })).not.toBeInTheDocument();
  });

  it('lets the viewer switch the photos off, and remembers it', async () => {
    const user = userEvent.setup();
    renderShare();
    const toggle = await screen.findByRole('switch', { name: 'Fotos anzeigen' });
    expect(toggle).toBeChecked();
    // Only the plan's: the presentation is about the photos.
    expect(toggle.closest('label')).toHaveAttribute('title', expect.stringMatching(/Gilt für den Plan/));
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole('img', { name: 'Castelo (Foto von Google)' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Fotos von Castelo' })).not.toBeInTheDocument();
    // The places themselves stay.
    expect(screen.getByRole('heading', { level: 3, name: '1. Castelo' })).toBeInTheDocument();
    expect(currentSearch()).toBe('?fotos=0');
    expect(localStorage.getItem('itinera.share.photos')).toBe('0');

    // The next visit starts without photos; switching them on again is remembered too.
    cleanup();
    renderShare();
    const again = await screen.findByRole('switch', { name: 'Fotos anzeigen' });
    expect(again).not.toBeChecked();
    await user.click(again);
    expect(screen.getByRole('img', { name: 'Castelo (Foto von Google)' })).toBeInTheDocument();
    expect(currentSearch()).toBe('');
    expect(localStorage.getItem('itinera.share.photos')).toBe('1');
  });

  it('follows the link’s own photo setting over the remembered one', async () => {
    localStorage.setItem('itinera.share.photos', '1');
    renderShare(undefined, '?fotos=0');
    expect(await screen.findByRole('switch', { name: 'Fotos anzeigen' })).not.toBeChecked();
    expect(screen.queryByRole('list', { name: 'Fotos von Castelo' })).not.toBeInTheDocument();
  });

  it('still works when the browser keeps no settings', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    const user = userEvent.setup();
    renderShare();
    const toggle = await screen.findByRole('switch', { name: 'Fotos anzeigen' });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
  });

  it('switches to the presentation and back, also straight to a photo', async () => {
    const user = userEvent.setup();
    renderShare();
    await user.click(await screen.findByRole('link', { name: 'Präsentation' }));
    expect(screen.getByRole('button', { name: /Präsentation starten/ })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Ansicht' })).not.toBeInTheDocument();
    expect(document.title).toBe('Lissabon im Mai – Präsentation');
    await user.click(screen.getByRole('button', { name: 'Präsentation beenden' }));
    expect(await screen.findByRole('region', { name: 'Tag 1 · Freitag, 1. Mai' })).toBeInTheDocument();
    expect(currentSearch()).toBe('');
    expect(document.title).toBe('Lissabon im Mai – Reiseplan');

    const own = screen.getByRole('list', { name: 'Fotos von Castelo' });
    const thumbnail = within(own).getByRole('link', { name: 'Foto 1 von 1 ansehen' });
    await user.click(thumbnail);
    expect(screen.getByRole('img', { name: 'Castelo, Foto 1 von 1' })).toHaveAttribute(
      'src',
      `/api/public/${TOKEN}/photos/photo-1?size=preview`,
    );
    // Escape leads back to the plan, to where the viewer was.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(thumbnail).toHaveFocus());
    expect(screen.getByRole('heading', { level: 1, name: 'Lissabon im Mai' })).toBeInTheDocument();
  });

  it('stays on the plan for a click that opens the presentation in a new tab', async () => {
    const user = userEvent.setup();
    renderShare();
    const link = await screen.findByRole('link', { name: 'Präsentation' });
    // The browser would open the new tab; jsdom would try to navigate this one instead.
    link.addEventListener('click', (event) => event.preventDefault());
    await user.keyboard('{Control>}');
    await user.click(link);
    await user.keyboard('{/Control}');
    expect(currentSearch()).toBe('');

    // Reached some other way, the presentation does not count as opened from the plan: leaving it
    // must not go back in history (there is nothing before it here).
    await user.click(screen.getByRole('button', { name: 'Anderswo zur Präsentation' }));
    await user.click(await screen.findByRole('button', { name: 'Präsentation beenden' }));
    expect(await screen.findByRole('region', { name: 'Tag 1 · Freitag, 1. Mai' })).toBeInTheDocument();
    expect(currentSearch()).toBe('');
  });
});

describe('public presentation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('presents the shared trip read-only, with everything loaded through the link', async () => {
    const user = userEvent.setup();
    const { fetchMock } = renderShare(undefined, '?ansicht=praesentation');
    expect(await screen.findByRole('heading', { level: 1, name: 'Lissabon im Mai' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Präsentation starten/ })).toBeInTheDocument();
    // Viewers are told only what works for them: Escape leads to the plan.
    expect(screen.getByText(/Leertaste weiter/)).toHaveTextContent('Esc beenden');

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('heading', { name: 'Castelo' })).toBeInTheDocument();
    expect(await screen.findByText('Maurische Burg.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1 Foto ansehen' })).toBeInTheDocument();
    const [google] = screen.getAllByRole('img', { name: 'Castelo (Foto von Google)' });
    expect(google).toHaveAttribute('src', `/api/public/${TOKEN}/place-photo?name=places%2Fmock_castelo%2Fphotos%2Fone&w=1600`);

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('img', { name: 'Castelo, Foto 1 von 1' })).toHaveAttribute(
      'src',
      `/api/public/${TOKEN}/photos/photo-1?size=preview`,
    );
    await user.keyboard('{End}');
    expect(screen.getByRole('button', { name: 'Von vorn' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zur Reise' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Zum Plan' }));
    expect(await screen.findByRole('region', { name: 'Tag 1 · Freitag, 1. Mai' })).toBeInTheDocument();

    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls.every((url) => url.startsWith(`/api/public/${TOKEN}`))).toBe(true);
  });

  it('opens a link to one of its slides in the presentation', async () => {
    renderShare(undefined, '?s=photo:photo-1');
    expect(await screen.findByRole('img', { name: 'Castelo, Foto 1 von 1' })).toBeInTheDocument();
  });

  it('explains a link that was ended or replaced', async () => {
    renderShare((url) => (url === `/api/public/${TOKEN}` ? json({ error: 'not_found', message: 'weg' }, 404) : undefined));
    expect(await screen.findByRole('alert')).toHaveTextContent('Diesen Link gibt es nicht (mehr).');
  });
});

describe('sharing the trip', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function renderMenu(trip: TripDetail, respond: (url: string, init?: RequestInit) => Response) {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => respond(url, init));
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MemoryRouter>
            <ExportMenu trip={trip} />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );
    return { fetchMock };
  }

  it('makes a link, optionally with the places’ notes, and shows it once', async () => {
    const user = userEvent.setup();
    const trip = makeTrip({ title: 'Lissabon im Mai' });
    const { fetchMock } = renderMenu(trip, () =>
      json({ trip: { ...trip, publicShare: { notes: true } }, path: `/share/${TOKEN}` }, 201),
    );
    await user.click(screen.getByRole('button', { name: 'Exportieren' }));
    await user.click(screen.getByRole('menuitem', { name: 'Reise teilen …' }));
    const dialog = screen.getByRole('dialog', { name: 'Reise teilen' });
    // Both views, and what stays private.
    expect(dialog).toHaveTextContent('Der Link öffnet den Plan');
    expect(dialog).toHaveTextContent('Von dort geht es zur Präsentation');
    expect(dialog).toHaveTextContent('außer den ausgeblendeten');
    expect(dialog).toHaveTextContent('Aus Listen erscheinen nur Orte mit eigenen Fotos.');
    expect(dialog).toHaveTextContent('Nicht enthalten sind Reservierungen, Buchungsnummern, Ausgaben');
    await user.click(within(dialog).getByRole('checkbox', { name: /Notizen zu den Orten mitzeigen/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Link erstellen' }));

    const link = await within(dialog).findByRole('textbox', { name: 'Link zur Reise' });
    expect(link).toHaveValue(`${window.location.origin}/share/${TOKEN}`);
    expect(within(dialog).getByRole('button', { name: 'Kopieren' })).toHaveFocus();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Link zur Reise erstellt.');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`/api/trips/${trip.id}/share`);
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ notes: true });
  });

  it('ends an active share after asking', async () => {
    const user = userEvent.setup();
    const trip = { ...makeTrip(), publicShare: { notes: false } };
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { fetchMock } = renderMenu(trip, () => json({ trip: { ...trip, publicShare: null } }));
    await user.click(screen.getByRole('button', { name: 'Exportieren' }));
    await user.click(screen.getByRole('menuitem', { name: 'Reise geteilt …' }));
    const dialog = screen.getByRole('dialog', { name: 'Reise teilen' });
    expect(dialog).toHaveTextContent('Ein Link ist aktiv.');
    await user.click(within(dialog).getByRole('button', { name: 'Freigabe beenden' }));
    expect(confirm).toHaveBeenCalled();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(`/api/trips/${trip.id}/share`, expect.objectContaining({ method: 'DELETE' })),
    );
  });
});
