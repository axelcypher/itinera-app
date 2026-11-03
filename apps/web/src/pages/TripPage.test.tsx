import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TripDetail } from '@itinera/shared';
import { ToastProvider } from '../components/ui/Toast';
import { keys } from '../lib/queries';
import { item, place, section, trip as makeTrip } from '../test/fixtures';
import { TripPage } from './TripPage';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function buildTrip(): TripDetail {
  const list = section({ type: 'list', title: 'Orte zum Besuchen' });
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  day.items = [
    item(day.id, { place: place('Castelo de São Jorge'), notes: 'früh hin' }),
    item(day.id, { place: place('Alfama', 38.71, -9.13) }),
  ];
  return makeTrip({
    title: 'Lissabon im Mai',
    startDate: '2026-05-01',
    endDate: '2026-05-01',
    sections: [list, day],
    reservations: [
      {
        id: 'r1',
        type: 'lodging',
        title: 'Hotel Baixa',
        confirmationCode: '',
        startAt: '2026-05-01T15:00',
        endAt: '2026-05-02T11:00',
        place: null,
        details: {},
        cost: 200,
        costSplit: null,
        notes: '',
        createdAt: '',
      },
    ],
  });
}

function renderTrip(
  trip: TripDetail,
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  route?: (url: string) => Response,
) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/config')
      return json({
        placesProvider: 'mock',
        mapsApiKey: null,
        mapId: null,
        registrationOpen: false,
        setupTokenRequired: false,
        photos: null,
      });
    if (url.includes('/recommendations') || url === '/api/saved-places') return json([]);
    if (url.includes('/route')) return route ? route(url) : json({ sectionId: '', mode: 'DRIVE', segments: [] });
    if (url.endsWith('/activity')) return json({ tracks: [], visits: [] });
    return handler(url, init);
  });
  vi.stubGlobal('fetch', fetchMock);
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
  return { client, fetchMock };
}

describe('TripPage', () => {
  beforeEach(() => {
    // jsdom has no layout; the planner only needs these to exist.
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders the Wanderlog-style planner: header, reservations, days with numbered places and the lodging', async () => {
    const trip = buildTrip();
    renderTrip(trip, () => json(trip));
    expect(screen.getByDisplayValue('Lissabon im Mai')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Reservierungen und Anhänge' })).toBeInTheDocument();
    const day = screen.getByRole('region', { name: /Tag 1, Freitag, 1\. Mai/ });
    expect(within(day).getByText('Castelo de São Jorge')).toBeInTheDocument();
    expect(within(day).getByRole('button', { name: 'Castelo de São Jorge verschieben' })).toHaveTextContent('1');
    expect(within(day).getByRole('button', { name: 'Alfama verschieben' })).toHaveTextContent('2');
    // The hotel shows up in the day it is checked into.
    expect(within(day).getByText('Check-in 15:00')).toBeInTheDocument();
    expect(await screen.findByText('Karte nicht verfügbar')).toBeInTheDocument();
    // The plan scrolls on its own and holds its absolutely positioned bits (the legs' sr-only status texts):
    // unpositioned, they hung off the page at their place in the list and made the whole page scroll.
    expect(screen.getByRole('main')).toHaveClass('relative', 'overflow-y-auto');
  });

  it('drops the planning aids once the trip is over: Entdecken, Merkliste and empty lists', async () => {
    const upcoming = buildTrip();
    renderTrip(upcoming, () => json(upcoming));
    expect(screen.getByRole('heading', { name: 'Entdecken' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Orte zum Besuchen' })).toBeInTheDocument();
    cleanup();

    // The day after the last one.
    vi.setSystemTime(new Date('2026-05-02T08:00:00'));
    const past = buildTrip();
    const ideas = section({ type: 'list', title: 'Noch offen' });
    ideas.items = [item(ideas.id, { place: place('Sintra', 38.8, -9.39) })];
    past.sections = [past.sections[0]!, ideas, ...past.sections.slice(1)];
    renderTrip(past, () => json(past));
    expect(screen.getByRole('heading', { name: 'Reservierungen und Anhänge' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Entdecken' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Aus deiner Merkliste' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Orte zum Besuchen' })).not.toBeInTheDocument();
    // A list that still holds something stays reachable.
    expect(screen.getByRole('region', { name: 'Noch offen' })).toBeInTheDocument();
  });

  it('shows day totals only for legs that still exist', async () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const [a, b] = day.items;
    const { client } = renderTrip(
      trip,
      () => json(trip),
      () =>
        json({
          sectionId: day.id,
          mode: 'DRIVE',
          segments: [
            {
              fromItemId: a!.id,
              toItemId: b!.id,
              mode: 'DRIVE',
              durationSeconds: 1080,
              distanceMeters: 2300,
              polyline: null,
              estimated: false,
              fallbackMode: null,
              manual: false,
              track: null,
              transit: null,
              lineChoice: null,
            },
          ],
        }),
    );
    const region = screen.getByRole('region', { name: /Tag 1/ });
    expect(await within(region).findByText(/2 Orte · 18 Min\. auto · 2,3 km/)).toBeInTheDocument();

    // One place moves away: a single place has no route, and the old total must not linger.
    act(() => client.setQueryData(keys.trip(trip.id), { ...trip, sections: [trip.sections[0]!, { ...day, items: [a!] }] }));
    expect(await within(region).findByText('1 Ort')).toBeInTheDocument();
    expect(within(region).queryByText(/18 Min/)).not.toBeInTheDocument();
  });

  it('saves a travel time entered for a leg and counts it in the day total', async () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const [a, b] = day.items;
    const routeUrls: string[] = [];
    const segment = (url: string) => {
      const minutes = /[?&]minutes=(\d+)/.exec(decodeURIComponent(url))?.[1];
      return {
        fromItemId: a!.id,
        toItemId: b!.id,
        mode: 'DRIVE',
        durationSeconds: minutes ? Number(minutes) * 60 : 1080,
        distanceMeters: 2300,
        polyline: null,
        estimated: false,
        fallbackMode: null,
        manual: !!minutes,
      };
    };
    const timed = { ...a!, legMinutes: 135, legMinutesTo: b!.id, legMinutesMode: 'DRIVE' as const };
    const saved = { ...trip, sections: [trip.sections[0]!, { ...day, items: [timed, b!] }] };
    const { fetchMock } = renderTrip(
      trip,
      (_url, init) => (init?.method === 'PATCH' ? json({ trip: saved }) : json(trip)),
      (url) => {
        routeUrls.push(url);
        return json({ sectionId: day.id, mode: 'DRIVE', segments: [segment(url)] });
      },
    );
    const region = screen.getByRole('region', { name: /Tag 1/ });
    const user = userEvent.setup();
    await user.click(await within(region).findByRole('button', { name: 'Fahrzeit 18 Min. ändern' }));
    await user.type(within(region).getByRole('textbox', { name: 'Fahrzeit Castelo de São Jorge → Alfama' }), '2:15{Enter}');

    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')!;
    expect(patch[0]).toBe(`/api/trips/${trip.id}/items/${a!.id}`);
    // The leg as this tab shows it, which the time stays bound to.
    expect(JSON.parse(String(patch[1]!.body))).toEqual({ legMinutes: 135, legMinutesTo: b!.id, legMinutesMode: 'DRIVE' });
    // Shown at once, then counted once the day's legs come back with it.
    expect(within(region).getByText('manuell')).toBeInTheDocument();
    expect(await within(region).findByText(/2 Orte · 2 Std\. 15 Min\. auto · 2,3 km/)).toBeInTheDocument();
    expect(decodeURIComponent(routeUrls.at(-1)!)).toContain('minutes=135,');
  });

  describe('legs to and from the lodging', () => {
    /** The hotel of the nights before and after the day, with a place: the day starts and ends there. */
    const withHotel = (trip: TripDetail): TripDetail => ({
      ...trip,
      reservations: [
        {
          ...trip.reservations[0]!,
          startAt: '2026-04-30T15:00',
          endAt: '2026-05-02T11:00',
          place: place('Hotel Baixa', 38.7105, -9.1376),
        },
      ],
    });
    const timing = { polyline: null, estimated: false, fallbackMode: null };
    /** Answers like the server: with the lodging legs the request names, their modes and times as asked. */
    const answer = (trip: TripDetail) => (url: string) => {
      const day = trip.sections[1]!;
      const [a, b] = day.items;
      const params = new URL(url, 'http://x').searchParams;
      const minutes = Number(params.get('startMinutes')) || null;
      const mode = params.get('startMode') || 'DRIVE';
      return json({
        sectionId: day.id,
        mode: 'DRIVE',
        segments: [
          {
            fromItemId: a!.id,
            toItemId: b!.id,
            mode: 'DRIVE',
            durationSeconds: 1080,
            distanceMeters: 2300,
            ...timing,
            manual: false,
            track: null,
            transit: null,
            lineChoice: null,
          },
        ],
        start: params.get('startLodging')
          ? {
              from: { type: 'lodging', id: params.get('startLodging') },
              to: { type: 'place', id: a!.id },
              mode,
              durationSeconds: minutes ? minutes * 60 : 600,
              distanceMeters: 1000,
              ...timing,
              manual: !!minutes,
            }
          : null,
        end: params.get('endLodging')
          ? {
              from: { type: 'place', id: b!.id },
              to: { type: 'lodging', id: params.get('endLodging') },
              mode: 'DRIVE',
              durationSeconds: 300,
              distanceMeters: 700,
              ...timing,
              manual: false,
              track: null,
              transit: null,
              lineChoice: null,
            }
          : null,
      });
    };

    it('shows the way from the lodging above the first place and back below the last, counted in the day', async () => {
      const trip = withHotel(buildTrip());
      const routeUrls: string[] = [];
      renderTrip(
        trip,
        () => json(trip),
        (url) => {
          routeUrls.push(url);
          return answer(trip)(url);
        },
      );
      const region = screen.getByRole('region', { name: /Tag 1/ });
      const from = await within(region).findByText('von Hotel Baixa');
      const back = within(region).getByText('zurück zu Hotel Baixa');
      const castle = within(region).getByText('Castelo de São Jorge');
      const alfama = within(region).getByText('Alfama');
      expect(from.compareDocumentPosition(castle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(alfama.compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // 18 + 10 + 5 minutes, 2.3 + 1 + 0.7 km.
      expect(within(region).getByText(/2 Orte · 33 Min\. auto · 4 km/)).toBeInTheDocument();
      expect(
        within(region).getByRole('link', { name: 'Strecke Hotel Baixa → Castelo de São Jorge in Google Maps öffnen' }),
      ).toBeInTheDocument();
      expect(decodeURIComponent(routeUrls.at(-1)!)).toMatch(
        /startLodging=r1&endLodging=r1&startMode=&startMinutes=&endMode=&endMinutes=$/,
      );
    });

    it('optimizes from the lodging: every place may move, and the server picks the fixed start', async () => {
      const menuItems = async (trip: TripDetail, handler: Parameters<typeof renderTrip>[1] = () => json(trip)) => {
        const rendered = renderTrip(trip, handler, answer(trip));
        const region = screen.getAllByRole('region', { name: /Tag 1/ }).at(-1)!;
        await userEvent.setup().click(within(region).getByRole('button', { name: 'Abschnitt-Optionen' }));
        return {
          ...rendered,
          optimize: screen.getByRole('menuitem', { name: 'Route optimieren' }),
          keepLast: screen.getByRole('menuitem', { name: 'Optimieren, letzten Ort behalten' }),
        };
      };
      // Without a lodging to start from, the first of two places stays first: nothing to reorder.
      const plain = await menuItems(buildTrip());
      expect(plain.optimize).toBeDisabled();
      await userEvent.setup().keyboard('{Escape}');

      const trip = withHotel(buildTrip());
      const { optimize, keepLast, fetchMock } = await menuItems(trip, (url) =>
        url.endsWith('/optimize') ? json({ trip }) : json(trip),
      );
      expect(optimize).toBeEnabled();
      // Keeping the last place leaves one place to move.
      expect(keepLast).toBeDisabled();
      await userEvent.setup().click(optimize);
      await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/optimize'))).toBe(true));
      const [url, init] = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/optimize'))!;
      expect(url).toBe(`/api/trips/${trip.id}/sections/${trip.sections[1]!.id}/optimize`);
      expect(JSON.parse(String(init!.body))).toEqual({ fixEnd: false });
    });

    it('resets a time entered for the way from the lodging to the route’s', async () => {
      const base = withHotel(buildTrip());
      const day = base.sections[1]!;
      const castle = day.items[0]!;
      const timed = {
        ...day.startLeg,
        legMinutes: 25,
        legMinutesFrom: 'r1',
        legMinutesTo: castle.id,
        legMinutesMode: 'DRIVE' as const,
      };
      const trip = { ...base, sections: [base.sections[0]!, { ...day, startLeg: timed }] };
      const { fetchMock } = renderTrip(
        trip,
        (_url, init) => (init?.method === 'PATCH' ? json({ trip: base }) : json(trip)),
        answer(trip),
      );
      const region = screen.getByRole('region', { name: /Tag 1/ });
      expect(await within(region).findByText('manuell')).toBeInTheDocument();
      await userEvent.setup().click(within(region).getByRole('button', { name: 'Automatische Fahrzeit verwenden' }));
      const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')!;
      expect(patch[0]).toBe(`/api/trips/${trip.id}/sections/${day.id}`);
      expect(JSON.parse(String(patch[1]!.body))).toEqual({ startLeg: { legMinutes: null } });
      // Gone at once; the route's time comes with the next answer.
      expect(within(region).queryByText('manuell')).not.toBeInTheDocument();
      expect(await within(region).findByRole('button', { name: 'Fahrzeit 10 Min. ändern' })).toBeInTheDocument();
    });

    it('shows the way from one lodging to the next on a day of moving on without places', async () => {
      const base = buildTrip();
      const day = { ...base.sections[1]!, items: [] };
      const hotel = base.reservations[0]!;
      const trip: TripDetail = {
        ...base,
        sections: [base.sections[0]!, day],
        reservations: [
          {
            ...hotel,
            id: 'tokyo',
            title: 'Hotel Tokio',
            startAt: '2026-04-28T17:30',
            endAt: '2026-05-01T10:00',
            place: place('Tokio', 35.68, 139.77),
          },
          {
            ...hotel,
            id: 'kyoto',
            title: 'Ryokan Kyoto',
            startAt: '2026-05-01T17:00',
            endAt: '2026-05-04T11:00',
            place: place('Kyoto', 34.99, 135.76),
          },
        ],
      };
      const moving = {
        from: { type: 'lodging', id: 'tokyo' },
        to: { type: 'lodging', id: 'kyoto' },
        mode: 'DRIVE',
        durationSeconds: 8100,
        distanceMeters: 450_000,
        ...timing,
        fallbackMode: null,
        manual: false,
        track: null,
        transit: null,
        lineChoice: null,
      };
      renderTrip(
        trip,
        () => json(trip),
        () => json({ sectionId: day.id, mode: 'DRIVE', segments: [], start: null, end: moving }),
      );
      const region = screen.getByRole('region', { name: /Tag 1/ });
      const leg = await within(region).findByText('von Hotel Tokio zu Ryokan Kyoto');
      // Between the morning check-out and the afternoon check-in.
      expect(
        within(region).getByText('Check-out 10:00').compareDocumentPosition(leg) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        leg.compareDocumentPosition(within(region).getByText('Check-in 17:00')) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(within(region).getByText(/^2 Std\. 15 Min\. auto · 450 km$/)).toBeInTheDocument();
    });

    it('saves a time and a mode for the way from the lodging, bound to the leg it shows', async () => {
      const trip = withHotel(buildTrip());
      const day = trip.sections[1]!;
      const castle = day.items[0]!;
      const leg = { from: 'r1', to: castle.id };
      const saved = {
        ...trip,
        sections: [
          trip.sections[0]!,
          {
            ...day,
            startLeg: {
              ...day.startLeg,
              legMinutes: 25,
              legMinutesFrom: 'r1',
              legMinutesTo: castle.id,
              legMinutesMode: 'DRIVE' as const,
            },
          },
        ],
      };
      const { fetchMock } = renderTrip(
        trip,
        (_url, init) => (init?.method === 'PATCH' ? json({ trip: saved }) : json(trip)),
        answer(trip),
      );
      const region = screen.getByRole('region', { name: /Tag 1/ });
      const user = userEvent.setup();
      await user.click(await within(region).findByRole('button', { name: 'Fahrzeit 10 Min. ändern' }));
      await user.type(within(region).getByRole('textbox', { name: 'Fahrzeit Hotel Baixa → Castelo de São Jorge' }), '25{Enter}');
      const patches = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH');
      expect(patches()[0]![0]).toBe(`/api/trips/${trip.id}/sections/${day.id}`);
      expect(JSON.parse(String(patches()[0]![1]!.body))).toEqual({
        startLeg: { ...leg, legMinutes: 25, legMinutesMode: 'DRIVE' },
      });
      // Shown at once, then counted once the day's legs come back with it.
      expect(within(region).getByText('manuell')).toBeInTheDocument();
      expect(await within(region).findByText(/2 Orte · 48 Min\. auto · 4 km/)).toBeInTheDocument();

      const row = within(region).getByText('von Hotel Baixa').closest('div')!;
      await user.click(within(row).getByRole('button', { name: /Verkehrsmittel dieser Strecke/ }));
      await user.click(screen.getByRole('menuitemradio', { name: 'Zu Fuß' }));
      await waitFor(() => expect(patches()).toHaveLength(2));
      expect(JSON.parse(String(patches()[1]![1]!.body))).toEqual({ startLeg: { ...leg, legMode: 'WALK' } });
    });
  });

  it('keeps the planner when a background refetch fails', async () => {
    const trip = buildTrip();
    const { client } = renderTrip(trip, () => json({ error: 'internal', message: 'kaputt' }, 500));
    await act(() => client.invalidateQueries({ queryKey: keys.trip(trip.id) }));
    await waitFor(() => expect(client.getQueryState(keys.trip(trip.id))?.status).toBe('error'));
    expect(screen.getByDisplayValue('Lissabon im Mai')).toBeInTheDocument();
    expect(screen.queryByText(/konnte nicht geladen werden/)).not.toBeInTheDocument();
  });

  it('removes a place at once and offers to undo it', async () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const castelo = day.items[0]!;
    const without = { ...trip, sections: [trip.sections[0]!, { ...day, items: day.items.slice(1) }] };
    const { fetchMock } = renderTrip(trip, (url, init) => {
      if (init?.method === 'DELETE') return json({ trip: without });
      if (url.endsWith('/restore')) return json({ trip });
      return json(trip);
    });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Optionen für Castelo de São Jorge' }));
    await user.click(screen.getByRole('menuitem', { name: 'Entfernen' }));
    await waitFor(() => expect(screen.queryByText('Castelo de São Jorge')).not.toBeInTheDocument());
    // Focus goes to the next card instead of falling back to the page.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Alfama verschieben' })).toHaveFocus());

    await user.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    expect(await screen.findByText('Castelo de São Jorge')).toBeInTheDocument();
    const restore = fetchMock.mock.calls.find(([url]) => String(url).endsWith(`/items/${castelo.id}/restore`));
    expect(restore?.[1]).toMatchObject({ method: 'POST' });
  });

  it('keeps focus on the time chip after saving a time', async () => {
    const trip = buildTrip();
    const day = trip.sections[1]!;
    const castelo = day.items[0]!;
    const timed = {
      ...trip,
      sections: [trip.sections[0]!, { ...day, items: [{ ...castelo, startTime: '10:00', endTime: '11:00' }, day.items[1]!] }],
    };
    renderTrip(trip, (_url, init) => json(init?.method === 'PATCH' ? { trip: timed } : trip));
    const user = userEvent.setup();
    const region = screen.getByRole('region', { name: /Tag 1/ });
    await user.click(within(region).getAllByRole('button', { name: 'Zeit' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Uhrzeit für Castelo de São Jorge' });
    expect(within(dialog).getByLabelText('Von')).toHaveFocus();
    await user.type(within(dialog).getByLabelText('Von'), '10:00');
    await user.type(within(dialog).getByLabelText('Bis'), '11:00');
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    const chip = await within(region).findByRole('button', { name: '10:00–11:00' });
    await waitFor(() => expect(chip).toHaveFocus());
  });

  it('moves focus to "Neue Liste" when the only list is deleted', async () => {
    const trip = buildTrip();
    const withoutList = { ...trip, sections: [trip.sections[1]!] };
    renderTrip(trip, (_url, init) => json(init?.method === 'DELETE' ? { trip: withoutList } : trip));
    const user = userEvent.setup();
    const list = screen.getByRole('region', { name: 'Orte zum Besuchen' });
    await user.click(within(list).getByRole('button', { name: 'Abschnitt-Optionen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Liste löschen' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Orte zum Besuchen' })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: /Neue Liste/ })).toHaveFocus());
  });

  it('switches to the statistics and to the budget, which count the own part of a shared cost', async () => {
    const trip = buildTrip();
    trip.reservations[0]!.costSplit = { people: 2 };
    renderTrip(trip, () => json(trip));
    // The reservation keeps its whole cost and names the own part.
    expect(screen.getByText(/dein Anteil 100/)).toBeInTheDocument();
    const user = userEvent.setup();
    // The header toggle (the narrow layout's) and the left rail's entry lead to the same view.
    const statsToggle = screen.getAllByRole('button', { name: 'Statistik' }).find((b) => b.hasAttribute('aria-pressed'))!;
    await user.click(statsToggle);
    expect(statsToggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'Statistik' })).toBeInTheDocument();
    expect(screen.getByText('Ausgegeben (dein Anteil)').nextSibling).toHaveTextContent('100');

    const budgetToggle = screen.getAllByRole('button', { name: 'Budget' }).find((b) => b.hasAttribute('aria-pressed'))!;
    await user.click(budgetToggle);
    expect(statsToggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('heading', { name: 'Budget' })).toBeInTheDocument();
    expect(screen.getByText('Ausgegeben (dein Anteil)').nextSibling).toHaveTextContent('100');
    expect(screen.getByText(/Gesamt inkl\. Anteile anderer: 200/)).toBeInTheDocument();
    const line = screen.getByText('Hotel Baixa').closest('button')!;
    expect(line).toHaveTextContent('auf 2 Personen geteilt');
    expect(line).toHaveTextContent(/von 200/);
  });

  it('shows the steps and the distance on foot in the day, from the step counter where there is one', async () => {
    const trip = buildTrip();
    trip.dayMetrics = [
      {
        date: '2026-05-01',
        steps: 12345,
        distanceMeters: 8500,
        sleepStart: null,
        sleepEnd: null,
        sources: ['samsung'],
        typed: null,
      },
    ];
    renderTrip(trip, () => json(trip));
    const day = screen.getByRole('region', { name: /Tag 1, Freitag, 1\. Mai/ });
    const line = await within(day).findByText(/12\.345 Schritte/);
    expect(line).toHaveTextContent('12.345 Schritte · 8,5 km zu Fuß');
    expect(line).toHaveAttribute('title', 'Gemessen (Schrittzähler)');
  });

  it('opens a reservation from the day plan', async () => {
    const trip = buildTrip();
    renderTrip(trip, () => json(trip));
    await userEvent.setup().click(screen.getByText('Check-in 15:00'));
    expect(await screen.findByRole('dialog', { name: 'Unterkunft bearbeiten' })).toBeInTheDocument();
  });
});
