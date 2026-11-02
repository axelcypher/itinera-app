import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaceDetails, SectionRoute, TripDetail, TripMutationResult } from '@itinera/shared';
import { loadConfig } from '../src/config';
import { migrate, openDatabase } from '../src/db/database';
import { migrations } from '../src/db/migrations';
import type { PlacesProvider } from '../src/places/provider';
import { PlacesService } from '../src/places/service';
import { Client, createTestApp, type TestApp } from './helpers';

const days = (trip: TripDetail) => trip.sections.filter((s) => s.type === 'day');
const silentLog = { warn: vi.fn(), info: vi.fn(), error: vi.fn() } as never;

describe('items, undo and expenses', () => {
  let t: TestApp;
  let client: Client;
  beforeEach(async () => {
    t = await createTestApp();
    client = await new Client(t.app).register();
  });
  afterEach(() => t.close());

  const addPlace = async (tripId: string, sectionId: string, placeId: string) =>
    (
      await client.post(`/api/trips/${tripId}/sections/${sectionId}/items`, { type: 'place', placeId })
    ).json() as TripMutationResult;

  it('restores several deleted items in their original order', async () => {
    const trip = await client.createTrip();
    const day = days(trip)[0]!;
    const ids: string[] = [];
    for (const placeId of ['mock_castelo', 'mock_alfama', 'mock_lx_factory', 'mock_belem_tower']) {
      ids.push((await addPlace(trip.id, day.id, placeId)).id!);
    }
    const [, b, c] = ids;
    await client.delete(`/api/trips/${trip.id}/items/${b}`);
    await client.delete(`/api/trips/${trip.id}/items/${c}`);
    await client.post(`/api/trips/${trip.id}/items/${c}/restore`);
    const restored = (await client.post(`/api/trips/${trip.id}/items/${b}/restore`)).json().trip as TripDetail;
    expect(days(restored)[0]!.items.map((i) => i.id)).toEqual(ids);
  });

  it('keeps an expense editable while its place sits in the undo bin', async () => {
    const trip = await client.createTrip();
    const { id: itemId } = await addPlace(trip.id, days(trip)[0]!.id, 'mock_castelo');
    const created = await client.post(`/api/trips/${trip.id}/expenses`, {
      title: 'Eintritt',
      amount: 15,
      category: 'sightseeing',
      itemId,
    });
    const expenseId = created.json().id as string;
    await client.delete(`/api/trips/${trip.id}/items/${itemId}`);
    const edited = await client.patch(`/api/trips/${trip.id}/expenses/${expenseId}`, {
      title: 'Eintritt Burg',
      amount: 15,
      itemId,
    });
    expect(edited.statusCode).toBe(200);
    // A new link to a deleted place is still refused.
    const relinked = await client.post(`/api/trips/${trip.id}/expenses`, { title: 'x', amount: 1, category: 'food', itemId });
    expect(relinked.statusCode).toBe(400);
  });

  it('binds a leg mode to its pair: reorder away and back, delete and undo', async () => {
    const trip = await client.createTrip();
    const day = days(trip)[0]!;
    const { id: a } = await addPlace(trip.id, day.id, 'mock_castelo');
    const { id: b } = await addPlace(trip.id, day.id, 'mock_alfama');
    const { id: c } = await addPlace(trip.id, day.id, 'mock_lx_factory');
    const modes = async () =>
      ((await client.get(`/api/trips/${trip.id}/sections/${day.id}/route`)).json() as SectionRoute).segments.map((s) => s.mode);
    const order = (itemIds: string[]) =>
      client.put(`/api/trips/${trip.id}/items/order`, { sections: [{ sectionId: day.id, itemIds }] });

    await client.patch(`/api/trips/${trip.id}/items/${a}`, { legMode: 'WALK', legTo: b });
    expect(await modes()).toEqual(['WALK', 'DRIVE']);
    await order([a!, c!, b!]);
    expect(await modes()).toEqual(['DRIVE', 'DRIVE']);
    await order([a!, b!, c!]);
    expect(await modes()).toEqual(['WALK', 'DRIVE']);

    await client.delete(`/api/trips/${trip.id}/items/${b}`);
    expect(await modes()).toEqual(['DRIVE']);
    await addPlace(trip.id, day.id, 'mock_belem_tower');
    await client.post(`/api/trips/${trip.id}/items/${b}/restore`);
    expect((await modes())[0]).toBe('WALK');

    await client.patch(`/api/trips/${trip.id}/items/${a}`, { legMode: null });
    const cleared = (await client.get(`/api/trips/${trip.id}`)).json() as TripDetail;
    expect(days(cleared)[0]!.items[0]).toMatchObject({ legMode: null, legTo: null });
  });

  it('validates leg modes and their target', async () => {
    const trip = await client.createTrip();
    const day = days(trip)[0]!;
    const { id: a } = await addPlace(trip.id, day.id, 'mock_castelo');
    const { id: note } = (
      await client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'note', text: 'x' })
    ).json();
    expect((await client.patch(`/api/trips/${trip.id}/items/${a}`, { legMode: 'WALK' })).statusCode).toBe(400);
    expect((await client.patch(`/api/trips/${trip.id}/items/${a}`, { legMode: 'WALK', legTo: note })).statusCode).toBe(400);
    // A target alone, a leg to itself, or a leg starting at a note make no sense.
    const { id: b } = await addPlace(trip.id, day.id, 'mock_alfama');
    expect((await client.patch(`/api/trips/${trip.id}/items/${a}`, { legTo: b })).statusCode).toBe(400);
    expect((await client.patch(`/api/trips/${trip.id}/items/${a}`, { legMode: 'WALK', legTo: a })).statusCode).toBe(400);
    expect((await client.patch(`/api/trips/${trip.id}/items/${note}`, { legMode: 'WALK', legTo: b })).statusCode).toBe(400);
    expect((await client.patch(`/api/trips/${trip.id}/items/${a}`, { legMode: 'WALK', legTo: b })).statusCode).toBe(200);
  });

  it('routes with the leg modes the client shows', async () => {
    const trip = await client.createTrip();
    const day = days(trip)[0]!;
    const { id: a } = await addPlace(trip.id, day.id, 'mock_castelo');
    const { id: b } = await addPlace(trip.id, day.id, 'mock_alfama');
    const base = `/api/trips/${trip.id}/sections/${day.id}/route?items=${a},${b}`;
    const route = (await client.get(`${base}&modes=TRANSIT,`)).json() as SectionRoute;
    expect(route.segments.map((s) => s.mode)).toEqual(['TRANSIT']);
    expect((await client.get(`${base}&modes=TRANSIT`)).statusCode).toBe(400);
    expect((await client.get(`${base}&modes=FLY,`)).statusCode).toBe(400);
  });

  it('keeps unmentioned items of both sections in a cross-section move', async () => {
    const trip = await client.createTrip();
    const [day1, day2] = days(trip);
    const { id: a } = await addPlace(trip.id, day1!.id, 'mock_castelo');
    const { id: b } = await addPlace(trip.id, day1!.id, 'mock_alfama');
    const { id: c } = await addPlace(trip.id, day2!.id, 'mock_lx_factory');
    // The client did not know about b and c yet and moves a into day 2.
    const moved = (
      await client.put(`/api/trips/${trip.id}/items/order`, {
        sections: [
          { sectionId: day1!.id, itemIds: [] },
          { sectionId: day2!.id, itemIds: [a!] },
        ],
      })
    ).json().trip as TripDetail;
    expect(days(moved)[0]!.items.map((i) => i.id)).toEqual([b]);
    expect(days(moved)[1]!.items.map((i) => i.id)).toEqual([a, c]);
  });

  describe('travel times entered by hand', () => {
    const setup = async () => {
      const trip = await client.createTrip();
      const day = days(trip)[0]!;
      const { id: a } = await addPlace(trip.id, day.id, 'mock_castelo');
      const { id: b } = await addPlace(trip.id, day.id, 'mock_alfama');
      const { id: c } = await addPlace(trip.id, day.id, 'mock_lx_factory');
      const route = async (query = '') =>
        (await client.get(`/api/trips/${trip.id}/sections/${day.id}/route${query}`)).json() as SectionRoute;
      const patch = (itemId: string, body: object) => client.patch(`/api/trips/${trip.id}/items/${itemId}`, body);
      const order = (itemIds: string[]) =>
        client.put(`/api/trips/${trip.id}/items/order`, { sections: [{ sectionId: day.id, itemIds }] });
      const stored = async () => days((await client.get(`/api/trips/${trip.id}`)).json() as TripDetail)[0]!.items;
      return { trip, day, a: a!, b: b!, c: c!, route, patch, order, stored };
    };

    it('replaces the leg’s duration, keeps its distance and flags it; clearing brings the route back', async () => {
      const { a, b, day, route, patch, stored } = await setup();
      const automatic = (await route()).segments[0]!;
      expect(automatic.manual).toBe(false);

      const set = await patch(a, { legMinutes: 135, legMinutesTo: b, legMinutesMode: day.travelMode });
      expect(set.statusCode).toBe(200);
      expect((await stored())[0]).toMatchObject({ legMinutes: 135, legMinutesTo: b, legMinutesMode: day.travelMode });
      const [manual, other] = (await route()).segments;
      expect(manual).toMatchObject({
        durationSeconds: 135 * 60,
        manual: true,
        distanceMeters: automatic.distanceMeters,
        estimated: automatic.estimated,
      });
      expect(other!.manual).toBe(false);

      expect((await patch(a, { legMinutes: null })).statusCode).toBe(200);
      expect((await stored())[0]).toMatchObject({ legMinutes: null, legMinutesTo: null, legMinutesMode: null });
      expect((await route()).segments[0]).toEqual(automatic);
    });

    it('applies only while the same place follows and the leg keeps its mode', async () => {
      const { a, b, c, day, trip, route, patch, order } = await setup();
      await patch(a, { legMinutes: 50, legMinutesTo: b, legMinutesMode: 'DRIVE' });
      const firstLeg = async () => (await route()).segments[0]!;

      await order([a, c, b]);
      expect((await firstLeg()).manual).toBe(false);
      await order([a, b, c]);
      expect(await firstLeg()).toMatchObject({ manual: true, durationSeconds: 3000 });

      // Another mode for the leg, or for the whole day: the time was read for the old one.
      await patch(a, { legMode: 'WALK', legTo: b });
      expect(await firstLeg()).toMatchObject({ mode: 'WALK', manual: false });
      await patch(a, { legMode: null });
      expect((await firstLeg()).manual).toBe(true);
      await client.patch(`/api/trips/${trip.id}/sections/${day.id}`, { travelMode: 'TRANSIT' });
      expect(await firstLeg()).toMatchObject({ mode: 'TRANSIT', manual: false });

      // A time entered for another mode leaves this one alone, and applies as soon as the leg has it.
      await patch(a, { legMinutes: 20, legMinutesTo: b, legMinutesMode: 'BICYCLE' });
      expect(await firstLeg()).toMatchObject({ mode: 'TRANSIT', manual: false });
      await patch(a, { legMode: 'BICYCLE', legTo: b });
      expect(await firstLeg()).toMatchObject({ mode: 'BICYCLE', manual: true, durationSeconds: 1200 });

      // Deleting the next place breaks the pair; undo restores it.
      await client.delete(`/api/trips/${trip.id}/items/${b}`);
      expect((await firstLeg()).manual).toBe(false);
      await client.post(`/api/trips/${trip.id}/items/${b}/restore`);
      expect((await firstLeg()).manual).toBe(true);
    });

    it('stores a time for the leg the client showed, even when the plan has moved on meanwhile', async () => {
      const { a, b, c, day, trip, route, patch, order, stored } = await setup();
      const firstLeg = async () => (await route()).segments[0]!;
      // Another tab reorders to a, c, b; this one still shows a → b by car and enters 50 minutes.
      await order([a, c, b]);
      expect((await patch(a, { legMinutes: 50, legMinutesTo: b, legMinutesMode: 'DRIVE' })).statusCode).toBe(200);
      expect((await stored())[0]).toMatchObject({ legMinutes: 50, legMinutesTo: b });
      expect(await firstLeg()).toMatchObject({ toItemId: c, manual: false });
      await order([a, b, c]);
      expect(await firstLeg()).toMatchObject({ toItemId: b, manual: true, durationSeconds: 3000 });

      // The day went to transit elsewhere; a car time entered in the stale tab stays a car time.
      await client.patch(`/api/trips/${trip.id}/sections/${day.id}`, { travelMode: 'TRANSIT' });
      await patch(a, { legMinutes: 40, legMinutesTo: b, legMinutesMode: 'DRIVE' });
      expect(await firstLeg()).toMatchObject({ mode: 'TRANSIT', manual: false });
    });

    it('needs a leg between two places of the trip and whole minutes from 1 to 5999', async () => {
      const { a, b, c, trip, day, patch } = await setup();
      const { id: note } = (
        await client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'note', text: 'x' })
      ).json();
      const other = (await client.createTrip()).id;
      const { id: elsewhere } = await addPlace(
        other,
        days((await client.get(`/api/trips/${other}`)).json())[0]!.id,
        'mock_castelo',
      );
      const leg = { legMinutesTo: b, legMinutesMode: 'DRIVE' };
      const fromNote = await patch(note, { legMinutes: 30, ...leg });
      expect(fromNote.statusCode).toBe(400);
      expect(fromNote.json().message).toBe('Fahrzeiten gibt es nur für Strecken zwischen zwei Orten dieser Reise');
      for (const to of [a, note, elsewhere]) {
        expect((await patch(a, { legMinutes: 30, legMinutesTo: to, legMinutesMode: 'DRIVE' })).statusCode, to).toBe(400);
      }
      // Without its leg, or a leg without a time.
      expect((await patch(a, { legMinutes: 30 })).statusCode).toBe(400);
      expect((await patch(a, { legMinutes: 30, legMinutesTo: b })).statusCode).toBe(400);
      expect((await patch(a, leg)).statusCode).toBe(400);
      for (const legMinutes of [0, 6000, 2.5, '30']) expect((await patch(a, { legMinutes, ...leg })).statusCode).toBe(400);
      expect((await patch(a, { legMinutes: 5999, ...leg })).statusCode).toBe(200);
      // Clearing is always fine.
      expect((await patch(c, { legMinutes: null })).statusCode).toBe(200);
    });

    it('routes with the times the client shows', async () => {
      const { a, b, c, trip, day, route } = await setup();
      const segments = (await route(`?items=${a},${b},${c}&modes=,,&minutes=90,,`)).segments;
      expect(segments.map((s) => [s.manual, s.durationSeconds === 5400])).toEqual([
        [true, true],
        [false, false],
      ]);
      const base = `/api/trips/${trip.id}/sections/${day.id}/route?items=${a},${b}`;
      expect((await client.get(`${base}&minutes=90`)).statusCode).toBe(400);
      expect((await client.get(`${base}&minutes=0,`)).statusCode).toBe(400);
    });
  });

  it('rejects duplicate ids in a route request and accepts upper-case ids', async () => {
    const trip = await client.createTrip();
    const day = days(trip)[0]!;
    const { id: a } = await addPlace(trip.id, day.id, 'mock_castelo');
    const { id: b } = await addPlace(trip.id, day.id, 'mock_alfama');
    const base = `/api/trips/${trip.id}/sections/${day.id}/route`;
    expect((await client.get(`${base}?items=${a},${a}`)).statusCode).toBe(400);
    const upper = await client.get(`${base}?items=${a!.toUpperCase()},${b!.toUpperCase()}`);
    expect(upper.statusCode).toBe(200);
    expect(upper.json().segments).toHaveLength(1);
  });
});

describe('expired photo names', () => {
  it('looks a stale name up once and writes the new one into stored places and covers', async () => {
    const db = openDatabase(':memory:');
    migrate(db);
    db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.cd', 'A', 'x', 'now')").run();
    db.prepare(
      `INSERT INTO trips (id, owner_id, title, destination_name, destination_lat, destination_lng, start_date, end_date, cover_photo_name, created_at, updated_at)
       VALUES ('t', 'u', 'T', 'X', 0, 0, '2026-01-01', '2026-01-01', 'places/ChIJ123456789/photos/old', 'now', 'now')`,
    ).run();
    db.prepare("INSERT INTO sections (id, trip_id, type, position) VALUES ('s', 't', 'list', 0)").run();
    db.prepare(
      `INSERT INTO items (id, trip_id, section_id, type, position, place_json, created_at)
       VALUES ('i', 't', 's', 'place', 0, '{"name":"Castelo","photoName":"places/ChIJ123456789/photos/old"}', 'now')`,
    ).run();

    const details = vi.fn(async () => ({ photoName: 'places/ChIJ123456789/photos/new' }) as PlaceDetails);
    const photoUrl = vi.fn(async (name: string) => (name.endsWith('/new') ? 'https://lh3.googleusercontent.com/new' : null));
    const provider = { name: 'google', details, photoUrl } as unknown as PlacesProvider;

    const url = await new PlacesService(db, provider, 'de', silentLog).photoUrl('places/ChIJ123456789/photos/old', 400);
    expect(url).toBe('https://lh3.googleusercontent.com/new');
    const stored = JSON.parse(
      (db.prepare("SELECT place_json FROM items WHERE id = 'i'").get() as { place_json: string }).place_json,
    );
    expect(stored.photoName).toBe('places/ChIJ123456789/photos/new');
    const cover = (db.prepare("SELECT cover_photo_name AS c FROM trips WHERE id = 't'").get() as { c: string }).c;
    expect(cover).toBe('places/ChIJ123456789/photos/new');

    // A fresh service (no memory cache, e.g. after a restart) follows the alias without a details call.
    await new PlacesService(db, provider, 'de', silentLog).photoUrl('places/ChIJ123456789/photos/old', 800);
    expect(details).toHaveBeenCalledTimes(1);
  });

  it('also renames rows that hold an alias which expired in turn', async () => {
    const db = openDatabase(':memory:');
    migrate(db);
    db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.cd', 'A', 'x', 'now')").run();
    db.prepare(
      `INSERT INTO trips (id, owner_id, title, destination_name, destination_lat, destination_lng, start_date, end_date, cover_photo_name, created_at, updated_at)
       VALUES ('t', 'u', 'T', 'X', 0, 0, '2026-01-01', '2026-01-01', 'places/ChIJ123456789/photos/b', 'now', 'now')`,
    ).run();
    // Earlier: a -> b. Now b has expired too and c is current.
    db.prepare(
      "INSERT INTO api_cache (cache_key, data_json, fetched_at) VALUES ('photo-alias:places/ChIJ123456789/photos/a', ?, ?)",
    ).run(JSON.stringify('places/ChIJ123456789/photos/b'), new Date().toISOString());
    const details = vi.fn(async () => ({ photoName: 'places/ChIJ123456789/photos/c' }) as PlaceDetails);
    const photoUrl = vi.fn(async (name: string) => (name.endsWith('/c') ? 'https://lh3.googleusercontent.com/c' : null));
    const provider = { name: 'google', details, photoUrl } as unknown as PlacesProvider;
    db.prepare("INSERT INTO api_cache (cache_key, data_json, fetched_at) VALUES ('search:y', ?, ?)").run(
      JSON.stringify([{ photoName: 'places/ChIJ123456789/photos/a' }]),
      new Date().toISOString(),
    );
    expect(await new PlacesService(db, provider, 'de', silentLog).photoUrl('places/ChIJ123456789/photos/a', 400)).toBe(
      'https://lh3.googleusercontent.com/c',
    );
    const cover = (db.prepare("SELECT cover_photo_name AS c FROM trips WHERE id = 't'").get() as { c: string }).c;
    expect(cover).toBe('places/ChIJ123456789/photos/c');
  });
});

describe('HTTP behaviour behind a proxy', () => {
  const login = (t: TestApp, xff: string) =>
    t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-requested-with': 'itinera', 'x-forwarded-for': xff },
      payload: { email: 'x@example.com', password: 'x' },
    });

  it('counts rate limits per forwarded client when one proxy hop is trusted', async () => {
    const t = await createTestApp({ TRUST_PROXY: '1', COOKIE_SECURE: 'false' });
    try {
      const statuses: number[] = [];
      // The spoofed left entry stays the same; the hop Traefik adds differs per client.
      for (let i = 0; i < 12; i++) statuses.push((await login(t, `9.9.9.9, 10.0.0.${i}`)).statusCode);
      expect(statuses).not.toContain(429);
    } finally {
      await t.close();
    }
  });

  it('ignores forwarded addresses when no proxy is trusted', async () => {
    const t = await createTestApp();
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) statuses.push((await login(t, `10.0.0.${i}`)).statusCode);
      expect(statuses).toContain(429);
    } finally {
      await t.close();
    }
  });

  it('sends a renewed cookie when a session passes half its lifetime', async () => {
    const t = await createTestApp();
    try {
      const client = await new Client(t.app).register();
      t.db.prepare('UPDATE sessions SET expires_at = ?').run(new Date(Date.now() + 2 * 86_400_000).toISOString());
      const me = await client.get('/api/auth/me');
      const cookie = me.cookies.find((c) => c.name === 'itinera_session');
      expect(cookie?.expires?.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    } finally {
      await t.close();
    }
  });
});

describe('configuration of keys and proxies', () => {
  it('validates proxy addresses properly', () => {
    expect(() => loadConfig({ TRUST_PROXY: 'abc' })).toThrow(/TRUST_PROXY/);
    expect(() => loadConfig({ TRUST_PROXY: '1.2.3' })).toThrow(/TRUST_PROXY/);
    expect(() => loadConfig({ TRUST_PROXY: '10.0.0.0/33' })).toThrow(/TRUST_PROXY/);
    expect(loadConfig({ TRUST_PROXY: 'loopback, 172.16.0.0/12, ::1' }).trustProxy).toEqual(['loopback', '172.16.0.0/12', '::1']);
  });

  it('keeps the server key out of the browser in production unless explicitly allowed', () => {
    expect(loadConfig({ NODE_ENV: 'production', GOOGLE_MAPS_API_KEY: 'server' }).googleBrowserKey).toBeNull();
    expect(
      loadConfig({ NODE_ENV: 'production', GOOGLE_MAPS_API_KEY: 'server', GOOGLE_MAPS_SHARE_SERVER_KEY: 'true' }),
    ).toMatchObject({
      googleBrowserKey: 'server',
      browserKeyIsServerKey: true,
    });
    expect(loadConfig({ NODE_ENV: 'production', GOOGLE_MAPS_API_KEY: 's', GOOGLE_MAPS_BROWSER_KEY: 'b' }).googleBrowserKey).toBe(
      'b',
    );
  });
});

describe('migration 12 (travel time per leg)', () => {
  it('adds empty columns to existing items and keeps out-of-range values out', () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      migrations.filter((m) => m.id < 12),
    );
    db.exec(`INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now')`);
    db.exec(`INSERT INTO trips (id, owner_id, title, destination_name, destination_lat, destination_lng, start_date, end_date, created_at, updated_at)
             VALUES ('t', 'u', 'T', 'X', 0, 0, '2026-01-01', '2026-01-01', 'now', 'now')`);
    db.exec(`INSERT INTO sections (id, trip_id, type, position) VALUES ('s', 't', 'day', 0)`);
    db.exec(`INSERT INTO items (id, trip_id, section_id, type, position, created_at) VALUES ('i', 't', 's', 'place', 0, 'now')`);
    expect(
      migrate(
        db,
        migrations.filter((m) => m.id <= 12),
      ),
    ).toEqual([12]);
    expect(db.prepare('SELECT leg_minutes, leg_minutes_to, leg_minutes_mode FROM items').get()).toEqual({
      leg_minutes: null,
      leg_minutes_to: null,
      leg_minutes_mode: null,
    });
    db.exec(`UPDATE items SET leg_minutes = 135, leg_minutes_to = 'j', leg_minutes_mode = 'TRANSIT'`);
    expect(() => db.exec('UPDATE items SET leg_minutes = 0')).toThrow(/CHECK/);
    expect(() => db.exec('UPDATE items SET leg_minutes = 6000')).toThrow(/CHECK/);
    expect(() => db.exec(`UPDATE items SET leg_minutes_mode = 'FLY'`)).toThrow(/CHECK/);
    db.close();
  });
});
