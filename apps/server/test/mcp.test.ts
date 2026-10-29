import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CreatedApiToken, TripDetail } from '@itinera/shared';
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

  it('adds places, routes and optimizes a day', async () => {
    const { trip, day } = await plannedTrip();
    const added = await call('add_place', { tripId: trip.id, sectionId: day.id, placeId: 'mock_jeronimos', startTime: '15:00' });
    expect(added.data.item).toMatchObject({ name: 'Mosteiro dos Jerónimos', startTime: '15:00' });

    const route = await call('get_day_route', { tripId: trip.id, sectionId: day.id });
    expect(route.data.legs).toHaveLength(2);
    expect(route.data.legs[0]).toMatchObject({ mode: 'DRIVE', estimated: true });
    expect(route.data.legs[0]).not.toHaveProperty('polyline');

    const optimized = await call('optimize_day', { tripId: trip.id, sectionId: day.id });
    expect(optimized.data.previousOrder).toHaveLength(3);
    expect(optimized.data.section.items).toHaveLength(3);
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
});
