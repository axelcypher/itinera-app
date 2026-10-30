import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoAlbum, PhotoAsset, TripDetail, TripStats } from '@itinera/shared';
import { PhotoLibraryError, type PhotoLibrary } from '../src/photos/immich';
import { ALBUM_CACHE_MS, ALBUM_CACHE_SIZE } from '../src/routes/stats';
import { Client, createTestApp, type TestApp } from './helpers';

const ALBUM = '0b8a8a3e-1111-4c2e-9a51-5d1f2c3a4b5c';
const UNLOCATED = '0b8a8a3e-3333-4c2e-9a51-5d1f2c3a4b5c';
const asset = (n: number) => `a55e7000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** An Immich stand-in that counts album reads: three photos at Belém (two in one grid cell), one without location. */
class FakeLibrary implements PhotoLibrary {
  failing = false;
  reads = 0;
  delayMs = 0;
  photos = new Map<string, PhotoAsset[]>([
    [
      ALBUM,
      [
        { id: asset(1), fileName: 'IMG_1.jpg', takenAt: '2026-05-01T10:05', lat: 38.69161, lng: -9.21598 },
        { id: asset(2), fileName: 'IMG_2.jpg', takenAt: '2026-05-01T10:20', lat: 38.69158, lng: -9.21604 },
        { id: asset(3), fileName: 'IMG_3.jpg', takenAt: '2026-05-02T11:30', lat: 38.698, lng: -9.2067 },
        { id: asset(4), fileName: 'IMG_4.jpg', takenAt: '2026-05-02T12:00', lat: null, lng: null },
      ],
    ],
    [UNLOCATED, [{ id: asset(9), fileName: 'IMG_9.jpg', takenAt: '2026-05-01T09:00', lat: null, lng: null }]],
  ]);

  async albums(): Promise<PhotoAlbum[]> {
    return [];
  }

  async albumPhotos(albumId: string) {
    this.reads++;
    if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (this.failing) throw new PhotoLibraryError('Immich ist nicht erreichbar', undefined, 'ECONNREFUSED 10.0.0.5');
    return this.photos.get(albumId) ?? null;
  }

  async thumbnail() {
    return null;
  }
}

const IMMICH_ENV = { IMMICH_URL: 'https://immich.example.net', IMMICH_API_KEY: 'secret-key' };

describe('trip statistics', () => {
  let t: TestApp;
  let library: FakeLibrary;
  let client: Client;
  let trip: TripDetail;

  const stats = async (tripId = trip.id, as = client) => {
    const response = await as.get(`/api/trips/${tripId}/stats`);
    expect(response.statusCode).toBe(200);
    return response.json() as TripStats;
  };
  const linkAlbum = async (albumId: string) => {
    const response = await client.put(`/api/trips/${trip.id}/photos`, { albumId, assignments: [] });
    expect(response.statusCode).toBe(200);
  };

  beforeEach(async () => {
    library = new FakeLibrary();
    t = await createTestApp({ ...IMMICH_ENV, ALLOW_REGISTRATION: 'true' }, undefined, library);
    client = await new Client(t.app).register();
    trip = await client.createTrip();
  });
  afterEach(() => t.close());

  it('is only for the trip’s owner', async () => {
    expect((await new Client(t.app).get(`/api/trips/${trip.id}/stats`)).statusCode).toBe(401);
    const other = await new Client(t.app).register('andere@example.com');
    expect((await other.get(`/api/trips/${trip.id}/stats`)).statusCode).toBe(404);
  });

  it('has nothing to say without an album: the client makes the heat from the plan', async () => {
    expect(await stats()).toEqual({ photos: null, photosError: null });
    expect(library.reads).toBe(0);
  });

  it('sums the album’s photo locations per day and ~100 m cell, and counts the photos', async () => {
    await linkAlbum(ALBUM);
    const reads = library.reads;
    expect(await stats()).toEqual({
      photos: {
        heat: [
          { lat: 38.692, lng: -9.216, date: '2026-05-01', weight: 2 },
          { lat: 38.698, lng: -9.207, date: '2026-05-02', weight: 1 },
        ],
        total: 4,
        located: 3,
        byDate: [
          { date: '2026-05-01', count: 2 },
          { date: '2026-05-02', count: 2 },
        ],
      },
      photosError: null,
    });
    // The album is read once; the next look at the map comes from the cache.
    await stats();
    expect(library.reads).toBe(reads + 1);
  });

  it('counts an album without located photos, with no heat', async () => {
    await linkAlbum(UNLOCATED);
    expect((await stats()).photos).toEqual({ heat: [], total: 1, located: 0, byDate: [{ date: '2026-05-01', count: 1 }] });
  });

  it('says why when Immich fails, without Immich’s own error text, and asks again next time', async () => {
    await linkAlbum(ALBUM);
    library.failing = true;
    const result = await stats();
    expect(result).toEqual({ photos: null, photosError: 'Immich ist nicht erreichbar' });
    expect(JSON.stringify(result)).not.toContain('ECONNREFUSED');

    library.failing = false;
    expect((await stats()).photos?.total).toBe(4);
  });

  it('says so when the linked album is gone', async () => {
    await linkAlbum(ALBUM);
    library.photos.delete(ALBUM);
    expect(await stats()).toEqual({ photos: null, photosError: 'Das verknüpfte Album gibt es in Immich nicht mehr' });
  });

  it('reads the album again once the cache has expired', async () => {
    await linkAlbum(ALBUM);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await stats();
      const reads = library.reads;
      vi.setSystemTime(Date.now() + ALBUM_CACHE_MS - 1000);
      await stats();
      expect(library.reads).toBe(reads);
      vi.setSystemTime(Date.now() + 2000);
      await stats();
      expect(library.reads).toBe(reads + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shares one Immich read between requests that arrive while it runs', async () => {
    await linkAlbum(ALBUM);
    const reads = library.reads;
    library.delayMs = 50;
    const results = await Promise.all([stats(), stats(), stats()]);
    expect(results.map((r) => r.photos?.total)).toEqual([4, 4, 4]);
    expect(library.reads).toBe(reads + 1);
  });

  it(`keeps the ${ALBUM_CACHE_SIZE} most recent albums`, async () => {
    const ids = Array.from({ length: ALBUM_CACHE_SIZE + 1 }, (_, n) => `0b8a8a3e-9999-4c2e-9a51-${String(n).padStart(12, '0')}`);
    for (const id of ids) library.photos.set(id, library.photos.get(ALBUM)!);
    const look = async (albumId: string) => {
      t.db.prepare('UPDATE trips SET photo_album_id = ? WHERE id = ?').run(albumId, trip.id);
      await stats();
    };
    for (const id of ids) await look(id);
    const reads = library.reads;
    // The newest are still cached; the first one made room for the last.
    await look(ids[ids.length - 1]!);
    await look(ids[1]!);
    expect(library.reads).toBe(reads);
    await look(ids[0]!);
    expect(library.reads).toBe(reads + 1);
  });

  it('leaves the library alone for accounts it is not shared with, and without a library', async () => {
    await linkAlbum(ALBUM);
    const reads = library.reads;
    // Listed users only: the trip's owner is not one of them any more.
    const listed = await createTestApp({ ...IMMICH_ENV, ALLOW_REGISTRATION: 'true', IMMICH_USERS: 'x@y.z' }, undefined, library);
    const plain = await createTestApp();
    try {
      for (const app of [listed, plain]) {
        const owner = await new Client(app.app).register();
        const own = await owner.createTrip();
        app.db.prepare('UPDATE trips SET photo_album_id = ? WHERE id = ?').run(ALBUM, own.id);
        expect(await stats(own.id, owner)).toEqual({ photos: null, photosError: null });
      }
      expect(library.reads).toBe(reads);
    } finally {
      await listed.close();
      await plain.close();
    }
  });
});
