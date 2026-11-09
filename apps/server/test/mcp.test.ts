import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreatedApiToken, TripDetail } from '@itinera/shared';
import { transitLine } from '../src/transit';
import { Client, createTestApp, type TestApp } from './helpers';

interface ToolResult {
  isError?: boolean;
  content: { type: 'text'; text: string }[];
}

describe('MCP endpoint', () => {
  let t: TestApp;
  let client: Client;
  let token: string;
  let nextId = 1;

  beforeEach(async () => {
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' });
    client = await new Client(t.app).register();
    token = ((await client.post('/api/tokens', { name: 'Claude Code' })).json() as CreatedApiToken).token;
  });
  afterEach(() => t.close());

  /** One JSON-RPC message as Claude Code posts it. */
  const post = (method: string, params: object = {}, auth = `Bearer ${token}`) =>
    t.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: auth, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: nextId++, method, params },
    });

  const call = async (name: string, args: object = {}) => {
    const response = await post('tools/call', { name, arguments: args });
    expect(response.statusCode).toBe(200);
    const result = response.json().result as ToolResult;
    return { ...result, data: result.isError ? undefined : JSON.parse(result.content[0]!.text) };
  };

  /** A trip with two places on its first day and photos on one of them. */
  const plannedTrip = async () => {
    const trip = await client.createTrip();
    const day = trip.sections.find((s) => s.type === 'day')!;
    const add = (placeId: string) => client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'place', placeId });
    await add('mock_belem_tower');
    const detail = (await add('mock_alfama')).json().trip as TripDetail;
    const tower = detail.sections.find((s) => s.id === day.id)!.items[0]!;
    t.db.exec(`UPDATE trips SET photo_album_id = 'a0000000-0000-4000-8000-000000000000' WHERE id = '${trip.id}'`);
    const insert = t.db.prepare(
      `INSERT INTO item_photos (id, trip_id, item_id, asset_id, created_at) VALUES (lower(hex(randomblob(16))), ?, ?, ?, 'now')`,
    );
    for (let i = 0; i < 30; i++) insert.run(trip.id, tower.id, `asset-${i}`);
    return { trip: detail, day, tower };
  };

  it('answers initialize and lists the tools with annotations', async () => {
    const init = await post('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1.0.0' },
    });
    expect(init.statusCode).toBe(200);
    expect(init.headers['content-type']).toMatch(/application\/json/);
    expect(init.headers['mcp-session-id']).toBeUndefined();
    const result = init.json().result;
    expect(result.serverInfo.name).toBe('itinera');
    expect(result.capabilities.tools).toBeDefined();
    expect(result.instructions).toMatch(/one 'day' section per date/);
    expect(result.instructions).toMatch(/no public transit for some regions \(Japan, for one\).*legMinutes/);

    const tools = (await post('tools/list')).json().result.tools as { name: string; annotations: Record<string, boolean> }[];
    const names = tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['list_trips', 'get_trip', 'add_place', 'optimize_day', 'get_day_route']));
    // Nothing for attachments, photos, tokens or deleting trips.
    expect(names.filter((n) => /attachment|photo|token|delete_trip/.test(n))).toEqual([]);
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations]));
    expect(byName.get_trip).toMatchObject({ readOnlyHint: true });
    expect(byName.add_note).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(byName.delete_item).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });

  it('refuses requests without a valid token, and other methods', async () => {
    const anonymous = await t.app.inject({
      method: 'POST',
      url: '/mcp',
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.headers['www-authenticate']).toBe('Bearer');
    expect((await post('tools/list', {}, 'Bearer itn_unbekannt')).statusCode).toBe(401);
    // A browser session is no way in: the endpoint has no CSRF protection of its own.
    const cookie = await client.request({
      method: 'POST',
      url: '/mcp',
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(cookie.statusCode).toBe(401);
    for (const method of ['GET', 'DELETE'] as const) {
      const response = await t.app.inject({ method, url: '/mcp', headers: { authorization: `Bearer ${token}` } });
      expect(response.statusCode).toBe(405);
      expect(response.headers.allow).toBe('POST');
    }
  });

  it('gives a compact planning view of a trip, with photo counts instead of photos', async () => {
    const { trip, day, tower } = await plannedTrip();
    expect((await call('list_trips')).data).toEqual([expect.objectContaining({ id: trip.id, title: trip.title, placeCount: 2 })]);

    const { data, content } = await call('get_trip', { tripId: trip.id });
    expect(data.trip).toMatchObject({ id: trip.id, startDate: '2026-05-01', timeZone: 'Europe/Lisbon', currency: 'EUR' });
    expect(data.sections.map((s: { type: string }) => s.type)).toEqual(['list', 'day', 'day', 'day']);
    const items = data.sections.find((s: { id: string }) => s.id === day.id).items;
    expect(items).toEqual([
      expect.objectContaining({
        id: tower.id,
        kind: 'place',
        name: 'Torre de Belém',
        placeId: 'mock_belem_tower',
        photoCount: 30,
      }),
      expect.objectContaining({ kind: 'place', placeId: 'mock_alfama' }),
    ]);
    expect(items[1].photoCount).toBeUndefined();
    expect(data.assignedPhotoCount).toBe(30);
    expect(data.expenses).toMatchObject({ total: 0, expenseCount: 0 });
    // No photo lists or asset ids, no attachments.
    expect(content[0]!.text).not.toMatch(/asset-|assetId|photos"/);
  });

  it('edits the plan through the API: notes, times, moves and leg modes', async () => {
    const { trip, day, tower } = await plannedTrip();
    const list = trip.sections.find((s) => s.type === 'list')!;

    const note = await call('add_note', { tripId: trip.id, sectionId: day.id, text: 'Tram 28 nehmen', position: 0 });
    expect(note.data.item).toMatchObject({ kind: 'note', text: 'Tram 28 nehmen' });
    expect(note.data.section.items.map((i: { kind: string }) => i.kind)).toEqual(['note', 'place', 'place']);

    const timed = await call('update_item', {
      tripId: trip.id,
      itemId: tower.id,
      startTime: '10:00',
      endTime: '11:30',
      legModeToNext: 'WALK',
    });
    expect(timed.data.item).toMatchObject({ startTime: '10:00', endTime: '11:30', legModeToNext: 'WALK' });

    // The user's own stars, apart from Google's rating; notes cannot be rated.
    const rated = await call('update_item', { tripId: trip.id, itemId: tower.id, myRating: 4 });
    expect(rated.data.item).toMatchObject({ myRating: 4 });
    expect((await call('update_item', { tripId: trip.id, itemId: note.data.item.id, myRating: 3 })).isError).toBe(true);
    const unrated = await call('update_item', { tripId: trip.id, itemId: tower.id, myRating: null });
    expect(unrated.data.item.myRating).toBeUndefined();

    const moved = await call('update_item', { tripId: trip.id, itemId: tower.id, sectionId: list.id });
    expect(moved.data.section).toMatchObject({ id: list.id });
    const after = (await client.get(`/api/trips/${trip.id}`)).json() as TripDetail;
    expect(after.sections.find((s) => s.id === list.id)!.items.map((i) => i.id)).toEqual([tower.id]);
    // Touched like any other change, so the web app sees it.
    expect(after.updatedAt > trip.updatedAt).toBe(true);

    const removed = await call('delete_item', { tripId: trip.id, itemId: tower.id });
    expect(removed.data).toMatchObject({ deleted: tower.id });
    expect((await call('restore_item', { tripId: trip.id, itemId: tower.id })).data.item).toMatchObject({ id: tower.id });
  });

  it('reads and sets place kinds: transit without stay or stars, highlights', async () => {
    const { trip, day, tower } = await plannedTrip();
    const added = await call('add_place', {
      tripId: trip.id,
      sectionId: day.id,
      placeId: 'mock_jeronimos',
      placeKind: 'highlight',
    });
    expect(added.data.item).toMatchObject({ placeKind: 'highlight' });

    const timed = await call('update_item', {
      tripId: trip.id,
      itemId: tower.id,
      startTime: '10:00',
      endTime: '11:00',
      myRating: 4,
    });
    expect(timed.data.item).toMatchObject({ endTime: '11:00', myRating: 4 });
    expect(timed.data.item.placeKind).toBeUndefined();
    // As a transit station its end and stars are kept but not shown, and new ones are refused.
    const transit = await call('update_item', { tripId: trip.id, itemId: tower.id, placeKind: 'transit' });
    expect(transit.data.item).toMatchObject({ placeKind: 'transit', startTime: '10:00' });
    expect(transit.data.item.endTime).toBeUndefined();
    expect(transit.data.item.myRating).toBeUndefined();
    const ended = await call('update_item', { tripId: trip.id, itemId: tower.id, endTime: '10:30' });
    expect(ended.content[0]!.text).toContain('Transit-Stationen haben keine Aufenthaltsdauer');
    // A time past the kept end is fine: that end is no stay while the place is transit.
    const later = await call('update_item', { tripId: trip.id, itemId: tower.id, startTime: '10:30' });
    expect(later.isError).toBeFalsy();
    expect((await call('update_item', { tripId: trip.id, itemId: tower.id, placeKind: 'normal' })).data.item).toMatchObject({
      startTime: '10:30',
      endTime: '11:00',
      myRating: 4,
    });
    // Past the kept end, and clearing that end, as a transit station: the first is fine, the second refused.
    await call('update_item', { tripId: trip.id, itemId: tower.id, placeKind: 'transit' });
    expect((await call('update_item', { tripId: trip.id, itemId: tower.id, startTime: '12:00' })).isError).toBeFalsy();
    const stored = () => t.db.prepare('SELECT start_time, end_time FROM items WHERE id = ?').get(tower.id);
    expect(stored()).toEqual({ start_time: '12:00', end_time: '11:00' });
    const cleared = await call('update_item', { tripId: trip.id, itemId: tower.id, endTime: null });
    expect(cleared.content[0]!.text).toContain('Transit-Stationen haben keine Aufenthaltsdauer');
    expect(stored()).toEqual({ start_time: '12:00', end_time: '11:00' });
    // Back to an ordinary place, the end before the start is no stay: it goes with the change of kind.
    const highlight = await call('update_item', { tripId: trip.id, itemId: tower.id, placeKind: 'highlight' });
    expect(highlight.data.item).toMatchObject({ placeKind: 'highlight', startTime: '12:00', myRating: 4 });
    expect(highlight.data.item.endTime).toBeUndefined();
    expect((await call('update_item', { tripId: trip.id, itemId: tower.id, placeKind: 'wichtig' })).isError).toBe(true);
  });

  it('marks restaurants and rates their food, the mean standing in for the own stars', async () => {
    const { trip, day, tower } = await plannedTrip();
    const added = await call('add_place', { tripId: trip.id, sectionId: day.id, placeId: 'mock_jeronimos', restaurant: true });
    expect(added.data.item).toMatchObject({ restaurant: true });
    expect(added.data.item.foodRating).toBeUndefined();

    const refused = await call('update_item', { tripId: trip.id, itemId: tower.id, foodRating: { taste: 5 } });
    expect(refused.content[0]!.text).toContain('Das Essen lässt sich nur bei Restaurants bewerten');
    const rated = await call('update_item', {
      tripId: trip.id,
      itemId: tower.id,
      restaurant: true,
      foodRating: { taste: 5, service: 4, value: 4 },
    });
    expect(rated.data.item).toMatchObject({
      restaurant: true,
      foodRating: { taste: 5, service: 4, value: 4 },
      myRating: 4,
      myRatingFromFood: true,
    });
    expect(rated.data.item.foodRating.ambience).toBeUndefined();
    // The own stars win, and are no longer from the food.
    const own = await call('update_item', { tripId: trip.id, itemId: tower.id, myRating: 2 });
    expect(own.data.item).toMatchObject({ myRating: 2 });
    expect(own.data.item.myRatingFromFood).toBeUndefined();
    // Unmarked, the food is neither shown nor counted.
    await call('update_item', { tripId: trip.id, itemId: tower.id, myRating: null });
    const unmarked = await call('update_item', { tripId: trip.id, itemId: tower.id, restaurant: false });
    expect(unmarked.data.item.restaurant).toBeUndefined();
    expect(unmarked.data.item.foodRating).toBeUndefined();
    expect(unmarked.data.item.myRating).toBeUndefined();
    expect((await call('update_item', { tripId: trip.id, itemId: tower.id, foodRating: { taste: 9 } })).isError).toBe(true);
  });

  it('adds places, routes and optimizes a day', async () => {
    const { trip, day } = await plannedTrip();
    const added = await call('add_place', { tripId: trip.id, sectionId: day.id, placeId: 'mock_jeronimos', startTime: '15:00' });
    expect(added.data.item).toMatchObject({ name: 'Mosteiro dos Jerónimos', startTime: '15:00' });

    const route = await call('get_day_route', { tripId: trip.id, sectionId: day.id });
    expect(route.data.legs).toHaveLength(2);
    expect(route.data.legs[0]).toMatchObject({ mode: 'DRIVE', estimated: true });
    expect(route.data.legs[0]).not.toHaveProperty('polyline');
    // Days are named by their date.
    expect(route.data).toMatchObject({ date: '2026-05-01' });
    expect(route.data).not.toHaveProperty('title');

    const optimized = await call('optimize_day', { tripId: trip.id, sectionId: day.id });
    expect(optimized.data.previousOrder).toHaveLength(3);
    expect(optimized.data.section.items).toHaveLength(3);
  });

  it('records a real travel time per leg, bound to the leg as it is after the call', async () => {
    const { trip, day, tower } = await plannedTrip();
    const set = await call('update_item', { tripId: trip.id, itemId: tower.id, legModeToNext: 'TRANSIT', legMinutes: 135 });
    expect(set.data.item).toMatchObject({ legModeToNext: 'TRANSIT', legMinutes: 135 });

    const route = await call('get_day_route', { tripId: trip.id, sectionId: day.id });
    expect(route.data.legs[0]).toMatchObject({ mode: 'TRANSIT', durationMinutes: 135, manual: true, estimated: true });
    expect(route.data.total.durationMinutes).toBe(135);
    const listed = (await call('get_trip', { tripId: trip.id })).data.sections.find((s: { id: string }) => s.id === day.id);
    expect(listed.items[0]).toMatchObject({ legMinutes: 135 });

    // Another mode: the time no longer applies (nor shows), and comes back with the mode.
    await call('update_item', { tripId: trip.id, itemId: tower.id, legModeToNext: 'WALK' });
    const walking = await call('get_day_route', { tripId: trip.id, sectionId: day.id });
    expect(walking.data.legs[0]).not.toHaveProperty('manual');
    expect(
      (await call('get_trip', { tripId: trip.id })).data.sections.find((s: { id: string }) => s.id === day.id).items[0],
    ).not.toHaveProperty('legMinutes');
    await call('update_item', { tripId: trip.id, itemId: tower.id, legModeToNext: 'TRANSIT' });
    expect((await call('get_day_route', { tripId: trip.id, sectionId: day.id })).data.legs[0]).toMatchObject({
      durationMinutes: 135,
      manual: true,
    });

    // The last place has no leg; moving it first in the same call gives it one, in one write.
    const alfama = (await fetchTrip(trip.id)).sections.find((s) => s.id === day.id)!.items[1]!;
    const noLeg = await call('update_item', { tripId: trip.id, itemId: alfama.id, legMinutes: 30 });
    expect(noLeg.content[0]!.text).toBe('Nach diesem Ort folgt in seinem Abschnitt kein weiterer Ort');
    const inject = vi.spyOn(t.app, 'inject');
    const moved = await call('update_item', { tripId: trip.id, itemId: alfama.id, position: 0, legMinutes: 30 });
    expect(moved.data.item).toMatchObject({ legMinutes: 30 });
    // Besides the MCP request itself: the time (bound to the place after the move), then the move.
    const writes = (inject.mock.calls as unknown as [{ method: string }][])
      .map(([options]) => options.method)
      .filter((m) => m !== 'GET');
    expect(writes).toEqual(['POST', 'PATCH', 'PUT']);
    inject.mockRestore();
    expect((await call('get_day_route', { tripId: trip.id, sectionId: day.id })).data.legs[0]).toMatchObject({
      from: { id: alfama.id },
      durationMinutes: 30,
      manual: true,
    });

    const cleared = await call('update_item', { tripId: trip.id, itemId: alfama.id, legMinutes: null });
    expect(cleared.data.item).not.toHaveProperty('legMinutes');
    expect((await call('update_item', { tripId: trip.id, itemId: alfama.id, legMinutes: 0 })).isError).toBe(true);
    const note = (await call('add_note', { tripId: trip.id, sectionId: day.id, text: 'Pause' })).data.item.id as string;
    expect((await call('update_item', { tripId: trip.id, itemId: note, legMinutes: 10 })).content[0]!.text).toBe(
      'Fahrzeiten gibt es nur für Strecken zwischen zwei Orten dieser Reise',
    );
  });

  it('names the lodgings of each day, and routes, times and optimizes the legs to and from them', async () => {
    const { trip, day, tower } = await plannedTrip();
    const hotel = await call('add_reservation', {
      tripId: trip.id,
      type: 'lodging',
      title: 'Hotel Baixa',
      placeId: 'mock_hotel_baixa',
      startAt: '2026-04-30T15:00',
      endAt: '2026-05-03T11:00',
    });
    const lodging = { reservationId: hotel.data.id, name: 'Hotel Baixa' };
    const lastDay = trip.sections.find((s) => s.date === '2026-05-03')!;
    const days = (await call('get_trip', { tripId: trip.id })).data.sections.filter((s: { type: string }) => s.type === 'day');
    expect(days[0]).toMatchObject({ startLodging: lodging, endLodging: lodging });
    expect(days[2]).toMatchObject({ startLodging: lodging });
    expect(days[2]).not.toHaveProperty('endLodging');

    const route = (await call('get_day_route', { tripId: trip.id, sectionId: day.id })).data;
    expect(route).toMatchObject({ startLodging: lodging, endLodging: lodging });
    expect(route.legs.map((l: { kind?: string }) => l.kind ?? 'place')).toEqual(['fromLodging', 'place', 'toLodging']);
    expect(route.legs[0]).toMatchObject({ from: lodging, to: { id: tower.id, name: 'Torre de Belém' }, estimated: true });
    expect(route.legs[2]).toMatchObject({ from: { name: 'Alfama' }, to: lodging });
    const sum = route.legs.reduce((total: number, l: { durationMinutes: number }) => total + l.durationMinutes, 0);
    expect(Math.abs(route.total.durationMinutes - sum)).toBeLessThanOrEqual(1);

    // A real transit time from the hotel, bound to the leg as it is now.
    const timed = await call('update_section', {
      tripId: trip.id,
      sectionId: day.id,
      startLegMode: 'TRANSIT',
      startLegMinutes: 25,
    });
    expect(timed.data).toMatchObject({ startLodging: lodging, startLegMode: 'TRANSIT', startLegMinutes: 25 });
    expect(timed.data).not.toHaveProperty('endLegMinutes');
    const stored = (await fetchTrip(trip.id)).sections.find((s) => s.id === day.id)!.startLeg;
    expect(stored).toMatchObject({ legFrom: hotel.data.id, legTo: tower.id, legMinutesMode: 'TRANSIT' });
    expect((await call('get_day_route', { tripId: trip.id, sectionId: day.id })).data.legs[0]).toMatchObject({
      kind: 'fromLodging',
      mode: 'TRANSIT',
      durationMinutes: 25,
      manual: true,
    });

    // No leg to time: refused as a whole, nothing written.
    const noLeg = await call('update_section', {
      tripId: trip.id,
      sectionId: lastDay.id,
      subtitle: 'Abreise',
      endLegMinutes: 30,
    });
    expect(noLeg.content[0]!.text).toMatch(/^Dieser Tag hat keine Strecke zu einer Unterkunft/);
    expect((await fetchTrip(trip.id)).sections.find((s) => s.id === lastDay.id)!.subtitle).toBe('');
    const list = trip.sections.find((s) => s.type === 'list')!;
    expect((await call('update_section', { tripId: trip.id, sectionId: list.id, startLegMode: 'WALK' })).content[0]!.text).toBe(
      'Strecken zu Unterkünften gibt es nur an Tagen',
    );
    const cleared = await call('update_section', {
      tripId: trip.id,
      sectionId: day.id,
      startLegMode: null,
      startLegMinutes: null,
    });
    expect(cleared.data).not.toHaveProperty('startLegMinutes');

    // The day of departure starts at the hotel: the place nearest to it comes first, unless pinned.
    const add = async (placeId: string) =>
      (await call('add_place', { tripId: trip.id, sectionId: lastDay.id, placeId })).data.item.id as string;
    const [belem, alfama, jeronimos] = [await add('mock_belem_tower'), await add('mock_alfama'), await add('mock_jeronimos')];
    const ids = (result: { data: { section: { items: { id: string }[] } } }) => result.data.section.items.map((i) => i.id);
    expect(ids(await call('optimize_day', { tripId: trip.id, sectionId: lastDay.id }))).toEqual([alfama, jeronimos, belem]);
    await call('reorder_items', { tripId: trip.id, sections: [{ sectionId: lastDay.id, itemIds: [belem, alfama, jeronimos] }] });
    expect(ids(await call('optimize_day', { tripId: trip.id, sectionId: lastDay.id, fixStart: true }))).toEqual([
      belem,
      jeronimos,
      alfama,
    ]);
  });

  it('turns API errors into tool errors with the app message, and keeps users apart', async () => {
    const { trip, day } = await plannedTrip();
    const wrong = await call('add_note', { tripId: trip.id, sectionId: day.id, text: 'Koffer packen', type: 'todo' });
    expect(wrong).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: 'Dieser Eintrag passt nicht in diesen Abschnitt' }],
    });
    expect((await call('delete_section', { tripId: trip.id, sectionId: day.id })).content[0]!.text).toMatch(/Tage entstehen/);
    expect((await call('get_trip', { tripId: 'nicht-da' })).isError).toBe(true);

    const other = await new Client(t.app).register('gast@example.com');
    const foreign = ((await other.post('/api/tokens', { name: 'Gast' })).json() as CreatedApiToken).token;
    const response = await post('tools/call', { name: 'get_trip', arguments: { tripId: trip.id } }, `Bearer ${foreign}`);
    expect(response.json().result).toMatchObject({ isError: true, content: [{ text: 'Reise nicht gefunden' }] });
    const edit = await post(
      'tools/call',
      { name: 'update_trip', arguments: { tripId: trip.id, title: 'Gekapert' } },
      `Bearer ${foreign}`,
    );
    expect(edit.json().result.isError).toBe(true);
    expect(((await client.get(`/api/trips/${trip.id}`)).json() as TripDetail).title).toBe(trip.title);
  });

  it('searches places near the trip and works with the saved places list', async () => {
    const { trip, day } = await plannedTrip();
    const found = await call('search_places', { query: 'Belém', tripId: trip.id });
    expect(found.data[0]).toMatchObject({ placeId: expect.stringMatching(/^mock_/), distanceKm: expect.any(Number) });

    const saved = await call('save_place', { placeId: 'mock_jeronimos', notes: 'Kreuzgang!' });
    expect((await call('list_saved_places', { tripId: trip.id })).data).toMatchObject({
      total: 1,
      places: [{ id: saved.data.id }],
    });
    const added = await call('add_saved_place_to_trip', { savedPlaceId: saved.data.id, tripId: trip.id, sectionId: day.id });
    expect(added.data.item).toMatchObject({ placeId: 'mock_jeronimos', notes: 'Kreuzgang!' });
  });

  const fetchTrip = async (id: string) => (await client.get(`/api/trips/${id}`)).json() as TripDetail;
  const mcpHeaders = () => ({
    authorization: `Bearer ${token}`,
    accept: 'application/json, text/event-stream',
    'content-type': 'application/json',
  });

  it('creates and edits trips and sections, and reorders items', async () => {
    const created = await call('create_trip', {
      destinationPlaceId: 'mock_porto_city',
      startDate: '2026-06-01',
      endDate: '2026-06-02',
      title: 'Porto',
    });
    expect(created.data.trip).toMatchObject({ title: 'Porto', timeZone: 'Europe/Lisbon' });
    // Days are named by their date: no empty titles.
    expect(created.data.sections[1]).toEqual({ id: expect.any(String), type: 'day', date: '2026-06-01', itemCount: 0 });
    const tripId = created.data.trip.id as string;

    const updated = await call('update_trip', { tripId, budget: 800, currency: 'CHF', notes: 'Rabelo-Fahrt' });
    expect(updated.data.trip).toMatchObject({ budget: 800, currency: 'CHF', notes: 'Rabelo-Fahrt' });
    const section = await call('create_section', { tripId, type: 'checklist', title: 'Packliste' });
    expect(section.data.sections.map((s: { title?: string }) => s.title)).toContain('Packliste');
    const day = created.data.sections[1].id as string;
    const renamed = await call('update_section', { tripId, sectionId: day, subtitle: 'Ribeira', travelMode: 'WALK' });
    expect(renamed.data).toEqual({
      id: day,
      type: 'day',
      subtitle: 'Ribeira',
      date: '2026-06-01',
      travelMode: 'WALK',
      itemCount: 0,
    });

    const a = (await call('add_place', { tripId, sectionId: day, placeId: 'mock_ribeira' })).data.item.id as string;
    const b = (await call('add_note', { tripId, sectionId: day, text: 'Mittagspause' })).data.item.id as string;
    const reordered = await call('reorder_items', { tripId, sections: [{ sectionId: day, itemIds: [b, a] }] });
    expect(reordered.data[0].items.map((i: { id: string }) => i.id)).toEqual([b, a]);
    expect((await call('delete_section', { tripId, sectionId: section.data.id })).data.sections).toHaveLength(3);
  });

  it('reads place details and recommendations without photo lists', async () => {
    const trip = await client.createTrip();
    const details = await call('get_place_details', { placeId: 'mock_belem_tower' });
    expect(details.data).toMatchObject({ name: 'Torre de Belém', placeId: 'mock_belem_tower' });
    expect(details.data).not.toHaveProperty('photos');
    const recommended = await call('get_recommendations', { tripId: trip.id, category: 'attractions' });
    expect(recommended.data.length).toBeGreaterThan(0);
    expect(recommended.data[0]).toMatchObject({ placeId: expect.stringMatching(/^mock_/) });
  });

  it('manages reservations, expenses and the saved places list', async () => {
    const trip = await client.createTrip();
    const hotel = await call('add_reservation', {
      tripId: trip.id,
      type: 'lodging',
      title: 'Hotel Baixa',
      placeId: 'mock_hotel_baixa',
      startAt: '2026-05-01T15:00',
      endAt: '2026-05-03T11:00',
      cost: 300,
    });
    expect(hotel.data).toMatchObject({ type: 'lodging', cost: 300, place: { placeId: 'mock_hotel_baixa' } });
    const reservationId = hotel.data.id as string;
    const refused = await call('update_reservation', { tripId: trip.id, reservationId, endAt: '2026-04-30T11:00' });
    expect(refused).toMatchObject({ isError: true, content: [{ text: 'Ende liegt vor dem Beginn' }] });
    const coded = await call('update_reservation', { tripId: trip.id, reservationId, confirmationCode: 'AB12' });
    expect(coded.data).toMatchObject({ confirmationCode: 'AB12', cost: 300 });

    const dinner = await call('add_expense', { tripId: trip.id, title: 'Fado-Abend', amount: 45.5, category: 'food' });
    expect(dinner.data.expense).toMatchObject({ title: 'Fado-Abend', amount: 45.5 });
    const expenseId = dinner.data.expense.id as string;
    await call('update_expense', { tripId: trip.id, expenseId, amount: 50 });
    // Reservation costs count under their category, largest first, as in the budget view.
    const { data } = await call('list_expenses', { tripId: trip.id });
    expect(data.summary).toMatchObject({ total: 350, reservationCostsTotal: 300, byCategory: { lodging: 300, food: 50 } });
    expect(Object.keys(data.summary.byCategory)).toEqual(['lodging', 'food']);
    expect(data.summary.fullAmountsTotal).toBeUndefined();
    // Shared costs count with the own part only; the whole amounts stay in the summary.
    await call('update_reservation', { tripId: trip.id, reservationId, costSplit: { people: 3 } });
    const shared = await call('update_expense', { tripId: trip.id, expenseId, split: { share: 20 } });
    expect(shared.data.expense).toMatchObject({ amount: 50, split: { share: 20 }, ownAmount: 20 });
    expect(shared.data.summary).toMatchObject({ total: 120, fullAmountsTotal: 350, byCategory: { lodging: 100, food: 20 } });
    await call('update_reservation', { tripId: trip.id, reservationId, costSplit: null });
    expect((await call('delete_expense', { tripId: trip.id, expenseId })).data.summary.total).toBe(300);
    expect((await call('delete_reservation', { tripId: trip.id, reservationId })).data).toEqual({ deleted: reservationId });
    expect((await fetchTrip(trip.id)).reservations).toEqual([]);

    const saved = await call('save_place', { placeId: 'mock_castelo' });
    expect((await call('delete_saved_place', { savedPlaceId: saved.data.id })).data).toEqual({ deleted: saved.data.id });
    expect((await call('list_saved_places')).data).toEqual({ total: 0, places: [] });
    expect((await call('delete_saved_place', { savedPlaceId: saved.data.id })).isError).toBe(true);
  });

  it('refuses a change as a whole instead of saving part of it', async () => {
    const { trip, day, tower } = await plannedTrip();
    const dayItems = async () => (await fetchTrip(trip.id)).sections.find((s) => s.id === day.id)!.items;
    const addCastle = (times: object) =>
      post('tools/call', {
        name: 'add_place',
        arguments: { tripId: trip.id, sectionId: day.id, placeId: 'mock_castelo', ...times },
      });

    // Times the app would refuse are refused before the place exists.
    for (const times of [{ startTime: '24:00' }, { startTime: '9:00' }, { startTime: '12:00', endTime: '11:00' }]) {
      const body = (await addCastle(times)).json();
      expect(body.result?.isError ?? !!body.error, JSON.stringify(times)).toBe(true);
      expect(await dayItems()).toHaveLength(2);
    }
    // With valid times it is one call: the place comes with them.
    const castle = JSON.parse((await addCastle({ startTime: '09:00', endTime: '10:00' })).json().result.content[0].text);
    expect(castle.item).toMatchObject({ startTime: '09:00', endTime: '10:00' });

    const note = (await call('add_note', { tripId: trip.id, sectionId: day.id, text: 'Original' })).data.item.id as string;
    const noteLeg = await call('update_item', { tripId: trip.id, itemId: note, text: 'Geändert', legModeToNext: 'WALK' });
    expect(noteLeg).toMatchObject({
      isError: true,
      content: [{ text: 'Strecken gibt es nur zwischen zwei Orten dieser Reise' }],
    });

    const places = (await dayItems()).filter((i) => i.place);
    const last = places[places.length - 1]!;
    const lastLeg = await call('update_item', { tripId: trip.id, itemId: last.id, startTime: '09:30', legModeToNext: 'WALK' });
    expect(lastLeg.content[0]!.text).toBe('Nach diesem Ort folgt in seinem Abschnitt kein weiterer Ort');

    const checklist = await client.post(`/api/trips/${trip.id}/sections`, { type: 'checklist', title: 'Packliste' });
    const checklistId = (checklist.json() as { id: string }).id;
    const wrongSection = await call('update_item', { tripId: trip.id, itemId: tower.id, notes: 'Neu', sectionId: checklistId });
    expect(wrongSection.content[0]!.text).toBe('Dieser Eintrag passt nicht in diesen Abschnitt');

    const backwards = await call('update_item', { tripId: trip.id, itemId: last.id, endTime: '08:00', notes: 'Neu' });
    expect(backwards.content[0]!.text).toBe('Endzeit liegt vor der Startzeit');

    const items = await dayItems();
    expect(items.find((i) => i.id === note)).toMatchObject({ text: 'Original' });
    expect(items.find((i) => i.id === last.id)).toMatchObject({ startTime: '09:00', notes: '', legMode: null });
    expect(items.find((i) => i.id === tower.id)).toMatchObject({ notes: '' });

    // A leg mode for the place that follows after the move works in the same call.
    const moved = await call('update_item', { tripId: trip.id, itemId: last.id, position: 0, legModeToNext: 'BICYCLE' });
    expect(moved.data.item).toMatchObject({ legModeToNext: 'BICYCLE' });
    expect(moved.data.section.items[0].id).toBe(last.id);
  });

  it('acknowledges notifications, answers broken JSON in JSON-RPC and refuses other methods', async () => {
    const headers = mcpHeaders();
    const notify = { jsonrpc: '2.0', method: 'notifications/initialized' };
    expect((await t.app.inject({ method: 'POST', url: '/mcp', headers, payload: notify })).statusCode).toBe(202);
    const broken = await t.app.inject({ method: 'POST', url: '/mcp', headers, payload: '{"jsonrpc":' });
    expect(broken.statusCode).toBe(400);
    expect(broken.json()).toEqual({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null });
    expect((await t.app.inject({ method: 'POST', url: '/mcp', headers, payload: '' })).json().error.code).toBe(-32700);
    const huge = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { padding: 'x'.repeat(1024 * 1024) } };
    const tooLarge = await t.app.inject({ method: 'POST', url: '/mcp', headers, payload: huge });
    expect(tooLarge.statusCode).toBe(413);
    expect(tooLarge.json()).toEqual({ jsonrpc: '2.0', error: { code: -32600, message: 'Request too large' }, id: null });
    for (const method of ['PUT', 'PATCH'] as const) {
      expect((await t.app.inject({ method, url: '/mcp', headers, payload: {} })).statusCode).toBe(405);
    }
  });

  it('calls the API with the caller’s address, and limits the endpoint per address', async () => {
    const trip = await client.createTrip();
    const inject = vi.spyOn(t.app, 'inject');
    const viaMcp = (id: number) =>
      t.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: mcpHeaders(),
        remoteAddress: '203.0.113.7',
        payload: { jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_trip', arguments: { tripId: trip.id } } },
      });
    expect((await viaMcp(1)).statusCode).toBe(200);
    const inner = (inject.mock.calls as unknown as [{ url: string; remoteAddress?: string }][]).map(([options]) => options);
    expect(inner.filter((o) => o.url !== '/mcp')).toEqual([
      expect.objectContaining({ url: `/api/trips/${trip.id}`, remoteAddress: '203.0.113.7' }),
    ]);
    inject.mockRestore();

    for (let i = 2; i <= 120; i++) await viaMcp(i);
    const limited = await viaMcp(121);
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 }, id: null });
    expect(limited.headers['retry-after']).toBeDefined();
    expect((await post('tools/list')).statusCode).toBe(200);
  });

  it('chooses a leg’s lines by code or name, and says when a code is ambiguous', async () => {
    const { trip, day } = await plannedTrip();
    const [tower, alfama] = trip.sections.find((s) => s.id === day.id)!.items;
    const ends = { tripId: trip.id, fromId: tower!.id, toId: alfama!.id };
    const set = await call('set_leg_lines', { ...ends, lines: ['JY', 'Ginza'] });
    expect(set.isError, set.content[0]!.text).toBeFalsy();
    expect(set.data.lineIds).toEqual(['rm1139468', 'rm8026077']);
    const stored = (await client.get(`/api/trips/${trip.id}`)).json() as TripDetail;
    expect(stored.legLines).toEqual([{ fromId: tower!.id, toId: alfama!.id, lineIds: ['rm1139468', 'rm8026077'] }]);
    // "G" is the Ginza Line before Yokohama's Green Line; "JO" names several JR lines.
    expect((await call('set_leg_lines', { ...ends, lines: ['G'] })).data.lineIds).toEqual(['rm8026077']);
    // Tokyo Metro written in Japanese or English: still Tokyo's Yurakucho Line, not Osaka's.
    const yurakucho = transitLine((await call('set_leg_lines', { ...ends, lines: ['Y'] })).data.lineIds[0])!;
    expect(`${yurakucho.operator} ${yurakucho.nameEn}`).toMatch(/東京|Tokyo/);
    const ambiguous = await call('set_leg_lines', { ...ends, lines: ['JO'] });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.content[0]!.text).toContain('mehrdeutig');
    expect((await call('set_leg_lines', { ...ends, lines: null })).data.lineIds).toBeNull();
  });
});
