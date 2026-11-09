import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Section, SectionRoute, TripDetail, TripMutationResult } from '@itinera/shared';
import { Client, createTestApp, type TestApp } from './helpers';

const days = (trip: TripDetail) => trip.sections.filter((s) => s.type === 'day');
const list = (trip: TripDetail) => trip.sections.find((s) => s.type === 'list')!;
const ids = (section: Section) => section.items.map((i) => i.id);

describe('trips', () => {
  let t: TestApp;
  let client: Client;
  beforeEach(async () => {
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' });
    client = await new Client(t.app).register();
  });
  afterEach(() => t.close());

  const addPlace = async (tripId: string, sectionId: string, placeId: string) => {
    const response = await client.post(`/api/trips/${tripId}/sections/${sectionId}/items`, { type: 'place', placeId });
    expect(response.statusCode).toBe(201);
    return response.json() as TripMutationResult;
  };

  it('creates a trip with a default list and one section per day', async () => {
    const trip = await client.createTrip();
    expect(trip.title).toBe('Reise nach Lissabon');
    expect(trip.destination).toMatchObject({ name: 'Lissabon', placeId: 'mock_lisbon_city' });
    expect(list(trip).title).toBe('Orte zum Besuchen');
    expect(days(trip).map((d) => d.date)).toEqual(['2026-05-01', '2026-05-02', '2026-05-03']);

    const listed = (await client.get('/api/trips')).json();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: trip.id, placeCount: 0 });
  });

  it('rejects unknown destinations', async () => {
    const response = await client.post('/api/trips', {
      destinationPlaceId: 'mock_does_not_exist',
      startDate: '2026-05-01',
      endDate: '2026-05-02',
    });
    expect(response.statusCode).toBe(404);
  });

  it('hides trips of other users', async () => {
    const trip = await client.createTrip();
    const other = await new Client(t.app).register('andere@example.com');
    expect((await other.get(`/api/trips/${trip.id}`)).statusCode).toBe(404);
    expect((await other.patch(`/api/trips/${trip.id}`, { title: 'Gekapert' })).statusCode).toBe(404);
    expect((await other.delete(`/api/trips/${trip.id}`)).statusCode).toBe(404);
    expect((await other.get('/api/trips')).json()).toEqual([]);
    expect((await client.get(`/api/trips/${trip.id}`)).json().title).toBe('Reise nach Lissabon');
  });

  it('requires a session for trip access', async () => {
    const trip = await client.createTrip();
    const anonymous = new Client(t.app);
    expect((await anonymous.get(`/api/trips/${trip.id}`)).statusCode).toBe(401);
    expect((await anonymous.get('/api/trips/not-a-uuid')).statusCode).toBe(401);
    expect((await client.get('/api/trips/not-a-uuid')).statusCode).toBe(404);
  });

  it('adds places with a Google snapshot, notes, and rejects todos in day sections', async () => {
    const trip = await client.createTrip();
    const day = days(trip)[0]!;
    const { trip: withPlace, id } = await addPlace(trip.id, day.id, 'mock_castelo');
    const item = days(withPlace)[0]!.items[0]!;
    expect(item.id).toBe(id);
    expect(item.place).toMatchObject({ name: 'Castelo de São Jorge', lat: 38.7139 });

    const note = await client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, {
      type: 'note',
      text: 'Tickets online kaufen',
    });
    expect(note.statusCode).toBe(201);
    const todo = await client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'todo', text: 'Packen' });
    expect(todo.statusCode).toBe(400);
  });

  it('adds a place with its times in one request, refusing an end before the start', async () => {
    const trip = await client.createTrip();
    const day = days(trip)[0]!;
    const add = (times: object) =>
      client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'place', placeId: 'mock_alfama', ...times });
    expect((await add({ startTime: '11:00', endTime: '10:00' })).json().message).toBe('Endzeit liegt vor der Startzeit');
    expect((await add({ startTime: '24:00' })).statusCode).toBe(400);
    expect(((await client.get(`/api/trips/${trip.id}`)).json() as TripDetail).sections[1]!.items).toEqual([]);
    const created = (await add({ startTime: '10:00', endTime: '11:30' })).json() as TripMutationResult;
    expect(created.trip.sections.find((s) => s.id === day.id)!.items[0]).toMatchObject({ startTime: '10:00', endTime: '11:30' });
  });

  it('hides a place on the map and shows it again, keeping it in the plan', async () => {
    const trip = await client.createTrip();
    const day = trip.sections.find((s) => s.type === 'day')!;
    const id = (await addPlace(trip.id, day.id, 'mock_alfama')).id as string;
    const hidden = await client.patch(`/api/trips/${trip.id}/items/${id}`, { hiddenOnMap: true });
    expect(hidden.statusCode).toBe(200);
    const items = () => (hidden.json() as TripMutationResult).trip.sections.find((s) => s.id === day.id)!.items;
    expect(items().map((i) => [i.id, i.hiddenOnMap])).toEqual([[id, true]]);
    const shown = await client.patch(`/api/trips/${trip.id}/items/${id}`, { hiddenOnMap: false });
    expect((shown.json() as TripMutationResult).trip.sections.find((s) => s.id === day.id)!.items[0]!.hiddenOnMap).toBe(false);
    expect((await client.patch(`/api/trips/${trip.id}/items/${id}`, { hiddenOnMap: 'ja' })).statusCode).toBe(400);
  });

  it('stores a place kind, with no stay and no rating for transit stations', async () => {
    const trip = await client.createTrip();
    const day = days(trip)[0]!;
    const item = (result: { trip: TripDetail }, id: string) =>
      result.trip.sections.find((s) => s.id === day.id)!.items.find((i) => i.id === id)!;
    const add = (body: object) =>
      client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'place', placeId: 'mock_alfama', ...body });
    const patch = (id: string, body: object) => client.patch(`/api/trips/${trip.id}/items/${id}`, body);

    // New places are ordinary ones; a kind can come along (AI assistants), a transit one without an end.
    const plain = (await add({})).json() as TripMutationResult;
    expect(item(plain, plain.id!).placeKind).toBe('normal');
    const created = (await add({ placeKind: 'highlight' })).json() as TripMutationResult;
    expect(item(created, created.id!).placeKind).toBe('highlight');
    const refused = await add({ placeKind: 'transit', startTime: '10:00', endTime: '10:30' });
    expect(refused.json().message).toBe('Transit-Stationen haben keine Aufenthaltsdauer (nur eine Zeit)');
    expect((await add({ placeKind: 'umstieg' })).statusCode).toBe(400);

    // An ordinary place with a stay and stars becomes a transit station: both stay stored, unseen.
    const id = plain.id!;
    await patch(id, { startTime: '10:00', endTime: '11:00', rating: 4 });
    const transit = (await patch(id, { placeKind: 'transit' })).json() as TripMutationResult;
    expect(item(transit, id)).toMatchObject({ placeKind: 'transit', startTime: '10:00', endTime: '11:00', rating: 4 });
    expect((await patch(id, { endTime: '11:30' })).json().message).toBe(
      'Transit-Stationen haben keine Aufenthaltsdauer (nur eine Zeit)',
    );
    expect((await patch(id, { rating: 5 })).json().message).toBe('Transit-Stationen werden nicht bewertet');
    // Not even cleared: the kept end is left alone, and removing the time takes only the time.
    expect((await patch(id, { startTime: null, endTime: null })).json().message).toBe(
      'Transit-Stationen haben keine Aufenthaltsdauer (nur eine Zeit)',
    );
    const untimed = (await patch(id, { startTime: null })).json() as TripMutationResult;
    expect(item(untimed, id)).toMatchObject({ startTime: null, endTime: '11:00' });
    await patch(id, { startTime: '10:00' });
    // Moving its time past the kept end leaves that end alone: it is no stay while the place is transit.
    const later = (await patch(id, { startTime: '10:30' })).json() as TripMutationResult;
    expect(item(later, id)).toMatchObject({ startTime: '10:30', endTime: '11:00' });
    // Back to an ordinary place: the stay and the stars are there again.
    const back = (await patch(id, { placeKind: 'normal' })).json() as TripMutationResult;
    expect(item(back, id)).toMatchObject({ placeKind: 'normal', startTime: '10:30', endTime: '11:00', rating: 4 });
    // An end that by then lies before the start can be no stay: it goes with the change of kind, and
    // only then.
    await patch(id, { placeKind: 'transit' });
    const passed = (await patch(id, { startTime: '12:00' })).json() as TripMutationResult;
    expect(item(passed, id)).toMatchObject({ startTime: '12:00', endTime: '11:00' });
    const ordinary = (await patch(id, { placeKind: 'highlight' })).json() as TripMutationResult;
    expect(item(ordinary, id)).toMatchObject({ placeKind: 'highlight', startTime: '12:00', endTime: null });
    expect((await patch(id, { endTime: '11:30' })).json().message).toBe('Endzeit liegt vor der Startzeit');
    // Setting the kind and an end in one go is refused only towards transit.
    expect((await patch(id, { placeKind: 'transit', endTime: '14:00' })).statusCode).toBe(400);

    const note = (await client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'note', text: 'Notiz' })).json();
    expect((await patch(note.id, { placeKind: 'highlight' })).json().message).toBe('Eine Art haben nur Orte');
  });

  it('marks a place as a restaurant and keeps its food stars by criterion', async () => {
    const trip = await client.createTrip();
    const day = days(trip)[0]!;
    const item = (result: { trip: TripDetail }, id: string) =>
      result.trip.sections.find((s) => s.id === day.id)!.items.find((i) => i.id === id)!;
    const add = (body: object) =>
      client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'place', placeId: 'mock_alfama', ...body });
    const patch = (id: string, body: object) => client.patch(`/api/trips/${trip.id}/items/${id}`, body);

    const plain = (await add({})).json() as TripMutationResult;
    const id = plain.id!;
    expect(item(plain, id)).toMatchObject({
      restaurant: false,
      foodRating: { taste: null, service: null, ambience: null, value: null },
    });
    const created = (await add({ restaurant: true, placeKind: 'highlight' })).json() as TripMutationResult;
    expect(item(created, created.id!)).toMatchObject({ restaurant: true, placeKind: 'highlight' });
    expect((await add({ restaurant: true, placeKind: 'transit' })).json().message).toBe(
      'Transit-Stationen sind keine Restaurants',
    );

    // The food is rated only at a restaurant, one criterion at a time; the others stay.
    expect((await patch(id, { foodRating: { taste: 5 } })).json().message).toBe(
      'Das Essen lässt sich nur bei Restaurants bewerten',
    );
    await patch(id, { restaurant: true, foodRating: { taste: 5 } });
    const rated = (await patch(id, { foodRating: { service: 3, value: 4 } })).json() as TripMutationResult;
    expect(item(rated, id).foodRating).toEqual({ taste: 5, service: 3, ambience: null, value: 4 });
    const cleared = (await patch(id, { foodRating: { service: null } })).json() as TripMutationResult;
    expect(item(cleared, id).foodRating).toEqual({ taste: 5, service: null, ambience: null, value: 4 });
    expect((await patch(id, { foodRating: { taste: 6 } })).statusCode).toBe(400);
    expect((await patch(id, { foodRating: { smell: 3 } })).statusCode).toBe(400);

    // Unmarked, the stars stay stored (unseen) and come back with the mark; clearing works meanwhile.
    const unmarked = (await patch(id, { restaurant: false })).json() as TripMutationResult;
    expect(item(unmarked, id)).toMatchObject({ restaurant: false, foodRating: { taste: 5, value: 4 } });
    expect((await patch(id, { foodRating: { value: null } })).statusCode).toBe(200);
    const again = (await patch(id, { restaurant: true })).json() as TripMutationResult;
    expect(item(again, id)).toMatchObject({ restaurant: true, foodRating: { taste: 5, value: null } });

    // A transit station is no restaurant and is not rated; mark and stars stay stored for the way back.
    const transit = (await patch(id, { placeKind: 'transit' })).json() as TripMutationResult;
    expect(item(transit, id)).toMatchObject({ placeKind: 'transit', restaurant: true, foodRating: { taste: 5 } });
    expect((await patch(id, { foodRating: { taste: 4 } })).json().message).toBe('Transit-Stationen werden nicht bewertet');
    await patch(id, { restaurant: false });
    expect((await patch(id, { restaurant: true })).json().message).toBe('Transit-Stationen sind keine Restaurants');

    const note = (await client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'note', text: 'Notiz' })).json();
    expect((await patch(note.id, { restaurant: true })).json().message).toBe('Restaurants gibt es nur unter den Orten');
  });

  it('keeps checklists for todos only', async () => {
    const trip = await client.createTrip();
    const created = (await client.post(`/api/trips/${trip.id}/sections`, { type: 'checklist', title: 'Packliste' })).json();
    const checklistId = created.id as string;
    const todo = await client.post(`/api/trips/${trip.id}/sections/${checklistId}/items`, { type: 'todo', text: 'Reisepass' });
    expect(todo.statusCode).toBe(201);
    const itemId = todo.json().id as string;
    const checked = await client.patch(`/api/trips/${trip.id}/items/${itemId}`, { checked: true });
    expect(checked.json().trip.sections.find((s: Section) => s.id === checklistId).items[0].hiddenOnMap).toBe(false);
    expect(checked.json().trip.sections.find((s: Section) => s.id === checklistId).items[0].checked).toBe(true);
    const place = await client.post(`/api/trips/${trip.id}/sections/${checklistId}/items`, {
      type: 'place',
      placeId: 'mock_castelo',
    });
    expect(place.statusCode).toBe(400);
  });

  it('moves items between sections with a consistent reorder', async () => {
    const trip = await client.createTrip();
    const day1 = days(trip)[0]!;
    const day2 = days(trip)[1]!;
    await addPlace(trip.id, day1.id, 'mock_castelo');
    const { trip: after } = await addPlace(trip.id, day1.id, 'mock_alfama');
    const [castelo, alfama] = ids(days(after)[0]!);

    const moved = await client.put(`/api/trips/${trip.id}/items/order`, {
      sections: [
        { sectionId: day1.id, itemIds: [castelo] },
        { sectionId: day2.id, itemIds: [alfama] },
      ],
    });
    expect(moved.statusCode).toBe(200);
    const result = moved.json().trip as TripDetail;
    expect(ids(days(result)[0]!)).toEqual([castelo]);
    expect(ids(days(result)[1]!)).toEqual([alfama]);
  });

  it('never loses items the request did not know about, and refuses duplicates', async () => {
    const trip = await client.createTrip();
    const day1 = days(trip)[0]!;
    const { id: first } = await addPlace(trip.id, day1.id, 'mock_castelo');
    const { id: second } = await addPlace(trip.id, day1.id, 'mock_alfama');
    // The drop below was computed before "third" was added (e.g. from the map during the drag).
    const { trip: after, id: third } = await addPlace(trip.id, day1.id, 'mock_lx_factory');
    expect(ids(days(after)[0]!)).toEqual([first, second, third]);

    const stale = await client.put(`/api/trips/${trip.id}/items/order`, {
      sections: [{ sectionId: day1.id, itemIds: [second, first] }],
    });
    expect(stale.statusCode).toBe(200);
    expect(ids(days(stale.json().trip)[0]!)).toEqual([second, first, third]);
    const castelo = first!;
    const duplicated = await client.put(`/api/trips/${trip.id}/items/order`, {
      sections: [{ sectionId: day1.id, itemIds: [castelo, castelo] }],
    });
    expect(duplicated.statusCode).toBe(400);
  });

  it('refuses reorders that touch another trip', async () => {
    const trip = await client.createTrip();
    const foreign = await client.createTrip({ startDate: '2026-06-01', endDate: '2026-06-01' });
    const { trip: after } = await addPlace(foreign.id, days(foreign)[0]!.id, 'mock_castelo');
    const foreignItem = ids(days(after)[0]!)[0]!;
    const response = await client.put(`/api/trips/${trip.id}/items/order`, {
      sections: [{ sectionId: days(trip)[0]!.id, itemIds: [foreignItem] }],
    });
    expect(response.statusCode).toBe(409);
  });

  it('shifts the plan with the dates and parks items of removed days in the first list', async () => {
    const trip = await client.createTrip();
    await addPlace(trip.id, days(trip)[0]!.id, 'mock_castelo');
    await addPlace(trip.id, days(trip)[2]!.id, 'mock_alfama');

    const shifted = (await client.patch(`/api/trips/${trip.id}`, { startDate: '2026-06-10', endDate: '2026-06-11' })).json()
      .trip as TripDetail;
    expect(days(shifted).map((d) => d.date)).toEqual(['2026-06-10', '2026-06-11']);
    expect(days(shifted)[0]!.items[0]!.place!.name).toBe('Castelo de São Jorge');
    expect(list(shifted).items.map((i) => i.place!.name)).toEqual(['Alfama']);

    const longer = (await client.patch(`/api/trips/${trip.id}`, { startDate: '2026-06-10', endDate: '2026-06-14' })).json()
      .trip as TripDetail;
    expect(days(longer)).toHaveLength(5);
  });

  it('validates date changes', async () => {
    const trip = await client.createTrip();
    expect((await client.patch(`/api/trips/${trip.id}`, { startDate: '2026-06-10' })).statusCode).toBe(400);
    expect((await client.patch(`/api/trips/${trip.id}`, { startDate: '2026-06-10', endDate: '2026-06-01' })).statusCode).toBe(
      400,
    );
  });

  it('does not delete day sections directly', async () => {
    const trip = await client.createTrip();
    expect((await client.delete(`/api/trips/${trip.id}/sections/${days(trip)[0]!.id}`)).statusCode).toBe(400);
    expect((await client.delete(`/api/trips/${trip.id}/sections/${list(trip).id}`)).statusCode).toBe(200);
  });

  it('optimises a day route and keeps notes in their slots', async () => {
    const trip = await client.createTrip();
    const day = days(trip)[0]!;
    // Hotel in Baixa, then Belém, Alfama (next to Baixa), Jerónimos (next to Belém): the zig-zag should be untangled.
    for (const placeId of ['mock_hotel_baixa', 'mock_belem_tower', 'mock_alfama', 'mock_jeronimos']) {
      await addPlace(trip.id, day.id, placeId);
    }
    await client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'note', text: 'Mittagspause' });

    const optimised = (await client.post(`/api/trips/${trip.id}/sections/${day.id}/optimize`, { fixStart: true })).json()
      .trip as TripDetail;
    const order = days(optimised)[0]!.items.map((i) => i.place?.name ?? i.text);
    expect(order[0]).toBe('Hotel Baixa Lisboa');
    expect(order[1]).toBe('Alfama');
    expect(order[4]).toBe('Mittagspause');
    expect(new Set(order.slice(2, 4))).toEqual(new Set(['Torre de Belém', 'Mosteiro dos Jerónimos']));
  });

  it('computes estimated travel legs between consecutive places', async () => {
    const trip = await client.createTrip();
    const day = days(trip)[0]!;
    await addPlace(trip.id, day.id, 'mock_castelo');
    await client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'note', text: 'zwischendurch' });
    await addPlace(trip.id, day.id, 'mock_alfama');
    await client.patch(`/api/trips/${trip.id}/sections/${day.id}`, { travelMode: 'WALK' });

    const route = (await client.get(`/api/trips/${trip.id}/sections/${day.id}/route`)).json() as SectionRoute;
    expect(route.mode).toBe('WALK');
    expect(route.segments).toHaveLength(1);
    expect(route.segments[0]).toMatchObject({ estimated: true, polyline: null });
    expect(route.segments[0]!.distanceMeters).toBeGreaterThan(300);
    expect(route.segments[0]!.durationSeconds).toBeGreaterThan(240);
  });

  it('stores times on items and rejects an end before the start', async () => {
    const trip = await client.createTrip();
    const { id } = await addPlace(trip.id, days(trip)[0]!.id, 'mock_castelo');
    const ok = await client.patch(`/api/trips/${trip.id}/items/${id}`, {
      startTime: '09:30',
      endTime: '11:00',
      notes: 'früh da sein',
    });
    expect(ok.statusCode).toBe(200);
    expect((await client.patch(`/api/trips/${trip.id}/items/${id}`, { endTime: '08:00' })).statusCode).toBe(400);
    expect((await client.patch(`/api/trips/${trip.id}/items/${id}`, { startTime: '25:00' })).statusCode).toBe(400);
  });

  it('serves recommendations near the destination', async () => {
    const trip = await client.createTrip();
    const response = await client.get(`/api/trips/${trip.id}/recommendations?category=restaurants`);
    expect(response.statusCode).toBe(200);
    const names = response.json().map((p: { name: string }) => p.name);
    expect(names).toContain('Time Out Market Lisboa');
    expect(names).not.toContain('Kolosseum');
  });

  it('deletes a trip with everything in it', async () => {
    const trip = await client.createTrip();
    await addPlace(trip.id, days(trip)[0]!.id, 'mock_castelo');
    expect((await client.delete(`/api/trips/${trip.id}`)).statusCode).toBe(204);
    expect((await client.get(`/api/trips/${trip.id}`)).statusCode).toBe(404);
  });
});
