import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config';
import { migrate, openDatabase, type Db } from '../src/db/database';
import {
  GoogleUsage,
  LIMIT_MESSAGE,
  LimitedPlacesProvider,
  MONTHLY_LIMIT_MESSAGE,
  type GoogleLimits,
} from '../src/places/budget';
import { GooglePlacesProvider } from '../src/places/google';
import { PlacePhotoStore, photoWidth } from '../src/places/photo-store';
import { ProviderError, type PlacesProvider } from '../src/places/provider';
import { fetchImage, PlacesService, type ImageFetch } from '../src/places/service';
import { Client, createTestApp, type TestApp } from './helpers';

const log = () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() });

function fakeProvider(overrides: Partial<PlacesProvider> = {}): PlacesProvider {
  return {
    name: 'google',
    autocomplete: vi.fn(async () => []),
    details: vi.fn(async () => null),
    textSearch: vi.fn(async () => []),
    photoUrl: vi.fn(async (name: string, width: number) => `https://lh3.googleusercontent.com/${name}=w${width}`),
    route: vi.fn(async () => ({ durationSeconds: 60, distanceMeters: 500, polyline: 'abc' })),
    ...overrides,
  };
}

const image: ImageFetch = async (url) => ({ bytes: Buffer.from(url), contentType: 'image/jpeg' });

let dir: string;
let db: Db;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itinera-photos-'));
  db = openDatabase(':memory:');
  migrate(db);
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('place photo store', () => {
  it('answers every width with one of two stored sizes', () => {
    expect([32, 200, 360, 400, 480].map(photoWidth)).toEqual([480, 480, 480, 480, 480]);
    expect([481, 1200, 1600].map(photoWidth)).toEqual([1600, 1600, 1600]);
  });

  it('marks photos older than the limit as stale and prunes them at twice the limit', () => {
    const store = new PlacePhotoStore(dir, 30 * 86_400_000);
    store.write('places/a/photos/b', 480, { bytes: Buffer.from('jpeg'), contentType: 'image/jpeg' });
    expect(store.read('places/a/photos/b', 480)).toEqual({ bytes: Buffer.from('jpeg'), contentType: 'image/jpeg', stale: false });
    expect(store.read('places/a/photos/b', 1600)).toBeNull();
    const [file] = fs.readdirSync(dir);
    const old = new Date(Date.now() - 31 * 86_400_000);
    fs.utimesSync(path.join(dir, file!), old, old);
    expect(store.read('places/a/photos/b', 480)?.stale).toBe(true);
    expect(store.prune()).toBe(0);
    const older = new Date(Date.now() - 61 * 86_400_000);
    fs.utimesSync(path.join(dir, file!), older, older);
    expect(store.prune()).toBe(1);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('keeps photos for good without a limit', () => {
    const store = new PlacePhotoStore(dir, null);
    store.write('places/a/photos/b', 480, { bytes: Buffer.from('png'), contentType: 'image/png' });
    const [file] = fs.readdirSync(dir);
    const old = new Date(Date.now() - 400 * 86_400_000);
    fs.utimesSync(path.join(dir, file!), old, old);
    expect(store.prune()).toBe(0);
    expect(store.read('places/a/photos/b', 480)?.contentType).toBe('image/png');
  });
});

describe('place photos cost one Google request', () => {
  it('downloads a photo once, also across restarts and nearby widths', async () => {
    const provider = fakeProvider();
    const fetchImage = vi.fn(image);
    const first = new PlacesService(db, provider, 'de', log() as never, new PlacePhotoStore(dir, null), fetchImage);
    const photo = await first.photo('places/a/photos/b', 400);
    expect(photo).toMatchObject({ kind: 'image', contentType: 'image/jpeg' });
    expect(photo?.kind === 'image' && photo.bytes.toString()).toBe('https://lh3.googleusercontent.com/places/a/photos/b=w480');
    await first.photo('places/a/photos/b', 200);
    await first.photo('places/a/photos/b', 360);
    // A restart loses the memory, not the disk.
    const second = new PlacesService(db, provider, 'de', log() as never, new PlacePhotoStore(dir, null), fetchImage);
    await second.photo('places/a/photos/b', 400);
    expect(provider.photoUrl).toHaveBeenCalledTimes(1);
    expect(fetchImage).toHaveBeenCalledTimes(1);
    // The large size is the second (and last) request for this photo.
    await second.photo('places/a/photos/b', 1200);
    await second.photo('places/a/photos/b', 1600);
    expect(provider.photoUrl).toHaveBeenCalledTimes(2);
  });

  it('asks Google once when a page requests the same photo twice at once', async () => {
    const provider = fakeProvider();
    const places = new PlacesService(db, provider, 'de', log() as never, new PlacePhotoStore(dir, null), image);
    await Promise.all([places.photo('places/a/photos/b', 400), places.photo('places/a/photos/b', 300)]);
    expect(provider.photoUrl).toHaveBeenCalledTimes(1);
  });

  it('keeps showing a stale copy when its refresh is refused', async () => {
    const store = new PlacePhotoStore(dir, 86_400_000);
    store.write('places/a/photos/b', 480, { bytes: Buffer.from('old'), contentType: 'image/jpeg' });
    const [file] = fs.readdirSync(dir);
    const old = new Date(Date.now() - 2 * 86_400_000);
    fs.utimesSync(path.join(dir, file!), old, old);
    const usage = new GoogleUsage(
      db,
      { placesPerDay: 0, placesPerMonth: 0, autocompletePerDay: 0, autocompletePerMonth: 0, routesPerDay: 0, routesPerMonth: 0 },
      log() as never,
    );
    const places = new PlacesService(db, new LimitedPlacesProvider(fakeProvider(), usage), 'de', log() as never, store, image);
    const photo = await places.photo('places/a/photos/b', 400);
    expect(photo?.kind === 'image' && photo.bytes.toString()).toBe('old');
    // Without a copy, the refusal reaches the route as "limit reached".
    await expect(places.photo('places/a/photos/c', 400)).rejects.toMatchObject({ statusCode: 429 });
  });

  it('stores a replaced photo under its new name too, so the renamed rows cost nothing', async () => {
    const photoUrl = vi.fn(async (name: string) => (name.endsWith('/new') ? 'https://lh3.googleusercontent.com/new' : null));
    const details = vi.fn(async () => ({
      placeId: 'ChIJ1',
      name: 'X',
      address: null,
      lat: 1,
      lng: 2,
      rating: null,
      ratingCount: null,
      photoName: 'places/ChIJ1/photos/new',
      category: null,
      googleMapsUri: null,
      website: null,
      phone: null,
      openingHours: [],
      summary: null,
      photos: [],
      priceLevel: null,
      types: [],
    }));
    db.prepare("INSERT INTO api_cache (cache_key, data_json, fetched_at) VALUES ('search:x', ?, ?)").run(
      JSON.stringify([{ photoName: 'places/ChIJ1/photos/old' }]),
      new Date().toISOString(),
    );
    const provider = fakeProvider({ photoUrl, details });
    const places = new PlacesService(db, provider, 'de', log() as never, new PlacePhotoStore(dir, null), image);
    expect((await places.photo('places/ChIJ1/photos/old', 400))?.kind).toBe('image');
    const calls = photoUrl.mock.calls.length;
    expect((await places.photo('places/ChIJ1/photos/new', 400))?.kind).toBe('image');
    expect(photoUrl).toHaveBeenCalledTimes(calls);
  });

  it('downloads only from Google image hosts', async () => {
    await expect(fetchImage('https://evil.example/x.jpg')).rejects.toThrow('not a Google image host');
    await expect(fetchImage('http://lh3.googleusercontent.com/x')).rejects.toThrow('not a Google image host');
    await expect(fetchImage('https://googleusercontent.com.evil.example/x')).rejects.toThrow('not a Google image host');
  });

  it('redirects to Google when the download fails, and stores nothing', async () => {
    const places = new PlacesService(
      db,
      fakeProvider(),
      'de',
      log() as never,
      new PlacePhotoStore(dir, null),
      vi.fn(async () => Promise.reject(new Error('offline'))),
    );
    expect(await places.photo('places/a/photos/b', 400)).toEqual({
      kind: 'redirect',
      url: 'https://lh3.googleusercontent.com/places/a/photos/b=w480',
    });
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

describe('Google usage limits', () => {
  const limits: GoogleLimits = {
    placesPerDay: 2,
    placesPerMonth: 3,
    autocompletePerDay: 1,
    autocompletePerMonth: 10,
    routesPerDay: 1,
    routesPerMonth: 10,
  };

  it('counts every request and refuses past the daily limit', async () => {
    const logger = log();
    const inner = fakeProvider();
    const provider = new LimitedPlacesProvider(inner, new GoogleUsage(db, limits, logger as never));
    expect(provider.name).toBe('google');
    await provider.details('ChIJ1', undefined, 'full');
    await provider.details('ChIJ2', undefined, 'snapshot');
    await expect(provider.textSearch({ query: 'Museum' })).rejects.toMatchObject({ message: LIMIT_MESSAGE, upstreamStatus: 429 });
    expect(inner.textSearch).not.toHaveBeenCalled();
    // Photos have their own allowance (Google's free photos are counted apart from lookups).
    await provider.photoUrl('places/a/photos/b', 480);
    await provider.photoUrl('places/a/photos/c', 480);
    await expect(provider.photoUrl('places/a/photos/d', 480)).rejects.toBeInstanceOf(ProviderError);
    // Autocomplete and routes have their own allowance.
    await provider.autocomplete({ input: 'Lis', scope: 'all' });
    await expect(provider.autocomplete({ input: 'Lisb', scope: 'all' })).rejects.toBeInstanceOf(ProviderError);
    await provider.route({ lat: 1, lng: 1 }, { lat: 2, lng: 2 }, 'DRIVE');
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ google: 'details:full', bucket: 'places', day: 1 }),
      'google api call',
    );
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ google: 'textSearch' }), 'google api limit reached');
  });

  it('refuses past the monthly limit on a new day', () => {
    const usage = new GoogleUsage(db, limits, log() as never);
    usage.spend('places', 'photo', new Date('2026-12-01T10:00:00Z'));
    usage.spend('places', 'photo', new Date('2026-12-01T11:00:00Z'));
    usage.spend('places', 'photo', new Date('2026-12-02T10:00:00Z'));
    expect(() => usage.spend('places', 'photo', new Date('2026-12-02T11:00:00Z'))).toThrow(MONTHLY_LIMIT_MESSAGE);
    expect(usage.used('places', new Date('2026-12-02T12:00:00Z'))).toEqual({ day: 1, month: 3 });
    // A month used up on a day that is full as well: the month is what the user waits for.
    const tight = new GoogleUsage(db, { ...limits, placesPerDay: 1, placesPerMonth: 1 }, log() as never);
    tight.spend('photos', 'photo', new Date('2026-11-05T10:00:00Z'));
    expect(() => tight.spend('photos', 'photo', new Date('2026-11-05T11:00:00Z'))).toThrow(MONTHLY_LIMIT_MESSAGE);
    // A new month starts from zero.
    expect(() => usage.spend('places', 'photo', new Date('2027-01-01T00:00:00Z'))).not.toThrow();
  });

  it('turns a route past the limit into an estimate instead of an error', async () => {
    const inner = fakeProvider();
    const usage = new GoogleUsage(db, { ...limits, routesPerDay: 0 }, log() as never);
    const places = new PlacesService(db, new LimitedPlacesProvider(inner, usage), 'de', log() as never);
    expect(await places.route({ lat: 1, lng: 1 }, { lat: 1.01, lng: 1.01 }, 'DRIVE')).toMatchObject({ estimated: true });
    expect(inner.route).not.toHaveBeenCalled();
  });

  it('reads the limits and the photo lifetime from the environment', () => {
    const defaults = loadConfig({ NODE_ENV: 'test' });
    expect(defaults.googleLimits).toEqual({
      placesPerDay: 300,
      placesPerMonth: 1000,
      autocompletePerDay: 1000,
      autocompletePerMonth: 8000,
      routesPerDay: 1000,
      routesPerMonth: 5000,
    });
    // Photos are kept for good unless a lifetime is set.
    expect(defaults.placePhotoMaxAgeMs).toBeNull();
    const custom = loadConfig({ NODE_ENV: 'test', GOOGLE_DAILY_LIMIT: '0', PLACE_PHOTO_DAYS: '30' });
    expect(custom.googleLimits.placesPerDay).toBe(0);
    expect(custom.placePhotoMaxAgeMs).toBe(30 * 86_400_000);
  });
});

describe('cheap Google field masks', () => {
  it('replaces an expired photo with a lookup without Enterprise fields', async () => {
    const fetchFn = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(
          JSON.stringify({ id: 'ChIJ1', location: { latitude: 1, longitude: 2 }, photos: [{ name: 'places/ChIJ1/photos/n' }] }),
          {
            headers: { 'Content-Type': 'application/json' },
          },
        ),
    );
    const provider = new GooglePlacesProvider('key', 'de', fetchFn as unknown as typeof fetch);
    expect((await provider.details('ChIJ1', undefined, 'photos'))?.photoName).toBe('places/ChIJ1/photos/n');
    const headers = fetchFn.mock.calls[0]![1]!.headers as Record<string, string>;
    expect(headers['X-Goog-FieldMask']).toBe('id,location,photos');
  });
});

describe('photo route', () => {
  let t: TestApp;
  afterEach(async () => t.close());

  it('serves a stored photo with a long browser cache', async () => {
    const provider = fakeProvider();
    t = await createTestApp({}, provider);
    const client = new Client(t.app);
    await client.register();
    const first = await client.get('/api/places/photo?name=places/a/photos/b&w=400');
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toBe('private, max-age=604800');
    expect(first.body).toBe('https://lh3.googleusercontent.com/places/a/photos/b=w480');
    await client.get('/api/places/photo?name=places/a/photos/b&w=200');
    expect(provider.photoUrl).toHaveBeenCalledTimes(1);
    expect(fs.readdirSync(path.join(t.dataDir, 'place-photos'))).toHaveLength(1);
  });
});
