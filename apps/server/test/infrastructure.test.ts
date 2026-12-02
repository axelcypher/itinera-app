import { afterEach, describe, expect, it, vi } from 'vitest';
import { haversineMeters, type PlaceDetails } from '@itinera/shared';
import { AuthStore } from '../src/auth/store';
import { loadConfig } from '../src/config';
import { migrate, openDatabase } from '../src/db/database';
import { HttpError } from '../src/http/errors';
import { ProviderError, type PlacesProvider } from '../src/places/provider';
import { PlacesService } from '../src/places/service';
import { Client, createTestApp, type TestApp } from './helpers';

const silentLog = { warn: vi.fn(), info: vi.fn(), error: vi.fn() } as never;

const place = (overrides: Partial<PlaceDetails> = {}): PlaceDetails => ({
  placeId: 'ChIJ123456789',
  name: 'Castelo',
  address: null,
  lat: 1,
  lng: 2,
  rating: null,
  ratingCount: null,
  photoName: 'places/ChIJ123456789/photos/new',
  category: null,
  googleMapsUri: null,
  website: null,
  phone: null,
  openingHours: [],
  summary: null,
  photos: [],
  priceLevel: null,
  types: [],
  ...overrides,
});

function fakeProvider(overrides: Partial<PlacesProvider> = {}): PlacesProvider {
  return {
    name: 'google',
    autocomplete: vi.fn(async () => []),
    details: vi.fn(async () => place()),
    textSearch: vi.fn(async () => []),
    photoUrl: vi.fn(async () => 'https://lh3.googleusercontent.com/x'),
    route: vi.fn(async () => ({ durationSeconds: 60, distanceMeters: 500, polyline: 'abc' })),
    ...overrides,
  };
}

function service(provider: PlacesProvider) {
  const db = openDatabase(':memory:');
  migrate(db);
  return { db, places: new PlacesService(db, provider, 'de', silentLog) };
}

describe('PlacesService', () => {
  it('serves repeated lookups from the cache and lets full details answer snapshot requests', async () => {
    const provider = fakeProvider();
    const { places } = service(provider);
    await places.details('ChIJ123456789', undefined, 'full');
    await places.details('ChIJ123456789', undefined, 'full');
    await places.requireSnapshot('ChIJ123456789');
    expect(provider.details).toHaveBeenCalledTimes(1);
  });

  it('does not cache missing places', async () => {
    const provider = fakeProvider({ details: vi.fn(async () => null) });
    const { places } = service(provider);
    await places.details('ChIJ123456789');
    await places.details('ChIJ123456789');
    expect(provider.details).toHaveBeenCalledTimes(2);
  });

  it('maps provider failures to 502, and a missing key to 503', async () => {
    const failing = fakeProvider({
      textSearch: vi.fn(async () => Promise.reject(new ProviderError('Google ist gerade nicht erreichbar', 500))),
    });
    const error = await service(failing)
      .places.textSearch('x')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).statusCode).toBe(502);

    const disabled = fakeProvider({
      name: 'disabled',
      autocomplete: vi.fn(async () => Promise.reject(new ProviderError('nicht konfiguriert', 503))),
    });
    const disabledError = await service(disabled)
      .places.autocomplete({ input: 'x', scope: 'all' })
      .catch((e: unknown) => e);
    expect((disabledError as HttpError).statusCode).toBe(503);
  });

  it('caches routes, and caches "no route" so the estimate does not cost a call per view', async () => {
    const provider = fakeProvider({ route: vi.fn(async () => null) });
    const { places } = service(provider);
    const a = { lat: 1, lng: 1 };
    const b = { lat: 1.01, lng: 1.01 };
    // Neither transit nor the car route it falls back to: the straight-line estimate, in transit speed.
    expect(await places.route(a, b, 'TRANSIT')).toMatchObject({ estimated: true, fallbackMode: null, polyline: null });
    expect((await places.route(a, b, 'TRANSIT')).estimated).toBe(true);
    expect(provider.route).toHaveBeenCalledTimes(2);
    expect(vi.mocked(provider.route).mock.calls.map((call) => call[2])).toEqual(['TRANSIT', 'DRIVE']);
  });

  it('shows the car route for a transit leg Google cannot route, from the car leg’s cache', async () => {
    const drive = { durationSeconds: 900, distanceMeters: 7000, polyline: 'car' };
    const route = vi.fn(async (_o: unknown, _d: unknown, mode: string) => (mode === 'DRIVE' ? drive : null));
    const provider = fakeProvider({ route });
    const { places } = service(provider);
    const a = { lat: 35.68, lng: 139.76 };
    const b = { lat: 35.71, lng: 139.8 };
    // The day was planned by car first: that leg is cached.
    expect(await places.route(a, b, 'DRIVE')).toEqual({ ...drive, estimated: false, fallbackMode: null });
    expect(await places.route(a, b, 'TRANSIT')).toEqual({ ...drive, estimated: false, fallbackMode: 'DRIVE' });
    expect(await places.route(a, b, 'TRANSIT')).toEqual({ ...drive, estimated: false, fallbackMode: 'DRIVE' });
    // One car lookup, one transit lookup; the transit "no route" is remembered as well.
    expect(route.mock.calls.map((call) => call[2])).toEqual(['DRIVE', 'TRANSIT']);
  });

  it('asks for transit again a month after it had no route', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const route = vi.fn(async (_o: unknown, _d: unknown, mode: string) =>
        mode === 'DRIVE' ? { durationSeconds: 900, distanceMeters: 7000, polyline: 'car' } : null,
      );
      const { places } = service(fakeProvider({ route }));
      const a = { lat: 35.68, lng: 139.76 };
      const b = { lat: 35.71, lng: 139.8 };
      await places.route(a, b, 'TRANSIT');
      route.mockImplementation(async () => ({ durationSeconds: 1200, distanceMeters: 8000, polyline: 'train' }));
      // Asked for the same 10:00 departure, the answer would hardly differ the next day.
      vi.setSystemTime(Date.now() + 2 * 24 * 60 * 60 * 1000);
      expect(await places.route(a, b, 'TRANSIT')).toMatchObject({ fallbackMode: 'DRIVE', polyline: 'car' });
      vi.setSystemTime(Date.now() + 29 * 24 * 60 * 60 * 1000);
      expect(await places.route(a, b, 'TRANSIT')).toEqual({
        durationSeconds: 1200,
        distanceMeters: 8000,
        polyline: 'train',
        estimated: false,
        fallbackMode: null,
      });
      expect(route.mock.calls.map((call) => call[2])).toEqual(['TRANSIT', 'DRIVE', 'TRANSIT']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not stand the car route in for transit when the transit lookup failed, and retries it', async () => {
    const route = vi.fn(async (_o: unknown, _d: unknown, mode: string) => {
      if (mode === 'TRANSIT') throw new ProviderError('Google ist gerade nicht erreichbar', 500);
      return { durationSeconds: 900, distanceMeters: 7000, polyline: 'car' };
    });
    const { places } = service(fakeProvider({ route }));
    const a = { lat: 35.68, lng: 139.76 };
    const b = { lat: 35.71, lng: 139.8 };
    expect(await places.route(a, b, 'TRANSIT')).toMatchObject({ estimated: true, fallbackMode: null, polyline: null });
    await places.route(a, b, 'TRANSIT');
    expect(route.mock.calls.map((call) => call[2])).toEqual(['TRANSIT', 'TRANSIT']);
  });

  it('keeps the estimate when the car lookup for a transit leg fails, and retries only the car route', async () => {
    const route = vi.fn<PlacesProvider['route']>(async (_o, _d, mode) => {
      if (mode === 'DRIVE') throw new Error('timeout');
      return null;
    });
    const { places } = service(fakeProvider({ route }));
    const a = { lat: 35.68, lng: 139.76 };
    const b = { lat: 35.71, lng: 139.8 };
    expect(await places.route(a, b, 'TRANSIT')).toMatchObject({ estimated: true, fallbackMode: null });
    route.mockImplementation(async (_o, _d, mode) =>
      mode === 'DRIVE' ? { durationSeconds: 900, distanceMeters: 7000, polyline: 'car' } : null,
    );
    expect(await places.route(a, b, 'TRANSIT')).toMatchObject({ estimated: false, fallbackMode: 'DRIVE', polyline: 'car' });
    expect(route.mock.calls.map((call) => call[2])).toEqual(['TRANSIT', 'DRIVE', 'DRIVE']);
  });

  it('keeps the estimate for a flight-length transit leg instead of asking for a days-long drive', async () => {
    const route = vi.fn(async (_o: unknown, _d: unknown, mode: string) =>
      mode === 'DRIVE' ? { durationSeconds: 200_000, distanceMeters: 5_000_000, polyline: 'road' } : null,
    );
    const { places } = service(fakeProvider({ route }));
    const frankfurt = { lat: 50.03, lng: 8.56 };
    const doha = { lat: 25.27, lng: 51.61 };
    expect(await places.route(frankfurt, doha, 'TRANSIT')).toMatchObject({ estimated: true, fallbackMode: null, polyline: null });
    expect(route.mock.calls.map((call) => call[2])).toEqual(['TRANSIT']);
    // Tokyo → Kyoto (about 370 km) still gets the car route.
    expect(await places.route({ lat: 35.68, lng: 139.77 }, { lat: 34.99, lng: 135.76 }, 'TRANSIT')).toMatchObject({
      fallbackMode: 'DRIVE',
    });
  });

  it('estimates an unroutable leg over 1000 km as a flight, in any mode', async () => {
    const { places } = service(fakeProvider({ route: vi.fn(async () => null) }));
    const doha = { lat: 25.27, lng: 51.61 };
    const narita = { lat: 35.77, lng: 140.39 };
    // About 8,300 km: 10 h 20 min in the air at 800 km/h plus 2 h at the airports, not 22 days by bus.
    const flight = await places.route(doha, narita, 'TRANSIT');
    expect(flight).toMatchObject({ estimated: true, fallbackMode: null, polyline: null });
    expect(flight.distanceMeters).toBe(Math.round(haversineMeters(doha, narita)));
    expect(flight.durationSeconds).toBe(Math.round((flight.distanceMeters / 800_000) * 3600) + 7200);
    expect((await places.route(doha, narita, 'WALK')).durationSeconds).toBe(flight.durationSeconds);

    // Below it, the mode's own speed on the detoured distance: Tokyo → Kyoto (about 370 km) on foot.
    const tokyo = { lat: 35.68, lng: 139.77 };
    const kyoto = { lat: 34.99, lng: 135.76 };
    const train = await places.route(tokyo, kyoto, 'WALK');
    expect(train.distanceMeters).toBe(Math.round(haversineMeters(tokyo, kyoto) * 1.3));
    expect(train.durationSeconds).toBe(Math.round((train.distanceMeters / 4800) * 3600));
  });

  it('only falls back to the car for transit', async () => {
    const route = vi.fn(async () => null);
    const { places } = service(fakeProvider({ route }));
    expect(await places.route({ lat: 1, lng: 1 }, { lat: 1.01, lng: 1.01 }, 'WALK')).toMatchObject({ estimated: true });
    expect(route).toHaveBeenCalledTimes(1);
  });

  it('falls back to an estimate when routing throws, and retries next time', async () => {
    const provider = fakeProvider({ route: vi.fn(async () => Promise.reject(new Error('timeout'))) });
    const { places } = service(provider);
    const leg = await places.route({ lat: 1, lng: 1 }, { lat: 1.01, lng: 1.01 }, 'DRIVE');
    expect(leg).toMatchObject({ estimated: true, polyline: null });
    await places.route({ lat: 1, lng: 1 }, { lat: 1.01, lng: 1.01 }, 'DRIVE');
    expect(provider.route).toHaveBeenCalledTimes(2);
  });

  it('refreshes an expired photo name through the place', async () => {
    const photoUrl = vi.fn(async (name: string) => (name.endsWith('/new') ? 'https://lh3.googleusercontent.com/new' : null));
    const provider = fakeProvider({ photoUrl });
    const { places, db } = service(provider);
    db.prepare("INSERT INTO api_cache (cache_key, data_json, fetched_at) VALUES ('search:x', ?, ?)").run(
      JSON.stringify([{ photoName: 'places/ChIJ123456789/photos/old' }]),
      new Date().toISOString(),
    );
    expect(await places.photoUrl('places/ChIJ123456789/photos/old', 400)).toBe('https://lh3.googleusercontent.com/new');
    expect(provider.details).toHaveBeenCalledWith('ChIJ123456789', undefined, 'photos');
    // The resolved URL is remembered for the old name.
    await places.photoUrl('places/ChIJ123456789/photos/old', 400);
    expect(photoUrl).toHaveBeenCalledTimes(2);
  });
});

describe('sessions', () => {
  it('expires old sessions and renews ones past half their lifetime', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    const auth = new AuthStore(db, 30);
    const user = auth.createUser('a@example.com', 'A', 'x');

    const fresh = auth.createSession(user.id);
    expect(auth.resolveSession(fresh.token)).toMatchObject({ user: { id: user.id }, renewedUntil: null });

    const aging = auth.createSession(user.id);
    db.prepare('UPDATE sessions SET expires_at = ?').run(new Date(Date.now() + 5 * 86_400_000).toISOString());
    const renewed = auth.resolveSession(aging.token);
    expect(renewed?.renewedUntil!.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    db.prepare('UPDATE sessions SET expires_at = ?').run(new Date(Date.now() - 1000).toISOString());
    expect(auth.resolveSession(aging.token)).toBeNull();
    expect((db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n).toBe(1);
    expect(auth.pruneExpiredSessions()).toBe(1);
  });
});

describe('registration', () => {
  let t: TestApp;
  afterEach(() => t.close());

  it('lets only one of two simultaneous first sign-ups through', async () => {
    t = await createTestApp();
    const [a, b] = await Promise.all([
      new Client(t.app).post('/api/auth/register', { email: 'a@example.com', name: 'A', password: 'passwort123' }),
      new Client(t.app).post('/api/auth/register', { email: 'b@example.com', name: 'B', password: 'passwort123' }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 403]);
  });

  it('answers a duplicate e-mail with 409, also when racing', async () => {
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' });
    const body = { email: 'same@example.com', name: 'S', password: 'passwort123' };
    const statuses = (
      await Promise.all([new Client(t.app).post('/api/auth/register', body), new Client(t.app).post('/api/auth/register', body)])
    )
      .map((r) => r.statusCode)
      .sort();
    expect(statuses).toEqual([201, 409]);
  });

  it('requires the setup token when one is configured', async () => {
    t = await createTestApp({ SETUP_TOKEN: 'geheimer-code-42' });
    const client = new Client(t.app);
    expect((await client.get('/api/config')).json().setupTokenRequired).toBe(true);
    const body = { email: 'a@example.com', name: 'A', password: 'passwort123' };
    expect((await client.post('/api/auth/register', body)).statusCode).toBe(403);
    expect((await client.post('/api/auth/register', { ...body, setupToken: 'falsch' })).statusCode).toBe(403);
    expect((await client.post('/api/auth/register', { ...body, setupToken: 'geheimer-code-42' })).statusCode).toBe(201);
  });
});

describe('request guard', () => {
  it('applies session and CSRF checks to encoded API paths too', async () => {
    const t = await createTestApp();
    try {
      const response = await t.app.inject({ method: 'POST', url: '/%61pi/trips', payload: {} });
      expect(response.statusCode).toBe(403);
    } finally {
      await t.close();
    }
  });
});

describe('loadConfig', () => {
  it('rejects broken values with a readable message', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ PLACES_PROVIDER: 'google' })).toThrow(/GOOGLE_MAPS_API_KEY/);
    expect(() => loadConfig({ TRUST_PROXY: 'everyone' })).toThrow(/TRUST_PROXY/);
    expect(() => loadConfig({ SETUP_TOKEN: 'kurz' })).toThrow(/SETUP_TOKEN/);
  });

  it('parses proxy trust as hops or address lists and derives secure cookies from it', () => {
    expect(loadConfig({}).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: 'true' })).toMatchObject({ trustProxy: 1, cookieSecure: true });
    expect(loadConfig({ TRUST_PROXY: '2' }).trustProxy).toBe(2);
    expect(loadConfig({ TRUST_PROXY: '172.16.0.0/12, 10.0.0.1' }).trustProxy).toEqual(['172.16.0.0/12', '10.0.0.1']);
    expect(loadConfig({ TRUST_PROXY: '1', COOKIE_SECURE: 'false' }).cookieSecure).toBe(false);
  });

  it('flags a server key that would be handed to the browser', () => {
    expect(loadConfig({ GOOGLE_MAPS_API_KEY: 'server' })).toMatchObject({
      browserKeyIsServerKey: true,
      placesProvider: 'google',
    });
    expect(loadConfig({ GOOGLE_MAPS_API_KEY: 'server', GOOGLE_MAPS_BROWSER_KEY: 'browser' }).browserKeyIsServerKey).toBe(false);
    expect(loadConfig({ GOOGLE_MAPS_API_KEY: '' }).placesProvider).toBe('disabled');
  });
});

describe('database snapshots', () => {
  it('writes one complete snapshot per day and keeps only the newest ones', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { snapshotDatabase } = await import('../src/db/backup');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itinera-backup-'));
    // A fixed clock: the seeded snapshots must be older than "today".
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T10:00:00Z'));
    try {
      const db = openDatabase(':memory:');
      migrate(db);
      db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now')").run();
      for (const day of ['2026-01-01', '2026-01-02', '2026-01-03']) fs.writeFileSync(path.join(dir, `itinera-${day}.db`), '');

      const created = await snapshotDatabase(db, dir, 2, silentLog);
      expect(created).toMatch(/itinera-2026-06-15\.db$/);
      expect(await snapshotDatabase(db, dir, 2, silentLog)).toBeNull();
      expect(fs.readdirSync(dir).sort()).toEqual(['itinera-2026-01-03.db', path.basename(created!)].sort());

      const copy = openDatabase(created!);
      expect((copy.prepare('SELECT email FROM users').get() as { email: string }).email).toBe('a@b.c');
      copy.close();
      expect(await snapshotDatabase(db, dir, 0, silentLog)).toBeNull();

      // A partial file left by a crash does not block the next snapshot and is cleaned up.
      fs.writeFileSync(path.join(dir, 'itinera-2026-06-16.db.partial'), 'garbage');
      vi.setSystemTime(new Date('2026-06-16T10:00:00Z'));
      expect(await snapshotDatabase(db, dir, 2, silentLog)).toMatch(/itinera-2026-06-16\.db$/);
      expect(fs.readdirSync(dir).filter((f) => f.endsWith('.partial'))).toEqual([]);
    } finally {
      vi.useRealTimers();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
