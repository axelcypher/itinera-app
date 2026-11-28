import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PlaceDetails, TripDetail } from '@itinera/shared';
import { migrate, openDatabase } from '../src/db/database';
import { MockPlacesProvider } from '../src/places/mock';
import type { PlacesProvider } from '../src/places/provider';
import { PlacesService } from '../src/places/service';
import { Client, createTestApp } from './helpers';

const silentLog = { warn: vi.fn(), info: vi.fn(), error: vi.fn() } as never;

/** A provider whose details lookup for one place waits until released, and reports when it started. */
function gatedProvider(gatedId: string) {
  let release!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const started = new Promise<void>((resolve) => (entered = resolve));
  const mock = new MockPlacesProvider();
  const provider: PlacesProvider = {
    name: 'mock',
    autocomplete: (r) => mock.autocomplete(r),
    textSearch: (r) => mock.textSearch(r),
    photoUrl: () => mock.photoUrl(),
    route: () => mock.route(),
    details: async (id) => {
      if (id === gatedId) {
        entered();
        await gate;
      }
      return mock.details(id);
    },
  };
  return { provider, release, started };
}

describe('deletes racing a Google lookup', () => {
  it('answers 404 when the section disappears while a new place is looked up', async () => {
    const { provider, release, started } = gatedProvider('mock_castelo');
    const t = await createTestApp({}, provider);
    try {
      const client = await new Client(t.app).register();
      const trip = await client.createTrip();
      const list = trip.sections.find((s) => s.type === 'list')!;
      const adding = client.post(`/api/trips/${trip.id}/sections/${list.id}/items`, { type: 'place', placeId: 'mock_castelo' });
      // Proves the request passed its own existence check and waits inside the lookup.
      await started;
      await client.delete(`/api/trips/${trip.id}/sections/${list.id}`);
      release();
      const response = await adding;
      expect(response.statusCode).toBe(404);
      expect(response.json().message).toBe('Der Eintrag existiert nicht mehr');
    } finally {
      await t.close();
    }
  });

  it('answers 404 when the reservation is deleted while its new place is looked up', async () => {
    const { provider, release, started } = gatedProvider('mock_hotel_baixa');
    const t = await createTestApp({}, provider);
    try {
      const client = await new Client(t.app).register();
      const trip = await client.createTrip();
      const { id } = (await client.post(`/api/trips/${trip.id}/reservations`, { type: 'lodging', title: 'Hotel' })).json();
      const editing = client.patch(`/api/trips/${trip.id}/reservations/${id}`, { placeId: 'mock_hotel_baixa' });
      await started;
      await client.delete(`/api/trips/${trip.id}/reservations/${id}`);
      release();
      expect((await editing).statusCode).toBe(404);
      const after = (await client.get(`/api/trips/${trip.id}`)).json() as TripDetail;
      expect(after.reservations).toEqual([]);
    } finally {
      await t.close();
    }
  });
});

describe('photos that cannot be refreshed', () => {
  const setup = (details: PlacesProvider['details']) => {
    const db = openDatabase(':memory:');
    migrate(db);
    const photoUrl = vi.fn(async () => null);
    const provider = { name: 'google', details: vi.fn(details), photoUrl } as unknown as PlacesProvider;
    // The stale name was handed out by an earlier (cached) search, as in real use.
    db.prepare("INSERT INTO api_cache (cache_key, data_json, fetched_at) VALUES ('search:x', ?, ?)").run(
      JSON.stringify([{ photoName: 'places/ChIJ123456789/photos/gone' }]),
      new Date().toISOString(),
    );
    return { places: new PlacesService(db, provider, 'de', silentLog), provider, db };
  };

  it('does not spend a lookup on photo names it never handed out', async () => {
    const { places, provider } = setup(async () => ({ photoName: 'places/ChIJ123456789/photos/new' }) as unknown as PlaceDetails);
    expect(await places.photoUrl('places/ChIJmadeup0001/photos/forged', 400)).toBeNull();
    expect(provider.details).not.toHaveBeenCalled();
  });

  it('remembers a place without photos instead of paying a lookup per view', async () => {
    const { places, provider } = setup(async () => ({ photoName: null }) as unknown as PlaceDetails);
    for (let i = 0; i < 4; i++) expect(await places.photoUrl('places/ChIJ123456789/photos/gone', 400)).toBeNull();
    expect(provider.details).toHaveBeenCalledTimes(1);
    expect(provider.photoUrl).toHaveBeenCalledTimes(1);
  });

  it('shares one refresh between parallel requests for several sizes', async () => {
    const { places, provider } = setup(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { photoName: null } as unknown as PlaceDetails;
    });
    await Promise.all([400, 800, 1200].map((w) => places.photoUrl('places/ChIJ123456789/photos/gone', w)));
    expect(provider.details).toHaveBeenCalledTimes(1);
  });
});

describe('static files', () => {
  it('answers missing assets with 404 and page routes with the app shell', async () => {
    const web = fs.mkdtempSync(path.join(os.tmpdir(), 'itinera-web-'));
    fs.mkdirSync(path.join(web, 'assets'));
    fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html><div id="root"></div>');
    fs.writeFileSync(path.join(web, 'assets', 'index-abc.js'), 'console.log(1)');
    fs.writeFileSync(path.join(web, 'icon-192.png'), 'png');
    const t = await createTestApp({ WEB_DIST: web });
    try {
      const get = (url: string, method: 'GET' | 'HEAD' = 'GET') => t.app.inject({ method, url });
      expect((await get('/trips/123')).headers['content-type']).toMatch(/text\/html/);
      expect((await get('/trips/123', 'HEAD')).statusCode).toBe(200);
      expect((await get('/assets/index-abc.js')).statusCode).toBe(200);
      expect((await get('/assets/index-old.js')).statusCode).toBe(404);
      expect((await get('/favicon.ico')).statusCode).toBe(404);
      // App icons may be embedded elsewhere (homelab dashboard), everything else stays same-origin.
      expect((await get('/icon-192.png')).headers['cross-origin-resource-policy']).toBe('cross-origin');
      expect((await get('/assets/index-abc.js')).headers['cross-origin-resource-policy']).toBe('same-origin');
      // An MCP client looking for OAuth metadata after a 401 must not get the app shell.
      for (const url of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server/mcp']) {
        const response = await get(url);
        expect(response.statusCode, url).toBe(404);
        expect(response.json()).toMatchObject({ error: 'not_found' });
      }
      expect((await get('/%61pi/unknown')).json().error).toBe('not_found');
      // A public presentation link is a secret: never indexed, unlike the app's other pages.
      expect((await get(`/share/${'t'.repeat(43)}`)).headers['x-robots-tag']).toBe('noindex, nofollow');
      expect((await get('/trips/123')).headers['x-robots-tag']).toBeUndefined();
    } finally {
      await t.close();
      fs.rmSync(web, { recursive: true, force: true });
    }
  });
});

describe('photo refresh when the cached details are stale too', () => {
  it('looks the place up again when the cached details point at an expired photo as well', async () => {
    const db = openDatabase(':memory:');
    migrate(db);
    const now = new Date().toISOString();
    db.prepare("INSERT INTO api_cache (cache_key, data_json, fetched_at) VALUES ('search:x', ?, ?)").run(
      JSON.stringify([{ photoName: 'places/ChIJ123456789/photos/old' }]),
      now,
    );
    // The details cache already knows a newer name – which has expired by now as well.
    db.prepare("INSERT INTO api_cache (cache_key, data_json, fetched_at) VALUES ('details:snapshot:de:ChIJ123456789', ?, ?)").run(
      JSON.stringify({ photoName: 'places/ChIJ123456789/photos/cached' }),
      now,
    );
    const details = vi.fn(async () => ({ photoName: 'places/ChIJ123456789/photos/fresh' }) as unknown as PlaceDetails);
    const photoUrl = vi.fn(async (name: string) => (name.endsWith('/fresh') ? 'https://lh3.googleusercontent.com/fresh' : null));
    const provider = { name: 'google', details, photoUrl } as unknown as PlacesProvider;
    const places = new PlacesService(db, provider, 'de', silentLog);
    expect(await places.photoUrl('places/ChIJ123456789/photos/old', 400)).toBe('https://lh3.googleusercontent.com/fresh');
    expect(details).toHaveBeenCalledTimes(1);
  });
});

describe('date changes with items in the undo bin', () => {
  it('moves live items of a removed day before deleted ones, so undo still works', async () => {
    const t = await createTestApp();
    try {
      const client = await new Client(t.app).register();
      const trip = await client.createTrip({ startDate: '2026-05-01', endDate: '2026-05-02' });
      const day2 = trip.sections.filter((s) => s.type === 'day')[1]!;
      const add = async (placeId: string) =>
        (await client.post(`/api/trips/${trip.id}/sections/${day2.id}/items`, { type: 'place', placeId })).json().id as string;
      const gone = await add('mock_castelo');
      const live = await add('mock_alfama');
      await client.delete(`/api/trips/${trip.id}/items/${gone}`);
      // Day 2 disappears: its items go to the list.
      const shortened = (await client.patch(`/api/trips/${trip.id}`, { startDate: '2026-05-01', endDate: '2026-05-01' })).json()
        .trip as TripDetail;
      const list = shortened.sections.find((s) => s.type === 'list')!;
      expect(list.items.map((i) => i.id)).toEqual([live]);
      const restored = (await client.post(`/api/trips/${trip.id}/items/${gone}/restore`)).json().trip as TripDetail;
      expect(restored.sections.find((s) => s.type === 'list')!.items.map((i) => i.id)).toEqual([live, gone]);
    } finally {
      await t.close();
    }
  });
});
