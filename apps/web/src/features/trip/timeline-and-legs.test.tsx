import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item, Reservation, RouteSegment, TripDetail } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { keys } from '../../lib/queries';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { dayLegs } from './dayLegs';
import { dayReservations, dayTimeline, type TimelineRow } from './dayReservations';
import { ReservationDialog } from './ReservationDialog';
import { TravelLeg } from './travel';
import { useDragOrder } from './useDragOrder';
import { TripUiProvider } from './TripUi';
import { useTripActions, type TripActions } from './useTripActions';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

const reservation = (overrides: Partial<Reservation>): Reservation => ({
  id: 'r',
  type: 'other',
  title: '',
  confirmationCode: '',
  startAt: null,
  endAt: null,
  place: null,
  details: {},
  cost: null,
  costSplit: null,
  notes: '',
  createdAt: '',
  ...overrides,
});

describe('day timeline', () => {
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  const breakfast = item(day.id, { startTime: '08:00' });
  const museum = item(day.id, { startTime: '14:00' });
  const note = item(day.id, { type: 'note', place: null, text: 'Tickets' });
  const trip = makeTrip({
    sections: [day],
    reservations: [
      reservation({ id: 'flight', type: 'flight', startAt: '2026-05-01T10:30' }),
      reservation({ id: 'dinner', type: 'restaurant', startAt: '2026-05-01T19:30' }),
      reservation({ id: 'hotel', type: 'lodging', startAt: '2026-04-30T15:00', endAt: '2026-05-03T11:00' }),
    ],
  });

  const label = (row: TimelineRow) =>
    row.kind === 'item' ? row.item.id : row.kind === 'reservation' ? row.entry.reservation.id : `leg:${row.side}`;

  it('puts reservations between the plan items by time, the night’s lodging on top', () => {
    const rows = dayTimeline([breakfast, museum, note], dayReservations(trip, '2026-05-01')).map(label);
    expect(rows).toEqual(['hotel', breakfast.id, 'flight', museum.id, note.id, 'dinner']);
  });

  it('places morning reservations before untimed items and later ones after them', () => {
    const a = item(day.id);
    const rows = dayTimeline([a], dayReservations(trip, '2026-05-01')).map((r) => (r.kind === 'item' ? 'item' : label(r)));
    expect(rows).toEqual(['hotel', 'flight', 'item', 'dinner']);
  });

  const lodging = (id: string) => ({ type: 'lodging' as const, id });
  const at = (id: string) => ({ type: 'place' as const, id });

  it('puts the legs from and to the lodgings right before the first place and right after the last', () => {
    // A note before the first place stays before the way there.
    const early = { ...note, startTime: '07:00' };
    const legs = { start: { from: lodging('hotel'), to: at(breakfast.id) }, end: { from: at(museum.id), to: lodging('hotel') } };
    const rows = dayTimeline([early, breakfast, museum], dayReservations(trip, '2026-05-01'), legs);
    expect(rows.map(label)).toEqual(['hotel', note.id, 'leg:start', breakfast.id, 'flight', museum.id, 'leg:end', 'dinner']);
  });

  describe('a day of moving on without places', () => {
    const move = { start: null, end: { from: lodging('tokyo'), to: lodging('kyoto') } };
    const moving = makeTrip({
      sections: [day],
      reservations: [
        reservation({ id: 'tokyo', type: 'lodging', startAt: '2026-04-28T17:30', endAt: '2026-05-01T10:00' }),
        reservation({ id: 'kyoto', type: 'lodging', startAt: '2026-05-01T17:00', endAt: '2026-05-04T11:00' }),
      ],
    });
    const timeline = (items: Item[], legs = move, trip = moving) =>
      dayTimeline(items, dayReservations(trip, '2026-05-01'), legs).map(label);
    const notes = { breakfast: { ...note, id: 'n8', startTime: '08:00' }, dinner: { ...note, id: 'n20', startTime: '20:00' } };

    it('has the move right before the check-in at the new lodging, whatever the notes’ times', () => {
      expect(timeline([])).toEqual(['tokyo', 'leg:end', 'kyoto']);
      expect(timeline([notes.breakfast, notes.dinner])).toEqual(['n8', 'tokyo', 'leg:end', 'kyoto', 'n20']);
      expect(timeline([notes.breakfast])).toEqual(['n8', 'tokyo', 'leg:end', 'kyoto']);
      expect(timeline([notes.dinner])).toEqual(['tokyo', 'leg:end', 'kyoto', 'n20']);
      // An untimed note counts as midday, the move still waits for the check-in.
      expect(timeline([note])).toEqual(['tokyo', note.id, 'leg:end', 'kyoto']);
    });

    it('has it right after the check-out when the new lodging was checked into before', () => {
      // Back from a night in Hakone to the Tokyo stay that goes on: no check-in today.
      const back = makeTrip({
        sections: [day],
        reservations: [
          reservation({ id: 'tokyo', type: 'lodging', startAt: '2026-04-28T17:30', endAt: '2026-05-08T10:00' }),
          reservation({ id: 'hakone', type: 'lodging', startAt: '2026-04-30T15:00', endAt: '2026-05-01T10:00' }),
        ],
      });
      const legs = { start: null, end: { from: lodging('hakone'), to: lodging('tokyo') } };
      expect(timeline([notes.breakfast, notes.dinner], legs, back)).toEqual(['tokyo', 'n8', 'hakone', 'leg:end', 'n20']);
    });
  });

  it('shows the night’s lodging where the day ends, also inside a longer stay', () => {
    const nested = makeTrip({
      sections: [day],
      reservations: [
        reservation({ id: 'tokyo', type: 'lodging', startAt: '2026-04-28T17:30', endAt: '2026-05-08T10:00' }),
        reservation({ id: 'hakone', type: 'lodging', startAt: '2026-05-01T15:00', endAt: '2026-05-03T10:00' }),
      ],
    });
    const stays = (date: string) =>
      dayReservations(nested, date).map((e) => `${e.moment}:${e.reservation.id}${e.time ? ` ${e.time}` : ''}`);
    expect(stays('2026-04-30')).toEqual(['stay:tokyo']);
    // Check-in at Hakone: no "Übernachtung" in Tokyo that night.
    expect(stays('2026-05-01')).toEqual(['start:hakone 15:00']);
    expect(stays('2026-05-02')).toEqual(['stay:hakone']);
    expect(stays('2026-05-03')).toEqual(['stay:tokyo', 'end:hakone 10:00']);
  });
});

describe('dayLegs', () => {
  const day = section({ type: 'day', date: '2026-05-01', title: '' });
  const castle = item(day.id, { place: place('Castelo') });
  const alfama = item(day.id, { place: place('Alfama', 38.712, -9.13) });
  const hotel = (startAt: string, endAt: string) =>
    reservation({ id: 'baixa', type: 'lodging', title: 'Hotel Baixa', startAt, endAt, place: place('Baixa', 38.7105, -9.1376) });
  const labels = (reservations: Reservation[], items = [castle, alfama]) => {
    const legs = dayLegs(makeTrip({ reservations }), day, items, undefined);
    return [legs.start?.label ?? null, legs.end?.label ?? null];
  };

  it('names the ways from and to the lodgings: from, back to, to the new one, or from one to the next', () => {
    // Arrival: no way from a lodging, the way to it is not "back".
    expect(labels([hotel('2026-05-01T15:00', '2026-05-03T11:00')])).toEqual([null, 'zu Hotel Baixa']);
    expect(labels([hotel('2026-04-30T15:00', '2026-05-03T11:00')])).toEqual(['von Hotel Baixa', 'zurück zu Hotel Baixa']);
    const tokyo = reservation({
      id: 'tokyo',
      type: 'lodging',
      title: 'Hotel Tokio',
      startAt: '2026-04-28T17:30',
      endAt: '2026-05-01T10:00',
      place: place('Tokio', 35.68, 139.77),
    });
    const kyoto = reservation({
      id: 'kyoto',
      type: 'lodging',
      title: 'Ryokan Kyoto',
      startAt: '2026-05-01T17:00',
      endAt: '2026-05-04T11:00',
      place: place('Kyoto', 34.99, 135.76),
    });
    expect(labels([tokyo, kyoto])).toEqual(['von Hotel Tokio', 'zu Ryokan Kyoto']);
    expect(labels([tokyo, kyoto], [])).toEqual([null, 'von Hotel Tokio zu Ryokan Kyoto']);
  });

  it('takes the route’s answer only for the same ends, and adds up what it has', () => {
    const trip = makeTrip({ reservations: [hotel('2026-04-30T15:00', '2026-05-03T11:00')] });
    const timing = {
      mode: 'DRIVE' as const,
      durationSeconds: 600,
      distanceMeters: 1000,
      polyline: null,
      estimated: false,
      fallbackMode: null,
      manual: false,
      track: null,
      transit: null,
      lineChoice: null,
    };
    const route = {
      sectionId: day.id,
      mode: 'DRIVE' as const,
      segments: [{ ...timing, fromItemId: castle.id, toItemId: alfama.id }],
      start: { ...timing, from: { type: 'lodging' as const, id: 'baixa' }, to: { type: 'place' as const, id: castle.id } },
      end: null,
    };
    const shown = dayLegs(trip, day, [castle, alfama], route);
    expect(shown.start?.segment).toBe(route.start);
    expect(shown.end).toMatchObject({ label: 'zurück zu Hotel Baixa', segment: null });
    expect(shown.all).toEqual([route.start, route.segments[0]]);
    // Dragged into another order: the answer's start leads to another first place.
    const dragged = dayLegs(trip, day, [alfama, castle], route);
    expect(dragged.start).toMatchObject({ segment: null });
    expect(dragged.all).toEqual([]);
  });
});

describe('TravelLeg', () => {
  const segment: RouteSegment = {
    fromItemId: 'a',
    toItemId: 'b',
    mode: 'DRIVE',
    durationSeconds: 600,
    distanceMeters: 4000,
    polyline: null,
    estimated: false,
    fallbackMode: null,
    manual: false,
    track: null,
    transit: null,
    lineChoice: null,
  };

  type LegProps = Partial<ComponentProps<typeof TravelLeg>>;
  const leg = (props: LegProps = {}) => (
    <TravelLeg
      segment={segment}
      from={place('Tokio')}
      to={place('Kyoto')}
      dayMode="DRIVE"
      legMode={null}
      legMinutes={null}
      onChangeMode={vi.fn()}
      onChangeMinutes={vi.fn()}
      {...props}
    />
  );

  it('offers the travel mode of this leg as radio items and reports the choice', async () => {
    const onChangeMode = vi.fn();
    render(leg({ onChangeMode }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Verkehrsmittel dieser Strecke/ }));
    expect(screen.getByRole('menuitemradio', { name: /Wie der Tag/ })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('menuitemradio', { name: 'Zu Fuß' }));
    expect(onChangeMode).toHaveBeenCalledWith('WALK');
    expect(screen.getByRole('button', { name: /Verkehrsmittel dieser Strecke/ })).toHaveFocus();
  });

  it('says when the car route stands in for a transit leg without a connection', () => {
    const fallback: RouteSegment = { ...segment, mode: 'TRANSIT', polyline: 'abc', fallbackMode: 'DRIVE' };
    const { rerender } = render(leg({ segment: fallback, dayMode: 'TRANSIT' }));
    // The reason in short on the card, in full on hover.
    expect(screen.getByTitle('Auto-Route – keine ÖPNV-Verbindung gefunden')).toHaveTextContent('Auto-Route (kein ÖPNV)');
    expect(screen.getByRole('button', { name: 'Fahrzeit 10 Min. ändern' })).toBeInTheDocument();
    expect(screen.getByText('4 km')).toBeInTheDocument();

    // A leg on its own route says nothing, nor does the old answer while another mode is loading.
    rerender(leg({ segment: { ...segment, mode: 'TRANSIT' }, dayMode: 'TRANSIT' }));
    expect(screen.queryByText(/Auto-Route/)).not.toBeInTheDocument();
    rerender(leg({ segment: fallback, dayMode: 'TRANSIT', legMode: 'WALK' }));
    expect(screen.queryByText(/Auto-Route/)).not.toBeInTheDocument();
  });

  it('keeps a choice of lines in sight while the leg has no rail connection, to undo it', async () => {
    const setLegLines = vi.fn(async () => undefined);
    const way = { fromId: 'a', toId: 'b', track: null, timeZone: null, actions: { setLegLines } as unknown as TripActions };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <TripUiProvider>{leg({ segment: { ...segment, lineChoice: ['g'] }, way })}</TripUiProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/Linien gewählt, gerade ohne Bahnverbindung/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Linienwahl aufheben' }));
    expect(setLegLines).toHaveBeenCalledWith('a', 'b', null);
  });

  it('opens exactly this leg in Google Maps, in the mode it shows', () => {
    const from = { ...place('Tokio', 35.68, 139.77), placeId: 'ChIJtokyo' };
    const to = { ...place('Kyoto', 34.99, 135.76), placeId: 'ChIJkyoto' };
    const { rerender } = render(leg({ from, to, dayMode: 'TRANSIT', segment: { ...segment, mode: 'TRANSIT' } }));
    const link = () => screen.getByRole('link', { name: 'Strecke Tokio → Kyoto in Google Maps öffnen' });
    expect(link()).toHaveAttribute('target', '_blank');
    expect(link()).toHaveAttribute('rel', 'noopener noreferrer');
    const params = () => Object.fromEntries(new URL(link().getAttribute('href')!).searchParams);
    expect(params()).toEqual({
      api: '1',
      origin: '35.68,139.77',
      origin_place_id: 'ChIJtokyo',
      destination: '34.99,135.76',
      destination_place_id: 'ChIJkyoto',
      travelmode: 'transit',
    });
    rerender(leg({ from, to, dayMode: 'TRANSIT', legMode: 'WALK' }));
    expect(params().travelmode).toBe('walking');
    rerender(leg({ from, to, dayMode: 'BICYCLE' }));
    expect(params().travelmode).toBe('bicycling');
    rerender(leg({ from, to }));
    expect(params().travelmode).toBe('driving');
  });

  it('takes a travel time as h:mm or minutes; Enter saves, focus returns and the value is announced', async () => {
    const onChangeMinutes = vi.fn();
    render(leg({ onChangeMinutes }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Fahrzeit 10 Min. ändern' }));
    const input = screen.getByRole('textbox', { name: 'Fahrzeit Tokio → Kyoto' });
    expect(input).toHaveFocus();
    expect(input).toHaveValue('');
    expect(input).toHaveAccessibleDescription(/Minuten oder Std\.:Min\./);

    await user.type(input, 'zwei Stunden{Enter}');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(/Bitte Minuten \(135\) oder Std\.:Min\. \(2:15\)/);
    expect(screen.getByRole('status')).toHaveTextContent('Bitte Minuten (135) oder Std.:Min. (2:15) eingeben');
    expect(onChangeMinutes).not.toHaveBeenCalled();

    // Leaving the field with something unreadable keeps it open with the error instead of dropping it.
    await user.tab();
    expect(screen.getByRole('textbox', { name: 'Fahrzeit Tokio → Kyoto' })).toHaveValue('zwei Stunden');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(onChangeMinutes).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, '2 hr 15 min{Enter}');
    expect(onChangeMinutes).toHaveBeenCalledWith(135);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Fahrzeit .* ändern$/ })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Fahrzeit 2 Std. 15 Min. gespeichert');

    // The keyboard alone: Enter on the time opens the field again.
    await user.keyboard('{Enter}');
    await user.type(screen.getByRole('textbox'), '45{Enter}');
    expect(onChangeMinutes).toHaveBeenLastCalledWith(45);
  });

  it('cancels with Escape without saving', async () => {
    const onChangeMinutes = vi.fn();
    render(leg({ onChangeMinutes }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Fahrzeit 10 Min. ändern' }));
    await user.type(screen.getByRole('textbox'), '90{Escape}');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fahrzeit 10 Min. ändern' })).toHaveFocus();
    expect(onChangeMinutes).not.toHaveBeenCalled();
  });

  it('marks a time entered by hand and resets it to the automatic one', async () => {
    const onChangeMinutes = vi.fn();
    const estimated: RouteSegment = { ...segment, estimated: true, durationSeconds: 21_600 };
    const { rerender } = render(leg({ segment: estimated, legMinutes: 135, onChangeMinutes }));
    // The time entered is no estimate; the distance still is.
    const time = screen.getByRole('button', { name: 'Fahrzeit 2 Std. 15 Min. (manuell) ändern' });
    expect(time).toHaveTextContent(/^2 Std\. 15 Min\.$/);
    expect(screen.getByText('manuell')).toBeInTheDocument();
    expect(screen.getByText(/ca\. 4 km/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /hier eintragen/ })).not.toBeInTheDocument();

    // Editing starts from the time entered.
    const user = userEvent.setup();
    await user.click(time);
    expect(screen.getByRole('textbox')).toHaveValue('2:15');
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Automatische Fahrzeit verwenden' }));
    expect(onChangeMinutes).toHaveBeenCalledWith(null);
    expect(screen.getByRole('status')).toHaveTextContent('Fahrzeit wieder automatisch');
    // The old answer (still the manual time) shows dimmed until the route's comes.
    rerender(
      leg({
        segment: { ...estimated, manual: true, track: null, transit: null, lineChoice: null, durationSeconds: 8100 },
        legMinutes: null,
        onChangeMinutes,
      }),
    );
    expect(screen.queryByText('manuell')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Fahrzeit .* ändern$/ })).toHaveFocus();

    // An empty field goes back to the automatic time as well.
    rerender(leg({ segment: estimated, legMinutes: 135, onChangeMinutes }));
    await user.click(screen.getByRole('button', { name: /^Fahrzeit .* ändern$/ }));
    await user.clear(screen.getByRole('textbox'));
    await user.keyboard('{Enter}');
    expect(onChangeMinutes).toHaveBeenLastCalledWith(null);
  });

  it('points to Google Maps where Google had no time of its own', async () => {
    const fallback: RouteSegment = { ...segment, mode: 'TRANSIT', fallbackMode: 'DRIVE', durationSeconds: 21_600 };
    const onChangeMinutes = vi.fn();
    const { rerender } = render(leg({ segment: fallback, dayMode: 'TRANSIT', onChangeMinutes }));
    expect(screen.getByText(/Keine ÖPNV-Zeit von Google\. Zeit in Google Maps nachsehen und/)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Fahrzeit Tokio → Kyoto hier eintragen' }));
    await user.type(screen.getByRole('textbox', { name: 'Fahrzeit Tokio → Kyoto' }), '2:15{Enter}');
    expect(onChangeMinutes).toHaveBeenCalledWith(135);

    rerender(leg({ segment: fallback, dayMode: 'TRANSIT', legMinutes: 135, onChangeMinutes }));
    expect(screen.queryByText(/Keine ÖPNV-Zeit/)).not.toBeInTheDocument();
    rerender(leg({ segment: { ...segment, estimated: true } }));
    expect(screen.getByText(/Nur geschätzt\./)).toBeInTheDocument();
    rerender(leg());
    expect(screen.queryByText(/nachsehen/)).not.toBeInTheDocument();
  });

  it('labels a leg over 1000 km without a route as a flight estimate', () => {
    const doha = place('Doha', 25.27, 51.61);
    const narita = place('Narita', 35.77, 140.39);
    const flight: RouteSegment = { ...segment, mode: 'TRANSIT', estimated: true, durationSeconds: 44_500 };
    const { rerender } = render(leg({ segment: flight, dayMode: 'TRANSIT', from: doha, to: narita }));
    expect(screen.getByTitle(/als Flug geschätzt/)).toHaveTextContent('Flug (geschätzt)');
    expect(screen.getByRole('button', { name: 'Fahrzeit ca. 12 Std. 22 Min. ändern' })).toBeInTheDocument();
    expect(screen.getByText(/Als Flug geschätzt\./)).toBeInTheDocument();
    // A time entered by hand wins: no flight label, and the distance is the great circle.
    rerender(leg({ segment: { ...flight, manual: true }, dayMode: 'TRANSIT', from: doha, to: narita, legMinutes: 600 }));
    expect(screen.queryByText('Flug (geschätzt)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fahrzeit 10 Std. (manuell) ändern' })).toBeInTheDocument();
    expect(screen.getByText('Luftlinie 4 km')).toBeInTheDocument();
    // Close by, an estimate is a straight line, not a flight.
    rerender(leg({ segment: flight, dayMode: 'TRANSIT' }));
    expect(screen.queryByText('Flug (geschätzt)')).not.toBeInTheDocument();
  });

  it('announces every refused entry and lets the mouse discard it', async () => {
    const onChangeMinutes = vi.fn();
    render(leg({ onChangeMinutes }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Fahrzeit 10 Min. ändern' }));
    await user.type(screen.getByRole('textbox'), 'bald{Enter}');
    const first = screen.getByRole('status').textContent;
    await user.keyboard('{Enter}');
    const second = screen.getByRole('status').textContent;
    expect(first).toMatch(/^Bitte Minuten/);
    expect(second).not.toBe(first);
    expect(second!.trim()).toBe(first!.trim());

    // The field stays open on blur with something unreadable; × throws the entry away.
    await user.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fahrzeit 10 Min. ändern' })).toHaveFocus();
    // Also with something valid typed: discarding never saves it.
    await user.click(screen.getByRole('button', { name: 'Fahrzeit 10 Min. ändern' }));
    await user.type(screen.getByRole('textbox'), '2:15');
    await user.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    expect(onChangeMinutes).not.toHaveBeenCalled();
  });
});

describe('ReservationDialog', () => {
  it('keeps an existing reservation without a date undated', async () => {
    const trip = makeTrip();
    const existing = reservation({ id: 'car', type: 'rental_car', title: 'Sixt' });
    const fetchMock = vi.fn(async () => json({ trip }));
    vi.stubGlobal('fetch', fetchMock);
    const actions = {
      mutate: vi.fn(async (call: () => Promise<unknown>) => {
        await call();
        return { trip };
      }),
    } as unknown as TripActions;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <ReservationDialog trip={trip} actions={actions} reservation={existing} type="rental_car" onClose={vi.fn()} />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText('Abholung')).toHaveValue('');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.startAt).toBeNull();
  });
});

describe('a failed drop', () => {
  it('rolls the cache back and hands the order back to it', async () => {
    const list = section({ type: 'list' });
    const day = section({ type: 'day', date: '2026-05-01', title: '' });
    const a = item(list.id);
    list.items = [a];
    const trip = makeTrip({ sections: [list, day] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'conflict', message: 'veraltet' }, 409)),
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(keys.trip(trip.id), trip);
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );
    const { result } = renderHook(
      () => {
        const actions = useTripActions(trip.id);
        const cached = client.getQueryData<TripDetail>(keys.trip(trip.id))!;
        return { drag: useDragOrder(cached, actions.applyOrder), cached };
      },
      { wrapper },
    );

    act(() => result.current.drag.start(a.id));
    await act(async () => {
      result.current.drag.drop({ [list.id]: [], [day.id]: [a.id] });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(result.current.drag.containers).toEqual({ [list.id]: [a.id], [day.id]: [] }));
    expect(client.getQueryData<TripDetail>(keys.trip(trip.id))!.sections[0]!.items.map((i) => i.id)).toEqual([a.id]);
  });
});
