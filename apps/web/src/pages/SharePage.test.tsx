import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlaceDetails, PublicTrip, TripDetail } from '@itinera/shared';
import { ToastProvider } from '../components/ui/Toast';
import { ExportMenu } from '../features/trip/ExportMenu';
import { item, place, section, trip as makeTrip } from '../test/fixtures';
import { SharePage } from './SharePage';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const TOKEN = 'T'.repeat(43);

function publicTrip(): PublicTrip {
  const day = section({ type: 'day', date: '2026-05-01' });
  const castelo = item(day.id, { place: place('Castelo'), notes: '' });
  day.items = [castelo];
  const { title, destination, startDate, endDate, coverPhotoName, sections } = makeTrip({
    title: 'Lissabon im Mai',
    startDate: '2026-05-01',
    endDate: '2026-05-01',
    sections: [day],
  });
  return {
    title,
    destination,
    startDate,
    endDate,
    coverPhotoName,
    sections,
    photos: [{ id: 'photo-1', itemId: castelo.id, assetId: 'asset-1', takenAt: '2026-05-01T10:00' }],
  };
}

const details: PlaceDetails = {
  ...place('Castelo'),
  website: null,
  phone: null,
  openingHours: [],
  summary: 'Maurische Burg.',
  photos: [{ name: 'places/mock_castelo/photos/one', attributions: [{ name: 'Ana', uri: null }] }],
  priceLevel: null,
  types: [],
};

function renderShare(handler: (url: string) => Response | undefined = () => undefined) {
  const fetchMock = vi.fn(async (url: string) => {
    const handled = handler(url);
    if (handled) return handled;
    if (url === `/api/public/${TOKEN}`) return json(publicTrip());
    if (url.startsWith(`/api/public/${TOKEN}/places/`)) return json(details);
    return json({ error: 'not_found', message: 'Nicht gefunden' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/share/${TOKEN}`]}>
        <Routes>
          <Route path="/share/:token" element={<SharePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { fetchMock };
}

describe('public presentation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('presents the shared trip read-only, with everything loaded through the link', async () => {
    const user = userEvent.setup();
    const { fetchMock } = renderShare();
    expect(await screen.findByRole('heading', { level: 1, name: 'Lissabon im Mai' })).toBeInTheDocument();
    // Nothing that needs an account: no way "back to the trip", no session calls.
    expect(screen.queryByRole('button', { name: 'Präsentation beenden' })).not.toBeInTheDocument();
    // Viewers are told only what works for them.
    expect(screen.getByText(/Leertaste weiter/)).not.toHaveTextContent('Esc');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('heading', { level: 1, name: 'Lissabon im Mai' })).toBeInTheDocument();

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

    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls.every((url) => url.startsWith(`/api/public/${TOKEN}`))).toBe(true);
  });

  it('explains a link that was ended or replaced', async () => {
    renderShare((url) => (url === `/api/public/${TOKEN}` ? json({ error: 'not_found', message: 'weg' }, 404) : undefined));
    expect(await screen.findByRole('alert')).toHaveTextContent('Diesen Link gibt es nicht (mehr).');
  });
});

describe('sharing the presentation', () => {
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
    await user.click(screen.getByRole('menuitem', { name: 'Präsentation teilen …' }));
    const dialog = screen.getByRole('dialog', { name: 'Präsentation teilen' });
    expect(dialog).toHaveTextContent('Nicht enthalten sind Reservierungen, Buchungsnummern, Ausgaben');
    await user.click(within(dialog).getByRole('checkbox', { name: /Notizen zu den Orten mitzeigen/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Link erstellen' }));

    const link = await within(dialog).findByRole('textbox', { name: 'Link zur Präsentation' });
    expect(link).toHaveValue(`${window.location.origin}/share/${TOKEN}`);
    expect(within(dialog).getByRole('button', { name: 'Kopieren' })).toHaveFocus();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Link zur Präsentation erstellt.');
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
    await user.click(screen.getByRole('menuitem', { name: 'Präsentation geteilt …' }));
    const dialog = screen.getByRole('dialog', { name: 'Präsentation teilen' });
    expect(dialog).toHaveTextContent('Ein Link ist aktiv.');
    await user.click(within(dialog).getByRole('button', { name: 'Freigabe beenden' }));
    expect(confirm).toHaveBeenCalled();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(`/api/trips/${trip.id}/share`, expect.objectContaining({ method: 'DELETE' })),
    );
  });
});
