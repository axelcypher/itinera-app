import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CreatedApiToken,
  Item,
  PublicTrip,
  SectionRoute,
  ShareLinkResult,
  TripDetail,
  TripActivity,
  TripMutationResult,
  TripSummary,
  VisitedPlaces,
} from '@itinera/shared';
import { Client, createTestApp, type TestApp } from './helpers';

describe('stops at a lodging', () => {
  let t: TestApp;
  let client: Client;
  let trip: TripDetail;
  // Lisbon, 1–3 May; the hotel in the Baixa from the first evening to the last morning.
  let hotel: string;
  const DAY = '2026-05-02';

  const day = (date = DAY, from: TripDetail = trip) => from.sections.find((s) => s.date === date)!;
  const items = (from: TripDetail, date = DAY) => day(date, from).items;
  const fetchTrip = async () => (await client.get(`/api/trips/${trip.id}`)).json() as TripDetail;
  const itemOf = async (id: string) =>
    (await fetchTrip()).sections.flatMap((s) => s.items).find((i) => i.id === id) as Item | undefined;
  const addLodging = async (body: object) =>
    ((await client.post(`/api/trips/${trip.id}/reservations`, { type: 'lodging', ...body })).json() as TripMutationResult).id!;
  const addPlace = async (placeId: string, date = DAY) =>
    (
      (
        await client.post(`/api/trips/${trip.id}/sections/${day(date).id}/items`, { type: 'place', placeId })
      ).json() as TripMutationResult
    ).id!;
  const addStop = (body: object = {}, sectionId = day().id) =>
    client.post(`/api/trips/${trip.id}/sections/${sectionId}/items`, { type: 'lodgingStop', reservationId: hotel, ...body });
  const stopId = async (body: object = {}) => {
    const response = await addStop(body);
    expect(response.statusCode, response.body).toBe(201);
    return (response.json() as TripMutationResult).id!;
  };

  beforeEach(async () => {
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' });
    client = await new Client(t.app).register();
    trip = await client.createTrip();
    hotel = await addLodging({
      title: 'Hotel Baixa',
      placeId: 'mock_hotel_baixa',
      startAt: '2026-05-01T15:00',
      endAt: '2026-05-03T11:00',
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    return t.close();
  });

  it('adds a stop with the lodging’s place, which the legs run through like a place', async () => {
    const castle = await addPlace('mock_castelo');
    const stop = await stopId({ startTime: '14:00', endTime: '16:00', notes: 'Siesta' });
    const alfama = await addPlace('mock_alfama');
    const added = await fetchTrip();
    const hotelPlace = added.reservations.find((r) => r.id === hotel)!.place;
    expect(items(added).find((i) => i.id === stop)).toMatchObject({
      type: 'place',
      lodgingId: hotel,
      place: hotelPlace,
      startTime: '14:00',
      endTime: '16:00',
      notes: 'Siesta',
      placeKind: 'normal',
    });

    const route = (await client.get(`/api/trips/${trip.id}/sections/${day().id}/route`)).json() as SectionRoute;
    expect(route.segments.map((s) => [s.fromItemId, s.toItemId])).toEqual([
      [castle, stop],
      [stop, alfama],
    ]);
    expect(route.start?.to.id).toBe(castle);
    expect(route.end?.from.id).toBe(alfama);
    // No station: the trip's places do not count it.
    const summaries = (await client.get('/api/trips')).json() as TripSummary[];
    expect(summaries.find((s) => s.id === trip.id)!.placeCount).toBe(2);
  });

  it('only stops on a day, at a lodging of this trip with a place', async () => {
    const list = trip.sections.find((s) => s.type === 'list')!;
    expect((await addStop({}, list.id)).statusCode).toBe(400);
    const restaurant = (
      (
        await client.post(`/api/trips/${trip.id}/reservations`, { type: 'restaurant', placeId: 'mock_park_bar' })
      ).json() as TripMutationResult
    ).id!;
    const notLodging = await addStop({ reservationId: restaurant });
    expect(notLodging.statusCode).toBe(404);
    expect(notLodging.json().message).toMatch(/Unterkunft/);
    const placeless = await addLodging({ title: 'Ohne Ort', startAt: '2026-05-02T15:00', endAt: '2026-05-03T10:00' });
    const noPlace = await addStop({ reservationId: placeless });
    expect(noPlace.statusCode).toBe(400);
    expect(noPlace.json().message).toBe('Die Unterkunft hat keinen Ort');
    const other = await client.createTrip();
    const elsewhere = await client.post(`/api/trips/${other.id}/sections/${day(DAY, other).id}/items`, {
      type: 'lodgingStop',
      reservationId: hotel,
    });
    expect(elsewhere.statusCode).toBe(404);
    expect((await addStop({ startTime: '16:00', endTime: '14:00' })).statusCode).toBe(400);
  });

  it('keeps a stop free of kinds, stars and restaurant marks, and out of the lists', async () => {
    const stop = await stopId();
    for (const patch of [{ placeKind: 'highlight' }, { rating: 4 }, { restaurant: true }, { foodRating: { taste: 5 } }]) {
      const response = await client.patch(`/api/trips/${trip.id}/items/${stop}`, patch);
      expect(response.statusCode, JSON.stringify(patch)).toBe(400);
      expect(response.json().message).toBe(
        'Ein Zwischenstopp in der Unterkunft hat keine Art, Bewertung oder Restaurant-Markierung',
      );
    }
    expect(
      (await client.patch(`/api/trips/${trip.id}/items/${stop}`, { startTime: '13:00', hiddenOnMap: true })).statusCode,
    ).toBe(200);

    const list = trip.sections.find((s) => s.type === 'list')!;
    const moved = await client.put(`/api/trips/${trip.id}/items/order`, {
      sections: [
        { sectionId: list.id, itemIds: [stop] },
        { sectionId: day().id, itemIds: [] },
      ],
    });
    expect(moved.statusCode).toBe(400);
    // To another day it may go.
    const nextDay = day('2026-05-03');
    const toDay = await client.put(`/api/trips/${trip.id}/items/order`, {
      sections: [
        { sectionId: nextDay.id, itemIds: [stop] },
        { sectionId: day().id, itemIds: [] },
      ],
    });
    expect(toDay.statusCode, toDay.body).toBe(200);
  });

  it('follows its lodging to another place, forgetting the legs chosen for the old one', async () => {
    const castle = await addPlace('mock_castelo');
    const stop = await stopId();
    const alfama = await addPlace('mock_alfama');
    await client.patch(`/api/trips/${trip.id}/items/${castle}`, {
      legMode: 'WALK',
      legTo: stop,
      legMinutes: 12,
      legMinutesTo: stop,
      legMinutesMode: 'WALK',
    });
    await client.patch(`/api/trips/${trip.id}/items/${stop}`, { legMode: 'TRANSIT', legTo: alfama });

    // The same hotel looked up again keeps everything.
    await client.patch(`/api/trips/${trip.id}/reservations/${hotel}`, { title: 'Hotel Baixa (neu)' });
    expect(await itemOf(castle)).toMatchObject({ legMode: 'WALK', legMinutes: 12 });

    await client.patch(`/api/trips/${trip.id}/reservations/${hotel}`, { placeId: 'mock_time_out_market' });
    const moved = await fetchTrip();
    expect(items(moved).find((i) => i.id === stop)!.place).toEqual(moved.reservations.find((r) => r.id === hotel)!.place);
    expect(items(moved).find((i) => i.id === castle)).toMatchObject({ legMode: null, legTo: null, legMinutes: null });
    expect(items(moved).find((i) => i.id === stop)).toMatchObject({ legMode: null, legTo: null });
  });

  it('forgets the leg chosen to the next lodging from a stop that ends a day of moving on, when its lodging moves', async () => {
    // From 2 May the night is at the Time Out Market's flat: the day ends there, coming from the stop at the hotel.
    const flat = await addLodging({ placeId: 'mock_time_out_market', startAt: '2026-05-02T18:00', endAt: '2026-05-03T11:00' });
    await addPlace('mock_castelo');
    const stop = await stopId();
    const leg = { from: stop, to: flat, legMode: 'WALK' };
    expect((await client.patch(`/api/trips/${trip.id}/sections/${day().id}`, { endLeg: leg })).statusCode).toBe(200);
    expect(day(DAY, await fetchTrip()).endLeg).toMatchObject({ legMode: 'WALK', legFrom: stop, legTo: flat });

    await client.patch(`/api/trips/${trip.id}/reservations/${hotel}`, { placeId: 'mock_lx_factory' });
    expect(day(DAY, await fetchTrip()).endLeg).toMatchObject({ legMode: null, legFrom: null, legTo: null });
  });

  it('stays as the place it was when its booking loses its place or goes', async () => {
    const stop = await stopId();
    const before = (await itemOf(stop))!.place;
    await client.patch(`/api/trips/${trip.id}/reservations/${hotel}`, { placeId: null });
    expect(await itemOf(stop)).toMatchObject({ lodgingId: null, place: before });

    hotel = await addLodging({ placeId: 'mock_hotel_baixa', startAt: '2026-05-01T15:00', endAt: '2026-05-03T11:00' });
    const second = await stopId();
    expect((await client.delete(`/api/trips/${trip.id}/reservations/${hotel}`)).statusCode).toBe(200);
    expect(await itemOf(second)).toMatchObject({ lodgingId: null, place: before });
  });

  it('lets a stop go as the place it was when its booking is no lodging any more, or its day is dropped', async () => {
    const stop = await stopId();
    await client.patch(`/api/trips/${trip.id}/reservations/${hotel}`, { type: 'other' });
    expect(await itemOf(stop)).toMatchObject({ lodgingId: null });

    hotel = await addLodging({ placeId: 'mock_hotel_baixa', startAt: '2026-05-01T15:00', endAt: '2026-05-03T11:00' });
    const dropped = await stopId();
    const castle = await addPlace('mock_castelo', '2026-05-01');
    // Down to 1 May: the items of the days dropped go to the first list, the stop on 2 May with them.
    const response = await client.patch(`/api/trips/${trip.id}`, { startDate: '2026-05-01', endDate: '2026-05-01' });
    expect(response.statusCode, response.body).toBe(200);
    const shortened = response.json() as TripMutationResult;
    const list = shortened.trip.sections.find((s) => s.type === 'list')!;
    expect(list.items.find((i) => i.id === dropped)).toMatchObject({ lodgingId: null });
    // The list keeps taking new orders.
    const ids = list.items.map((i) => i.id).reverse();
    const reordered = await client.put(`/api/trips/${trip.id}/items/order`, { sections: [{ sectionId: list.id, itemIds: ids }] });
    expect(reordered.statusCode, reordered.body).toBe(200);
    expect(items(shortened.trip, '2026-05-01').map((i) => i.id)).toEqual([castle]);
  });

  it('leaves a stay at the hotel to the lodging, though a stop there has its Google id', async () => {
    const stop = await stopId();
    const visit = {
      date: DAY,
      name: 'Hotel',
      lat: 38.7105,
      lng: -9.1376,
      placeId: 'mock_hotel_baixa',
      startAt: `${DAY}T14:00`,
      endAt: `${DAY}T16:00`,
    };
    const imported = await client.post(`/api/trips/${trip.id}/imports`, {
      source: 'timeline',
      days: [],
      tracks: [],
      visits: [visit],
    });
    expect(imported.statusCode, imported.body).toBe(200);
    const activity = (await client.get(`/api/trips/${trip.id}/activity`)).json() as TripActivity;
    expect(activity.visits.map((v) => [v.itemId, v.atLodging])).toEqual([[null, true]]);
    expect(activity.visits[0]!.itemId).not.toBe(stop);
  });

  it('keeps a stop where it is when the day is optimized', async () => {
    // Belém (far west) before the stop and Alfama (next to the hotel) after it: each stays on its side.
    const belem = await addPlace('mock_belem_tower');
    const lx = await addPlace('mock_lx_factory');
    const stop = await stopId();
    const gulbenkian = await addPlace('mock_gulbenkian');
    const alfama = await addPlace('mock_alfama');
    const optimized = (await client.post(`/api/trips/${trip.id}/sections/${day().id}/optimize`, {})).json() as TripMutationResult;
    const order = items(optimized.trip).map((i) => i.id);
    expect(order.indexOf(stop)).toBe(2);
    expect(order.slice(0, 2).sort()).toEqual([belem, lx].sort());
    expect(order.slice(3).sort()).toEqual([gulbenkian, alfama].sort());
  });

  it('is no place visited and not on the public link, which tells no lodging', async () => {
    await addPlace('mock_castelo', '2026-05-01');
    const stop = await stopId();
    vi.useFakeTimers({ now: new Date('2026-06-01T12:00:00Z'), toFake: ['Date'] });
    const visited = (await client.get('/api/visited-places?since=2026-05-01&until=2026-05-31')).json() as VisitedPlaces;
    expect(visited.places.map((p) => p.kind)).toEqual(['place', 'lodging']);
    vi.useRealTimers();

    const link = (await client.post(`/api/trips/${trip.id}/share`)).json() as ShareLinkResult;
    const shared = (await client.get(`/api/public/${link.path.replace('/share/', '')}`)).json() as PublicTrip;
    expect(shared.sections.flatMap((s) => s.items.map((i) => i.id))).not.toContain(stop);
  });

  describe('through the assistant (MCP)', () => {
    let token: string;
    let nextId = 1;
    const call = async (name: string, args: object) => {
      const response = await t.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: { jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } },
      });
      const result = response.json().result as { isError?: boolean; content: { text: string }[] };
      return { isError: !!result.isError, text: result.content[0]!.text };
    };

    beforeEach(async () => {
      token = ((await client.post('/api/tokens', { name: 'Claude' })).json() as CreatedApiToken).token;
    });

    it('adds a stop between two places, names it in the day and keeps it out of the lists', async () => {
      const castle = await addPlace('mock_castelo');
      await addPlace('mock_alfama');
      const added = await call('add_lodging_stop', {
        tripId: trip.id,
        sectionId: day().id,
        reservationId: hotel,
        startTime: '14:00',
        position: 1,
      });
      expect(added.isError, added.text).toBe(false);
      const { item } = JSON.parse(added.text) as { item: { id: string; name: string; stopAtLodging: string; startTime: string } };
      // Under the lodging's name, as the plan shows it.
      expect(item).toMatchObject({ name: 'Hotel Baixa', stopAtLodging: hotel, startTime: '14:00' });
      expect(
        items(await fetchTrip())
          .map((i) => i.id)
          .slice(0, 2),
      ).toEqual([castle, item.id]);

      const list = trip.sections.find((s) => s.type === 'list')!;
      const moved = await call('update_item', { tripId: trip.id, itemId: item.id, sectionId: list.id });
      expect(moved).toMatchObject({ isError: true, text: expect.stringMatching(/passt nicht/) });
    });
  });
});
