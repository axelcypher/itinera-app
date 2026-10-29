import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppConfig, PhotoAlbum, PhotoAsset, TripDetail, TripMutationResult } from '@itinera/shared';
import { loadConfig } from '../src/config';
import { migrate, openDatabase } from '../src/db/database';
import { migrations } from '../src/db/migrations';
import { ImmichLibrary, PhotoLibraryError, type PhotoLibrary, type ThumbnailSize } from '../src/photos/immich';
import { Client, createTestApp, type TestApp } from './helpers';

const ALBUM = '0b8a8a3e-1111-4c2e-9a51-5d1f2c3a4b5c';
const OTHER_ALBUM = '0b8a8a3e-2222-4c2e-9a51-5d1f2c3a4b5c';
const asset = (n: number) => `a55e7000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** An Immich stand-in: two albums, photos at Belém and one without location. */
class FakeLibrary implements PhotoLibrary {
  failing = false;
  thumbnails: { id: string; size: ThumbnailSize }[] = [];
  photos = new Map<string, PhotoAsset[]>([
    [
      ALBUM,
      [
        { id: asset(1), fileName: 'IMG_1.jpg', takenAt: '2026-05-01T10:05', lat: 38.6917, lng: -9.2159 },
        { id: asset(2), fileName: 'IMG_2.jpg', takenAt: '2026-05-01T11:30', lat: 38.698, lng: -9.2067 },
        { id: asset(3), fileName: 'IMG_3.jpg', takenAt: '2026-05-01T12:00', lat: null, lng: null },
      ],
    ],
    [OTHER_ALBUM, [{ id: asset(9), fileName: 'IMG_9.jpg', takenAt: '2025-08-01T09:00', lat: null, lng: null }]],
  ]);

  async albums(): Promise<PhotoAlbum[]> {
    if (this.failing) throw new PhotoLibraryError('Immich ist nicht erreichbar', undefined, 'ECONNREFUSED 10.0.0.5');
    const album = (id: string, name: string, startDate: string | null): PhotoAlbum => ({
      id,
      name,
      assetCount: this.photos.get(id)?.length ?? 0,
      startDate,
      endDate: startDate,
      coverAssetId: null,
      shared: false,
    });
    return [album(OTHER_ALBUM, 'Sommer 2025', '2025-08-01'), album(ALBUM, 'Lissabon', '2026-05-01')];
  }

  async albumPhotos(albumId: string) {
    return this.photos.get(albumId) ?? null;
  }

  async thumbnail(id: string, size: ThumbnailSize) {
    this.thumbnails.push({ id, size });
    return id === asset(1) ? { data: Buffer.from('jpeg-bytes'), contentType: 'image/jpeg' } : null;
  }
}

const IMMICH_ENV = { IMMICH_URL: 'https://immich.example.net', IMMICH_API_KEY: 'secret-key' };

describe('photos from the photo library', () => {
  let t: TestApp;
  let library: FakeLibrary;
  let client: Client;
  let trip: TripDetail;
  let tower: string;
  let monastery: string;

  const addPlace = async (sectionId: string, placeId: string) => {
    const response = await client.post(`/api/trips/${trip.id}/sections/${sectionId}/items`, { type: 'place', placeId });
    return (response.json() as TripMutationResult).id!;
  };
  const save = (body: unknown, tripId = trip.id) => client.put(`/api/trips/${tripId}/photos`, body);
  const photosOf = async () => ((await client.get(`/api/trips/${trip.id}`)).json() as TripDetail).photos;

  beforeEach(async () => {
    library = new FakeLibrary();
    t = await createTestApp({ ...IMMICH_ENV, ALLOW_REGISTRATION: 'true' }, undefined, library);
    client = await new Client(t.app).register();
    trip = await client.createTrip();
    const day1 = trip.sections.find((s) => s.date === '2026-05-01')!;
    tower = await addPlace(day1.id, 'mock_belem_tower');
    monastery = await addPlace(day1.id, 'mock_jeronimos');
  });
  afterEach(() => t.close());

  it('lists the albums, newest first, and an album’s photos', async () => {
    const albums = await client.get('/api/photos/albums');
    expect(albums.statusCode).toBe(200);
    expect((albums.json() as PhotoAlbum[]).map((a) => a.name)).toEqual(['Lissabon', 'Sommer 2025']);
    const photos = await client.get(`/api/photos/albums/${ALBUM}`);
    expect((photos.json() as PhotoAsset[]).map((p) => p.fileName)).toEqual(['IMG_1.jpg', 'IMG_2.jpg', 'IMG_3.jpg']);
    expect((await client.get(`/api/photos/albums/${asset(77)}`)).statusCode).toBe(404);
  });

  it('is only for the owner of the server: the first account, or the ones in IMMICH_USERS', async () => {
    const config = (await client.get('/api/config')).json() as AppConfig;
    expect(config.photos).toEqual({ webUrl: 'https://immich.example.net' });

    const guest = await new Client(t.app).register('gast@example.com');
    expect(((await guest.get('/api/config')).json() as AppConfig).photos).toBeNull();
    expect((await guest.get('/api/photos/albums')).statusCode).toBe(403);
    expect((await guest.get(`/api/photos/assets/${asset(1)}/thumbnail`)).statusCode).toBe(403);
    const own = await guest.createTrip();
    const section = own.sections.find((s) => s.type === 'day')!;
    const item = (
      (
        await guest.post(`/api/trips/${own.id}/sections/${section.id}/items`, { type: 'place', placeId: 'mock_alfama' })
      ).json() as TripMutationResult
    ).id!;
    expect(
      (await guest.put(`/api/trips/${own.id}/photos`, { albumId: ALBUM, assignments: [{ assetId: asset(1), itemId: item }] }))
        .statusCode,
    ).toBe(403);
    expect(library.thumbnails).toEqual([]);

    const listed = await createTestApp(
      { ...IMMICH_ENV, ALLOW_REGISTRATION: 'true', IMMICH_USERS: ' Gast@Example.com ,x@y.z' },
      undefined,
      library,
    );
    try {
      const owner = await new Client(listed.app).register();
      const friend = await new Client(listed.app).register('gast@example.com');
      expect(((await owner.get('/api/config')).json() as AppConfig).photos).toBeNull();
      expect((await friend.get('/api/photos/albums')).statusCode).toBe(200);
    } finally {
      await listed.close();
    }
  });

  it('needs a session and a configured library', async () => {
    expect((await new Client(t.app).get('/api/photos/albums')).statusCode).toBe(401);
    const plain = await createTestApp();
    try {
      const user = await new Client(plain.app).register();
      expect(((await user.get('/api/config')).json() as AppConfig).photos).toBeNull();
      expect((await user.get('/api/photos/albums')).statusCode).toBe(503);
    } finally {
      await plain.close();
    }
  });

  it('saves assignments with the time Immich has for each photo', async () => {
    const response = await save({
      albumId: ALBUM,
      assignments: [
        { assetId: asset(2), itemId: monastery },
        { assetId: asset(1), itemId: tower },
      ],
    });
    expect(response.statusCode).toBe(200);
    const saved = (response.json() as TripMutationResult).trip;
    expect(saved.photoAlbumId).toBe(ALBUM);
    expect(saved.photos.map((p) => [p.assetId, p.itemId, p.takenAt])).toEqual([
      [asset(1), tower, '2026-05-01T10:05'],
      [asset(2), monastery, '2026-05-01T11:30'],
    ]);

    // Saving again replaces the set.
    await save({ albumId: ALBUM, assignments: [{ assetId: asset(3), itemId: tower }] });
    expect((await photosOf()).map((p) => p.assetId)).toEqual([asset(3)]);
  });

  it('refuses photos outside the album, places of other trips, notes and doubles', async () => {
    const day1 = trip.sections.find((s) => s.date === '2026-05-01')!;
    const note = (
      (
        await client.post(`/api/trips/${trip.id}/sections/${day1.id}/items`, { type: 'note', text: 'Mittag' })
      ).json() as TripMutationResult
    ).id!;
    const other = await client.createTrip();
    const otherPlace = (
      (
        await client.post(`/api/trips/${other.id}/sections/${other.sections[0]!.id}/items`, {
          type: 'place',
          placeId: 'mock_alfama',
        })
      ).json() as TripMutationResult
    ).id!;

    const cases = [
      { albumId: ALBUM, assignments: [{ assetId: asset(9), itemId: tower }] },
      { albumId: ALBUM, assignments: [{ assetId: asset(1), itemId: otherPlace }] },
      { albumId: ALBUM, assignments: [{ assetId: asset(1), itemId: note }] },
      {
        albumId: ALBUM,
        assignments: [
          { assetId: asset(1), itemId: tower },
          { assetId: asset(1), itemId: monastery },
        ],
      },
      { albumId: null, assignments: [{ assetId: asset(1), itemId: tower }] },
    ];
    for (const body of cases) expect((await save(body)).statusCode, JSON.stringify(body)).toBe(400);
    expect((await save({ albumId: asset(77), assignments: [] })).statusCode).toBe(404);
    expect(await photosOf()).toEqual([]);
  });

  it('hides the photos of a removed place until it is restored, and keeps them through a save', async () => {
    await save({
      albumId: ALBUM,
      assignments: [
        { assetId: asset(1), itemId: tower },
        { assetId: asset(2), itemId: monastery },
      ],
    });
    await client.delete(`/api/trips/${trip.id}/items/${tower}`);
    expect((await photosOf()).map((p) => p.assetId)).toEqual([asset(2)]);

    // The dialog only knows the visible places; the removed one keeps its photo for "Rückgängig".
    await save({ albumId: ALBUM, assignments: [{ assetId: asset(3), itemId: monastery }] });
    await client.post(`/api/trips/${trip.id}/items/${tower}/restore`);
    expect((await photosOf()).map((p) => [p.assetId, p.itemId])).toEqual([
      [asset(1), tower],
      [asset(3), monastery],
    ]);
  });

  it('a photo given to another place leaves the removed one, and another album starts over', async () => {
    await save({ albumId: ALBUM, assignments: [{ assetId: asset(1), itemId: tower }] });
    await client.delete(`/api/trips/${trip.id}/items/${tower}`);
    await save({ albumId: ALBUM, assignments: [{ assetId: asset(1), itemId: monastery }] });
    await client.post(`/api/trips/${trip.id}/items/${tower}/restore`);
    expect((await photosOf()).map((p) => [p.assetId, p.itemId])).toEqual([[asset(1), monastery]]);

    await client.delete(`/api/trips/${trip.id}/items/${monastery}`);
    await save({ albumId: OTHER_ALBUM, assignments: [{ assetId: asset(9), itemId: tower }] });
    await client.post(`/api/trips/${trip.id}/items/${monastery}/restore`);
    expect((await photosOf()).map((p) => p.assetId)).toEqual([asset(9)]);
  });

  it('unlinks the album, and takes single photos off their place', async () => {
    const saved = (
      (
        await save({
          albumId: ALBUM,
          assignments: [
            { assetId: asset(1), itemId: tower },
            { assetId: asset(2), itemId: tower },
          ],
        })
      ).json() as TripMutationResult
    ).trip;
    const first = saved.photos[0]!;
    const removed = await client.delete(`/api/trips/${trip.id}/photos/${first.id}`);
    expect((removed.json() as TripMutationResult).trip.photos.map((p) => p.assetId)).toEqual([asset(2)]);
    expect((await client.delete(`/api/trips/${trip.id}/photos/${first.id}`)).statusCode).toBe(404);

    const unlinked = (await save({ albumId: null, assignments: [] })).json() as TripMutationResult;
    expect(unlinked.trip.photoAlbumId).toBeNull();
    expect(unlinked.trip.photos).toEqual([]);
  });

  it('hides photos from the presentation, and keeps them hidden through a save', async () => {
    const saved = (
      (
        await save({
          albumId: ALBUM,
          assignments: [
            { assetId: asset(1), itemId: tower },
            { assetId: asset(2), itemId: tower },
          ],
        })
      ).json() as TripMutationResult
    ).trip;
    expect(saved.photos.map((p) => p.hidden)).toEqual([false, false]);
    const hide = (photoIds: string[], hidden: boolean) => client.patch(`/api/trips/${trip.id}/photos`, { photoIds, hidden });
    const hidden = await hide([saved.photos[0]!.id], true);
    expect(hidden.statusCode).toBe(200);
    expect((hidden.json() as TripMutationResult).trip.photos.map((p) => [p.assetId, p.hidden])).toEqual([
      [asset(1), true],
      [asset(2), false],
    ]);

    // The dialog saves again without a flag (and moves the hidden photo to another place): it stays hidden.
    await save({
      albumId: ALBUM,
      assignments: [
        { assetId: asset(1), itemId: monastery },
        { assetId: asset(2), itemId: tower },
        { assetId: asset(3), itemId: tower },
      ],
    });
    expect((await photosOf()).map((p) => [p.assetId, p.itemId, p.hidden])).toEqual([
      [asset(1), monastery, true],
      [asset(2), tower, false],
      [asset(3), tower, false],
    ]);

    // A flag in the save wins; another album starts over.
    await save({
      albumId: ALBUM,
      assignments: [
        { assetId: asset(1), itemId: monastery, hidden: false },
        { assetId: asset(2), itemId: tower, hidden: true },
      ],
    });
    expect((await photosOf()).map((p) => [p.assetId, p.hidden])).toEqual([
      [asset(1), false],
      [asset(2), true],
    ]);
    await save({ albumId: OTHER_ALBUM, assignments: [{ assetId: asset(9), itemId: tower }] });
    await save({ albumId: ALBUM, assignments: [{ assetId: asset(2), itemId: tower }] });
    expect((await photosOf()).map((p) => p.hidden)).toEqual([false]);

    // Showing again, in bulk.
    const all = (await photosOf()).map((p) => p.id);
    await hide(all, true);
    expect((await photosOf()).every((p) => p.hidden)).toBe(true);
    await hide(all, false);
    expect((await photosOf()).some((p) => p.hidden)).toBe(false);
  });

  it('hides only the trip’s own photos, all or none', async () => {
    const saved = (
      (await save({ albumId: ALBUM, assignments: [{ assetId: asset(1), itemId: tower }] })).json() as TripMutationResult
    ).trip;
    const own = saved.photos[0]!.id;
    const patch = (body: unknown, tripId = trip.id) => client.patch(`/api/trips/${tripId}/photos`, body);
    // An id that is not a photo of this trip changes nothing, not even the photos that are.
    expect((await patch({ photoIds: [own, asset(77)], hidden: true })).statusCode).toBe(404);
    expect((await photosOf())[0]!.hidden).toBe(false);
    expect((await patch({ photoIds: [], hidden: true })).statusCode).toBe(400);
    expect((await patch({ photoIds: [own] })).statusCode).toBe(400);

    const other = await client.createTrip();
    expect((await patch({ photoIds: [own], hidden: true }, other.id)).statusCode).toBe(404);
    const guest = await new Client(t.app).register('gast@example.com');
    expect((await guest.patch(`/api/trips/${trip.id}/photos`, { photoIds: [own], hidden: true })).statusCode).toBe(404);
    expect((await photosOf())[0]!.hidden).toBe(false);
  });

  it('deleting the trip or purging a place removes its photos', async () => {
    await save({ albumId: ALBUM, assignments: [{ assetId: asset(1), itemId: tower }] });
    await client.delete(`/api/trips/${trip.id}/items/${tower}`);
    t.db.prepare('UPDATE items SET deleted_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', tower);
    t.db.prepare("DELETE FROM items WHERE deleted_at < '2001'").run();
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM item_photos').get()).toEqual({ n: 0 });

    await save({ albumId: ALBUM, assignments: [{ assetId: asset(2), itemId: monastery }] });
    await client.delete(`/api/trips/${trip.id}`);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM item_photos').get()).toEqual({ n: 0 });
  });

  it('serves thumbnails as private, long-cached images', async () => {
    const response = await client.get(`/api/photos/assets/${asset(1)}/thumbnail?size=preview`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/jpeg');
    expect(response.headers['cache-control']).toBe('private, max-age=604800, immutable');
    expect(response.body).toBe('jpeg-bytes');
    expect(library.thumbnails).toEqual([{ id: asset(1), size: 'preview' }]);

    expect((await client.get(`/api/photos/assets/${asset(2)}/thumbnail`)).statusCode).toBe(404);
    expect((await client.get(`/api/photos/assets/${asset(1)}/thumbnail?size=original`)).statusCode).toBe(400);
    expect((await client.get('/api/photos/assets/not-a-uuid/thumbnail')).statusCode).toBe(404);
  });

  it('answers a failing library with a fixed message', async () => {
    library.failing = true;
    const response = await client.get('/api/photos/albums');
    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({ error: 'photos_unavailable', message: 'Immich ist nicht erreichbar' });
    expect(response.body).not.toContain('10.0.0.5');
  });
});

describe('migration 9 (hidden photos)', () => {
  it('adds the flag to existing assignments, shown', () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      migrations.filter((m) => m.id < 9),
    );
    db.exec(`
      INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now');
      INSERT INTO trips (id, owner_id, title, destination_name, destination_lat, destination_lng, start_date, end_date, created_at, updated_at)
        VALUES ('t', 'u', 'T', 'L', 0, 0, '2026-05-01', '2026-05-01', 'now', 'now');
      INSERT INTO sections (id, trip_id, type, position) VALUES ('s', 't', 'day', 0);
      INSERT INTO items (id, trip_id, section_id, type, position, created_at) VALUES ('i', 't', 's', 'place', 0, 'now');
      INSERT INTO item_photos (id, trip_id, item_id, asset_id, created_at) VALUES ('p', 't', 'i', 'a', 'now');
    `);
    expect(
      migrate(
        db,
        migrations.filter((m) => m.id <= 9),
      ),
    ).toEqual([9]);
    expect(db.prepare('SELECT hidden FROM item_photos').all()).toEqual([{ hidden: 0 }]);
    db.close();
  });
});

describe('Immich configuration', () => {
  it('needs URL and key together and defaults the public URL to the server URL', () => {
    const base = { NODE_ENV: 'test' as const };
    expect(() => loadConfig({ ...base, IMMICH_URL: 'https://immich.example.net' })).toThrow(/together/);
    expect(() => loadConfig({ ...base, IMMICH_API_KEY: 'k' })).toThrow(/together/);
    expect(() => loadConfig({ ...base, ...IMMICH_ENV, IMMICH_URL: 'ftp://immich' })).toThrow(/IMMICH_URL/);
    expect(loadConfig(base).photos).toBeNull();
    expect(loadConfig({ ...base, ...IMMICH_ENV, IMMICH_URL: 'http://immich:2283/' }).photos).toEqual({
      url: 'http://immich:2283/',
      apiKey: 'secret-key',
      webUrl: 'http://immich:2283',
      users: null,
    });
    expect(
      loadConfig({ ...base, ...IMMICH_ENV, IMMICH_PUBLIC_URL: 'https://fotos.example.net/', IMMICH_USERS: ',' }).photos,
    ).toMatchObject({ webUrl: 'https://fotos.example.net', users: null });
  });
});

describe('ImmichLibrary', () => {
  type Call = { url: string; init: RequestInit };
  const fakeFetch = (respond: (url: string, init: RequestInit) => Response) => {
    const calls: Call[] = [];
    const impl = (async (input: string | URL | Request, init: RequestInit = {}) => {
      calls.push({ url: String(input), init });
      return respond(String(input), init);
    }) as typeof fetch;
    return { calls, impl };
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const immichAsset = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    type: 'IMAGE',
    originalFileName: `${id}.heic`,
    localDateTime: '2026-05-01T10:05:33.000Z',
    isTrashed: false,
    exifInfo: { latitude: 38.69, longitude: -9.21 },
    ...extra,
  });

  it('sends the key, lists own and shared albums once, and keeps only usable photos, oldest first', async () => {
    const { calls, impl } = fakeFetch((url) =>
      url.includes('/api/albums?shared=true')
        ? json([
            // Owned and shared: listed by both calls, kept once.
            { id: ALBUM, albumName: 'Lissabon', assetCount: 4, albumThumbnailAssetId: asset(1), shared: true },
            { id: OTHER_ALBUM, albumName: 'Von Freunden', assetCount: 0, shared: true },
          ])
        : url.endsWith('/api/albums')
          ? json([
              {
                id: ALBUM,
                albumName: 'Lissabon',
                assetCount: 4,
                startDate: '2026-05-01T08:00:00.000Z',
                endDate: '2026-05-03T20:00:00.000Z',
                albumThumbnailAssetId: asset(1),
                shared: true,
              },
            ])
          : json({
              id: ALBUM,
              albumName: 'Lissabon',
              assetCount: 4,
              assets: [
                immichAsset(asset(2), { localDateTime: '2026-05-02T09:00:00.000Z', exifInfo: { latitude: 0, longitude: 0 } }),
                immichAsset(asset(1)),
                immichAsset(asset(3), { type: 'VIDEO' }),
                immichAsset(asset(4), { localDateTime: 'garbage', exifInfo: null }),
              ],
            }),
    );
    const library = new ImmichLibrary('https://immich.example.net/', 'secret-key', impl);
    expect(await library.albums()).toEqual([
      {
        id: ALBUM,
        name: 'Lissabon',
        assetCount: 4,
        startDate: '2026-05-01',
        endDate: '2026-05-03',
        coverAssetId: asset(1),
        shared: true,
      },
      { id: OTHER_ALBUM, name: 'Von Freunden', assetCount: 0, startDate: null, endDate: null, coverAssetId: null, shared: true },
    ]);
    expect(await library.albumPhotos(ALBUM)).toEqual([
      { id: asset(4), fileName: `${asset(4)}.heic`, takenAt: null, lat: null, lng: null },
      { id: asset(1), fileName: `${asset(1)}.heic`, takenAt: '2026-05-01T10:05', lat: 38.69, lng: -9.21 },
      { id: asset(2), fileName: `${asset(2)}.heic`, takenAt: '2026-05-02T09:00', lat: null, lng: null },
    ]);
    expect(calls.map((c) => c.url)).toEqual([
      'https://immich.example.net/api/albums',
      'https://immich.example.net/api/albums?shared=true',
      `https://immich.example.net/api/albums/${ALBUM}?withoutAssets=false`,
    ]);
    expect(new Headers(calls[0]!.init.headers).get('x-api-key')).toBe('secret-key');
  });

  it('searches by album when the album leaves its assets out', async () => {
    const { calls, impl } = fakeFetch((url, init) => {
      if (!url.endsWith('/search/metadata')) return json({ id: ALBUM, albumName: 'L', assetCount: 2 });
      const page = (JSON.parse(String(init.body)) as { page: number }).page;
      return json({ assets: { items: [immichAsset(asset(page))], nextPage: page === 1 ? '2' : null } });
    });
    const photos = await new ImmichLibrary('https://immich.example.net', 'k', impl).albumPhotos(ALBUM);
    expect(photos?.map((p) => p.id)).toEqual([asset(1), asset(2)]);
    expect(JSON.parse(String(calls[1]!.init.body))).toMatchObject({ albumIds: [ALBUM], withExif: true, page: 1 });
  });

  it('turns unknown ids into null and other failures into safe errors', async () => {
    // albums() asks twice (own and shared albums).
    const statuses = [400, 404, 401, 401, 500, 500];
    const { impl } = fakeFetch(() => new Response('{"message":"internal path /data/library"}', { status: statuses.shift() }));
    const library = new ImmichLibrary('https://immich.example.net', 'k', impl);
    expect(await library.albumPhotos(ALBUM)).toBeNull();
    expect(await library.thumbnail(asset(1), 'thumbnail')).toBeNull();
    await expect(library.albums()).rejects.toThrow(/API-Schlüssel/);
    await expect(library.albums()).rejects.toMatchObject({
      message: 'Immich konnte die Anfrage nicht beantworten',
      upstreamStatus: 500,
    });

    const offline = new ImmichLibrary('https://immich.example.net', 'k', (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch);
    await expect(offline.albums()).rejects.toThrow('Immich ist nicht erreichbar');
  });

  it('passes on images only', async () => {
    const types = ['image/webp', 'text/html; charset=utf-8'];
    const { calls, impl } = fakeFetch(() => new Response('bytes', { headers: { 'content-type': types.shift()! } }));
    const library = new ImmichLibrary('https://immich.example.net', 'k', impl);
    expect(await library.thumbnail(asset(1), 'preview')).toEqual({ data: Buffer.from('bytes'), contentType: 'image/webp' });
    expect(calls[0]!.url).toBe(`https://immich.example.net/api/assets/${asset(1)}/thumbnail?size=preview`);
    await expect(library.thumbnail(asset(1), 'preview')).rejects.toThrow('Immich hat kein Bild geliefert');
  });
});
