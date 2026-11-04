import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item, TripDetail } from '@itinera/shared';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '../components/ui/Toast';
import { ExportMenu } from '../features/trip/ExportMenu';
import { attachmentName } from '../lib/api';
import { keys } from '../lib/queries';
import { item, place, section, trip as makeTrip } from '../test/fixtures';
import { PrintPage } from './PrintPage';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function buildTrip(): TripDetail {
  const list = section({ type: 'list', title: 'Orte zum Besuchen' });
  list.items = [item(list.id, { place: place('LX Factory'), notes: 'Sonntags Markt' })];
  const day = section({ type: 'day', date: '2026-05-01', title: '', subtitle: 'Altstadt' });
  const a = item(day.id, { place: place('Castelo de São Jorge'), startTime: '09:30', endTime: '11:00', notes: 'Tickets online' });
  const b = item(day.id, { place: place('Alfama') });
  day.items = [a, b, item(day.id, { type: 'note', place: null, text: 'Mittag im Viertel' })];
  const packing = section({ type: 'checklist', title: 'Packliste' });
  packing.items = [
    item(packing.id, { type: 'todo', place: null, text: 'Reisepass', checked: true }),
    item(packing.id, { type: 'todo', place: null, text: 'Adapter' }),
  ];
  return makeTrip({
    title: 'Lissabon im Mai',
    startDate: '2026-05-01',
    endDate: '2026-05-01',
    notes: 'Tram 28 früh nehmen',
    budget: 800,
    sections: [list, packing, day],
    reservations: [
      {
        id: 'r1',
        type: 'flight',
        title: 'TAP',
        confirmationCode: 'ABC123',
        startAt: '2026-05-01T07:10',
        endAt: '2026-05-01T09:40',
        place: null,
        details: { flightNumber: 'TP 571', from: 'FRA', to: 'LIS', seat: '14C', startZone: 'Europe/Berlin' },
        cost: 180,
        costSplit: null,
        notes: '',
        createdAt: '',
      },
    ],
    expenses: [
      {
        id: 'e1',
        title: 'Eintritt',
        amount: 15,
        category: 'sightseeing',
        date: '2026-05-01',
        itemId: null,
        split: null,
        notes: '',
        createdAt: '',
      },
    ],
  });
}

type Handler = (url: string, init?: RequestInit) => Response | undefined;

function renderAt(path: string, trip: TripDetail, segments: unknown[] = [], handler: Handler = () => undefined) {
  const fetchMock = vi.fn(
    async (url: string, init?: RequestInit) =>
      handler(url, init) ?? (url.includes('/route') ? json({ sectionId: '', mode: 'WALK', segments }) : json(trip)),
  );
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(keys.trip(trip.id), trip);
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/trips/:tripId/print" element={<PrintPage />} />
            <Route path="/trips/:tripId" element={<ExportMenu trip={trip} />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { fetchMock, client };
}

const file = (body: string, name: string) =>
  new Response(body, {
    status: 200,
    headers: { 'content-disposition': `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}` },
  });

afterEach(() => vi.unstubAllGlobals());

describe('ExportMenu', () => {
  it('downloads calendar, map and data under the names the server gives', async () => {
    const trip = buildTrip();
    const { fetchMock } = renderAt(`/trips/${trip.id}`, trip, [], (url) => {
      const format = /\/export\/(\w+)$/.exec(url)?.[1];
      return format ? file(`${format}-inhalt`, `lissabon-im-mai.${format}`) : undefined;
    });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    const saved: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(`${this.getAttribute('href')} ${this.download}`);
    });
    const user = userEvent.setup();
    for (const label of ['Kalender (.ics)', 'Google Earth / My Maps (.kml)', 'Daten (.json, ohne Anhänge)']) {
      await user.click(screen.getByRole('button', { name: 'Exportieren' }));
      await user.click(screen.getByRole('menuitem', { name: label }));
    }
    await waitFor(() => expect(saved).toHaveLength(3));
    expect(saved).toEqual(['ics', 'kml', 'json'].map((f) => `blob:x lissabon-im-mai.${f}`));
    const exportCalls = fetchMock.mock.calls.map(([url]) => url).filter((url) => url.includes('/export/'));
    expect(exportCalls).toEqual(['ics', 'kml', 'json'].map((f) => `/api/trips/${trip.id}/export/${f}`));
    expect(screen.getByText(/in Google My Maps importieren/)).toBeInTheDocument();
    click.mockRestore();
  });

  it('reports a failed export instead of saving an error page', async () => {
    const trip = buildTrip();
    renderAt(`/trips/${trip.id}`, trip, [], (url) =>
      url.includes('/export/')
        ? new Response(JSON.stringify({ error: 'not_found', message: 'Reise nicht gefunden' }), { status: 404 })
        : undefined,
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Exportieren' }));
    await user.click(screen.getByRole('menuitem', { name: 'Kalender (.ics)' }));
    expect(await screen.findByText('Export fehlgeschlagen: Reise nicht gefunden')).toBeInTheDocument();
    expect(click).not.toHaveBeenCalled();
    click.mockRestore();
  });

  it('reads both forms of the suggested file name', () => {
    expect(attachmentName(`attachment; filename="a.ics"; filename*=UTF-8''s%C3%BCd.ics`)).toBe('süd.ics');
    expect(attachmentName('attachment; filename="a.ics"')).toBe('a.ics');
    expect(attachmentName(null)).toBeNull();
  });

  it('creates, shows once and ends a calendar subscription', async () => {
    const trip = buildTrip();
    let active = false;
    const { fetchMock } = renderAt(`/trips/${trip.id}`, trip, [], (url, init) => {
      if (!url.endsWith('/calendar-feed')) return undefined;
      active = init?.method === 'POST';
      const updated = { ...trip, calendarFeedActive: active };
      return init?.method === 'POST'
        ? json({ trip: updated, path: `/api/calendar/${'t'.repeat(43)}.ics` })
        : json({ trip: updated });
    });
    const user = userEvent.setup();
    // After setup, which installs its own clipboard stub.
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(screen.getByRole('button', { name: 'Exportieren' }));
    await user.click(screen.getByRole('menuitem', { name: 'Kalender abonnieren …' }));
    const dialog = screen.getByRole('dialog', { name: 'Kalender abonnieren' });
    expect(within(dialog).getByText(/keine Buchungsnummern/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Link erstellen' }));

    const link = `${window.location.origin}/api/calendar/${'t'.repeat(43)}.ics`;
    expect(await within(dialog).findByRole('textbox', { name: 'Abo-Link' })).toHaveValue(link);
    // The button that made the link is gone: focus moves on, and the new link is announced.
    expect(within(dialog).getByRole('button', { name: /Kopieren/ })).toHaveFocus();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Abo-Link erstellt.');
    expect(within(dialog).getByRole('link', { name: /Apple Kalender/ })).toHaveAttribute(
      'href',
      link.replace(/^https?:/, 'webcal:'),
    );
    await user.click(within(dialog).getByRole('button', { name: /Kopieren/ }));
    expect(writeText).toHaveBeenCalledWith(link);
    expect(await screen.findByText('Link kopiert')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/trips/${trip.id}/calendar-feed`,
      expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'X-Requested-With': 'itinera' }) }),
    );
    expect(active).toBe(true);
  });

  it('does not show an active link again, but can replace or end it', async () => {
    const trip = { ...buildTrip(), calendarFeedActive: true };
    const methods: string[] = [];
    renderAt(`/trips/${trip.id}`, trip, [], (url, init) => {
      if (!url.endsWith('/calendar-feed')) return undefined;
      methods.push(init!.method!);
      return json({ trip: { ...trip, calendarFeedActive: false } });
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Exportieren' }));
    await user.click(screen.getByRole('menuitem', { name: 'Kalender abonnieren …' }));
    const dialog = screen.getByRole('dialog', { name: 'Kalender abonnieren' });
    expect(within(dialog).getByText(/nicht erneut angezeigt/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox', { name: 'Abo-Link' })).not.toBeInTheDocument();

    // Both break the calendars that use the current link, so both ask first.
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await user.click(within(dialog).getByRole('button', { name: 'Neuen Link erstellen' }));
    await user.click(within(dialog).getByRole('button', { name: 'Abo beenden' }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(methods).toEqual([]);

    confirm.mockReturnValue(true);
    await user.click(within(dialog).getByRole('button', { name: 'Abo beenden' }));
    expect(await screen.findByText(/Kalender-Abo beendet/)).toBeInTheDocument();
    expect(methods).toEqual(['DELETE']);
    confirm.mockRestore();
  });

  it('opens the print view', async () => {
    const trip = buildTrip();
    renderAt(`/trips/${trip.id}`, trip);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Exportieren' }));
    await user.click(screen.getByRole('menuitem', { name: 'Drucken oder als PDF' }));
    expect(await screen.findByRole('heading', { name: 'Lissabon im Mai', level: 1 })).toBeInTheDocument();
  });
});

describe('PrintPage', () => {
  it('lays out the whole trip as a document', async () => {
    const trip = buildTrip();
    const day = trip.sections[2]!;
    const [a, b] = day.items;
    renderAt(`/trips/${trip.id}/print`, trip, [
      {
        fromItemId: a!.id,
        toItemId: b!.id,
        mode: 'WALK',
        durationSeconds: 600,
        distanceMeters: 800,
        polyline: null,
        estimated: false,
        fallbackMode: null,
        manual: false,
        track: null,
        transit: null,
        lineChoice: null,
      },
    ]);
    expect(screen.getByRole('heading', { name: 'Lissabon im Mai', level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/1\. Mai 2026/)).toBeInTheDocument();

    const dayBlock = screen.getByRole('heading', { name: /Tag 1 · Freitag, 1\. Mai/ }).closest('section')!;
    expect(within(dayBlock).getByText('Altstadt')).toBeInTheDocument();
    expect(within(dayBlock).getByText('09:30–11:00')).toBeInTheDocument();
    expect(within(dayBlock).getByText('1. Castelo de São Jorge')).toBeInTheDocument();
    expect(within(dayBlock).getByText('2. Alfama')).toBeInTheDocument();
    expect(within(dayBlock).getByText('Tickets online')).toBeInTheDocument();
    expect(within(dayBlock).getByText('Mittag im Viertel')).toBeInTheDocument();
    // The morning flight comes before the first place; the leg shows mode, time and distance.
    const text = dayBlock.textContent!;
    expect(text.indexOf('Abflug 07:10')).toBeLessThan(text.indexOf('Castelo'));
    expect(await within(dayBlock).findByText(/Zu Fuß, 10 Min\. · 800 m/)).toBeInTheDocument();

    expect(screen.getByText(/Flug: TAP · TP 571/)).toBeInTheDocument();
    expect(screen.getByText(/Buchung ABC123 · Sitzplatz: 14C/)).toBeInTheDocument();
    expect(document.title).toBe('Lissabon im Mai – Reiseplan');
    expect(screen.getByText('Tram 28 früh nehmen')).toBeInTheDocument();
    expect(screen.getByText('LX Factory')).toBeInTheDocument();
    expect(screen.getByText('Reisepass')).toBeInTheDocument();
    expect(screen.getByText(/Ausgegeben 195 € von 800 €/)).toBeInTheDocument();
  });

  it('prints a highlight larger with a star and a transit station on one line, without its kept end', async () => {
    const trip = buildTrip();
    const day = trip.sections[2]!;
    const [a, b] = day.items as [Item, Item];
    day.items = [
      { ...a, placeKind: 'highlight' },
      { ...b, placeKind: 'transit', startTime: '12:00', endTime: '12:40', notes: 'Gleis 3\nRichtung Belém' },
      ...day.items.slice(2),
    ];
    renderAt(`/trips/${trip.id}/print`, trip);
    const dayBlock = screen.getByRole('heading', { name: /Tag 1 · Freitag, 1\. Mai/ }).closest('section')!;
    expect(within(dayBlock).getByText('1. ★ Castelo de São Jorge')).toHaveClass('text-lg');
    const line = within(dayBlock).getByText(/^2\. Alfama/);
    expect(line).toHaveTextContent(/^2\. Alfama · Umstieg · Gleis 3$/);
    expect(line).toHaveClass('truncate');
    expect(within(dayBlock).getByText('12:00')).toBeInTheDocument();
    expect(within(dayBlock).queryByText(/12:40/)).not.toBeInTheDocument();
  });

  it('heads the days of a stage with its name', async () => {
    const trip = buildTrip();
    // The stage starts on the first day and goes on through the second, which has no header of its own.
    const second = section({ type: 'day', date: '2026-05-02', title: '' });
    second.items = [item(second.id, { place: place('Belém') })];
    trip.endDate = '2026-05-02';
    trip.sections = [...trip.sections.map((s) => (s.type === 'day' ? { ...s, stageTitle: 'Altstadt & Belém' } : s)), second];
    renderAt(`/trips/${trip.id}/print`, trip);
    const stage = screen.getByRole('heading', { name: 'Etappe Altstadt & Belém', level: 2 });
    expect(stage.nextSibling).toHaveTextContent(/^1\.–2\. Mai · 2 Tage · 3 Orte$/);
    expect(screen.getAllByRole('heading', { name: /^Etappe / })).toHaveLength(1);
    // Its days are headed below it.
    expect(screen.getByRole('heading', { name: /^Tag 1 · / })).toHaveProperty('tagName', 'H3');
    expect(screen.getByRole('heading', { name: /^Tag 2 · / })).toHaveProperty('tagName', 'H3');
  });

  it('names the car route that stands in for a transit leg', async () => {
    const trip = buildTrip();
    const [a, b] = trip.sections[2]!.items;
    renderAt(`/trips/${trip.id}/print`, trip, [
      {
        fromItemId: a!.id,
        toItemId: b!.id,
        mode: 'TRANSIT',
        durationSeconds: 1500,
        distanceMeters: 12000,
        polyline: 'abc',
        estimated: false,
        fallbackMode: 'DRIVE',
        manual: false,
        track: null,
        transit: null,
        lineChoice: null,
      },
    ]);
    expect(await screen.findByText(/Auto-Route \(keine ÖPNV-Verbindung gefunden\), 25 Min\. · 12 km/)).toBeInTheDocument();
  });

  it('prints a travel time entered by hand as the leg’s own, without "ca."', async () => {
    const trip = buildTrip();
    const [a, b] = trip.sections[2]!.items;
    renderAt(`/trips/${trip.id}/print`, trip, [
      {
        fromItemId: a!.id,
        toItemId: b!.id,
        mode: 'TRANSIT',
        durationSeconds: 8100,
        distanceMeters: 370_000,
        polyline: null,
        estimated: true,
        fallbackMode: null,
        manual: true,
        track: null,
        transit: null,
        lineChoice: null,
      },
    ]);
    // Marked as entered by hand; the distance says it is only the estimate's.
    expect(await screen.findByText('↓ ÖPNV, 2 Std. 15 Min. (manuell) · Luftlinie geschätzt: ca. 370 km')).toBeInTheDocument();
    expect(screen.getByText(/Unterwegs 2 Std\. 15 Min\./)).toBeInTheDocument();
  });

  it('prints the car route behind a transit time entered by hand as such', async () => {
    const trip = buildTrip();
    const [a, b] = trip.sections[2]!.items;
    const leg = { fromItemId: a!.id, toItemId: b!.id, mode: 'TRANSIT', durationSeconds: 8100, distanceMeters: 450_000 };
    renderAt(`/trips/${trip.id}/print`, trip, [
      { ...leg, polyline: 'abc', estimated: false, fallbackMode: 'DRIVE', manual: true },
    ]);
    expect(await screen.findByText('↓ ÖPNV, 2 Std. 15 Min. (manuell) · Auto-Route: 450 km')).toBeInTheDocument();
  });

  it('names a leg over 1000 km without a route a flight estimate', async () => {
    const trip = buildTrip();
    const day = trip.sections[2]!;
    const [a, b] = day.items;
    day.items = [a!, { ...b!, place: { ...b!.place!, lat: 35.77, lng: 140.39 } }, ...day.items.slice(2)];
    const leg = { fromItemId: a!.id, toItemId: b!.id, mode: 'TRANSIT', durationSeconds: 52_000, distanceMeters: 11_100_000 };
    renderAt(`/trips/${trip.id}/print`, trip, [{ ...leg, polyline: null, estimated: true, fallbackMode: null, manual: false }]);
    expect(await screen.findByText(/↓ Flug \(geschätzt\), ca\. 14 Std\. 27 Min\. · 11\.100 km/)).toBeInTheDocument();
  });

  it('prints a time entered by hand for a flight-length leg like the planner: no flight label, great-circle distance', async () => {
    const trip = buildTrip();
    const day = trip.sections[2]!;
    const [a, b] = day.items;
    day.items = [a!, { ...b!, place: { ...b!.place!, lat: 35.77, lng: 140.39 } }, ...day.items.slice(2)];
    const leg = { fromItemId: a!.id, toItemId: b!.id, mode: 'TRANSIT', durationSeconds: 36_000, distanceMeters: 11_100_000 };
    renderAt(`/trips/${trip.id}/print`, trip, [{ ...leg, polyline: null, estimated: true, fallbackMode: null, manual: true }]);
    expect(await screen.findByText('↓ ÖPNV, 10 Std. (manuell) · Luftlinie: 11.100 km')).toBeInTheDocument();
  });

  it('prints the ways from and back to the lodging around the day’s places', async () => {
    const trip = buildTrip();
    const [a, b] = trip.sections[2]!.items;
    trip.reservations.push({
      ...trip.reservations[0]!,
      id: 'hotel',
      type: 'lodging',
      title: 'Hotel Baixa',
      startAt: '2026-04-30T15:00',
      endAt: '2026-05-02T11:00',
      place: place('Hotel Baixa', 38.7105, -9.1376),
      details: {},
      cost: null,
      costSplit: null,
    });
    const timing = { polyline: null, estimated: false, fallbackMode: null, manual: false };
    renderAt(`/trips/${trip.id}/print`, trip, [], (url) =>
      url.includes('/route')
        ? json({
            sectionId: '',
            mode: 'WALK',
            segments: [
              { fromItemId: a!.id, toItemId: b!.id, mode: 'WALK', durationSeconds: 600, distanceMeters: 800, ...timing },
            ],
            start: {
              from: { type: 'lodging', id: 'hotel' },
              to: { type: 'place', id: a!.id },
              mode: 'TRANSIT',
              durationSeconds: 1500,
              distanceMeters: 4000,
              ...timing,
              manual: true,
              track: null,
              transit: null,
              lineChoice: null,
            },
            end: {
              from: { type: 'place', id: b!.id },
              to: { type: 'lodging', id: 'hotel' },
              mode: 'WALK',
              durationSeconds: 300,
              distanceMeters: 400,
              ...timing,
            },
          })
        : undefined,
    );
    const dayBlock = screen.getByRole('heading', { name: /Tag 1 · Freitag, 1\. Mai/ }).closest('section')!;
    const start = await within(dayBlock).findByText('↓ von Hotel Baixa: ÖPNV, 25 Min. (manuell) · 4 km');
    const back = within(dayBlock).getByText('↓ zurück zu Hotel Baixa: Zu Fuß, 5 Min. · 400 m');
    const text = dayBlock.textContent!;
    expect(text.indexOf(start.textContent!)).toBeLessThan(text.indexOf('1. Castelo'));
    expect(text.indexOf(back.textContent!)).toBeGreaterThan(text.indexOf('2. Alfama'));
    expect(within(dayBlock).getByText(/Unterwegs 40 Min\. · 5,2 km/)).toBeInTheDocument();
  });

  it('prints from its button and links back to the plan', async () => {
    const trip = buildTrip();
    renderAt(`/trips/${trip.id}/print`, trip);
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    await userEvent.setup().click(screen.getByRole('button', { name: /Drucken \/ als PDF speichern/ }));
    expect(print).toHaveBeenCalled();
    expect(screen.getByRole('link', { name: /Zurück zum Plan/ })).toHaveAttribute('href', `/trips/${trip.id}`);
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
  });
});
