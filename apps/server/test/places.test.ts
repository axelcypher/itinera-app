import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TravelMode } from '@itinera/shared';
import { GooglePlacesProvider, transitDepartureTime } from '../src/places/google';
import { ProviderError } from '../src/places/provider';
import { Client, createTestApp, type TestApp } from './helpers';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('places API', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
  });
  afterEach(() => t.close());

  it('requires a session for lookups', async () => {
    const response = await t.app.inject({ method: 'GET', url: '/api/places/autocomplete?q=lis' });
    expect(response.statusCode).toBe(401);
  });

  it('autocompletes, restricted to regions when asked', async () => {
    const client = await new Client(t.app).register();
    const all = (await client.get('/api/places/autocomplete?q=lissabon')).json();
    expect(all.length).toBeGreaterThan(1);
    const regions = (await client.get('/api/places/autocomplete?q=lissabon&scope=regions')).json();
    expect(regions).toEqual([expect.objectContaining({ placeId: 'mock_lisbon_city', primaryText: 'Lissabon' })]);
  });

  it('returns details and 404 for unknown places', async () => {
    const client = await new Client(t.app).register();
    expect((await client.get('/api/places/mock_castelo')).json().name).toBe('Castelo de São Jorge');
    expect((await client.get('/api/places/mock_nothing_here')).statusCode).toBe(404);
    expect((await client.get('/api/places/bad%20id!')).statusCode).toBe(400);
  });

  it('only accepts Google photo resource names', async () => {
    const client = await new Client(t.app).register();
    const bad = await client.get(`/api/places/photo?name=${encodeURIComponent('https://evil.example/x')}`);
    expect(bad.statusCode).toBe(400);
    const missing = await client.get('/api/places/photo?name=places/abc/photos/def');
    expect(missing.statusCode).toBe(404);
  });

  it('explains a missing Google key', async () => {
    const disabled = await createTestApp({ PLACES_PROVIDER: 'disabled' });
    try {
      const client = await new Client(disabled.app).register();
      const response = await client.get('/api/places/autocomplete?q=lis');
      expect(response.statusCode).toBe(503);
      expect(response.json().message).toMatch(/GOOGLE_MAPS_API_KEY/);
    } finally {
      await disabled.close();
    }
  });
});

describe('GooglePlacesProvider', () => {
  it('sends the key as a header and maps place details', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        id: 'ChIJ123456789',
        displayName: { text: 'Castelo' },
        formattedAddress: 'Lissabon',
        location: { latitude: 38.71, longitude: -9.13 },
        rating: 4.5,
        userRatingCount: 100,
        photos: [{ name: 'places/ChIJ123456789/photos/p1', authorAttributions: [{ displayName: 'Ana', uri: 'https://x' }] }],
        regularOpeningHours: { weekdayDescriptions: ['Montag: 9–18 Uhr'] },
        primaryTypeDisplayName: { text: 'Burg' },
        priceLevel: 'PRICE_LEVEL_MODERATE',
      }),
    );
    const provider = new GooglePlacesProvider('secret-key', 'de', fetchFn as unknown as typeof fetch);
    const place = await provider.details('ChIJ123456789', '3b2f7c1e-4d6a-4f1e-9a3b-2c1d0e9f8a7b');

    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/places/ChIJ123456789?languageCode=de&sessionToken=');
    expect(url).not.toContain('secret-key');
    expect((init.headers as Record<string, string>)['X-Goog-Api-Key']).toBe('secret-key');
    expect((init.headers as Record<string, string>)['X-Goog-FieldMask']).toContain('regularOpeningHours.weekdayDescriptions');
    expect(place).toMatchObject({
      placeId: 'ChIJ123456789',
      name: 'Castelo',
      lat: 38.71,
      photoName: 'places/ChIJ123456789/photos/p1',
      category: 'Burg',
      priceLevel: 2,
      openingHours: ['Montag: 9–18 Uhr'],
    });
    expect(place!.photos[0]!.attributions).toEqual([{ name: 'Ana', uri: 'https://x' }]);
  });

  it('restricts destination search to regions and maps suggestions', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        suggestions: [
          {
            placePrediction: {
              placeId: 'ChIJabcdefghij',
              structuredFormat: { mainText: { text: 'Porto' }, secondaryText: { text: 'Portugal' } },
              types: ['locality'],
            },
          },
        ],
      }),
    );
    const provider = new GooglePlacesProvider('k', 'de', fetchFn as unknown as typeof fetch);
    const result = await provider.autocomplete({ input: 'Por', scope: 'regions', bias: { lat: 1, lng: 2 } });
    const body = JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ input: 'Por', includedPrimaryTypes: ['(regions)'], languageCode: 'de' });
    expect(body.locationBias.circle.center).toEqual({ latitude: 1, longitude: 2 });
    expect(result).toEqual([{ placeId: 'ChIJabcdefghij', primaryText: 'Porto', secondaryText: 'Portugal', types: ['locality'] }]);
  });

  it('parses route durations and only asks for traffic-unaware driving', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ routes: [{ duration: '754s', distanceMeters: 5300, polyline: { encodedPolyline: 'abc' } }] }),
    );
    const provider = new GooglePlacesProvider('k', 'de', fetchFn as unknown as typeof fetch);
    const leg = await provider.route({ lat: 1, lng: 1 }, { lat: 1.01, lng: 1.01 }, 'WALK');
    const body = JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.travelMode).toBe('WALK');
    expect(body.routingPreference).toBeUndefined();
    expect(leg).toEqual({ durationSeconds: 754, distanceMeters: 5300, polyline: 'abc' });
  });

  it('asks for transit at the next 10:00 at the origin, not at night', async () => {
    const tokyo = { lat: 35.68, lng: 139.76 };
    // 00:00 in Tokyo: the same day's 10:00. 11:00 in Tokyo: the next day's.
    expect(transitDepartureTime(tokyo, new Date('2026-10-29T15:00:00Z'))).toBe('2026-10-30T01:00:00.000Z');
    expect(transitDepartureTime(tokyo, new Date('2026-10-30T02:00:00Z'))).toBe('2026-10-31T01:00:00.000Z');
    // Lisbon on the day clocks go back (UTC+1 → UTC+0).
    expect(transitDepartureTime({ lat: 38.72, lng: -9.14 }, new Date('2026-10-25T05:00:00Z'))).toBe('2026-10-25T10:00:00.000Z');

    const fetchFn = vi.fn(async () => jsonResponse({}));
    const provider = new GooglePlacesProvider('k', 'de', fetchFn as unknown as typeof fetch);
    const body = async (mode: TravelMode) => {
      fetchFn.mockClear();
      expect(await provider.route(tokyo, { lat: 35.71, lng: 139.8 }, mode)).toBeNull();
      return JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    };
    const departure = Date.parse((await body('TRANSIT')).departureTime);
    expect(departure).toBeGreaterThan(Date.now());
    expect(departure - Date.now()).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
    expect((await body('DRIVE')).departureTime).toBeUndefined();
  });

  it('keeps Google error text out of the user-facing message', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ error: { message: 'API key not valid for project 123456' } }, 403));
    const provider = new GooglePlacesProvider('k', 'de', fetchFn as unknown as typeof fetch);
    const error = await provider.textSearch({ query: 'x' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).message).not.toContain('123456');
    expect((error as ProviderError).message).toMatch(/abgelehnt/);
    expect((error as ProviderError).upstreamDetail).toContain('API key not valid');
    expect((error as ProviderError).upstreamStatus).toBe(403);
  });

  it('reports a bad request as an error, not as a missing place', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ error: { message: 'INVALID_ARGUMENT' } }, 400));
    const provider = new GooglePlacesProvider('k', 'de', fetchFn as unknown as typeof fetch);
    await expect(provider.details('ChIJ123456789')).rejects.toBeInstanceOf(ProviderError);
  });

  it('asks only for snapshot fields when storing a place', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ id: 'ChIJ123456789', location: { latitude: 1, longitude: 2 } }));
    const provider = new GooglePlacesProvider('k', 'de', fetchFn as unknown as typeof fetch);
    await provider.details('ChIJ123456789', undefined, 'snapshot');
    const mask = ((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>)[
      'X-Goog-FieldMask'
    ]!;
    expect(mask).toContain('displayName');
    expect(mask).not.toContain('editorialSummary');
    expect(mask).not.toContain('regularOpeningHours');
  });

  it('shapes text search and photo requests', async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url.includes('/media') ? jsonResponse({ photoUri: 'https://lh3.googleusercontent.com/p' }) : jsonResponse({ places: [] }),
    );
    const provider = new GooglePlacesProvider('k', 'de', fetchFn as unknown as typeof fetch);
    await provider.textSearch({ query: 'Museen in Rom', bias: { lat: 41.9, lng: 12.5 }, limit: 5 });
    const [searchUrl, searchInit] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(searchUrl).toMatch(/places:searchText$/);
    expect(JSON.parse(searchInit.body as string)).toMatchObject({ textQuery: 'Museen in Rom', pageSize: 5, languageCode: 'de' });
    expect((searchInit.headers as Record<string, string>)['X-Goog-FieldMask']).toMatch(/^places\./);

    expect(await provider.photoUrl('places/abc/photos/def', 400)).toBe('https://lh3.googleusercontent.com/p');
    const [photoUrl] = fetchFn.mock.calls[1] as unknown as [string];
    expect(photoUrl).toContain('/places/abc/photos/def/media?maxWidthPx=400&skipHttpRedirect=true');
    expect(photoUrl).not.toContain('key=');
  });

  it('treats unknown place ids as missing', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ error: { message: 'Not found' } }, 404));
    const provider = new GooglePlacesProvider('k', 'de', fetchFn as unknown as typeof fetch);
    expect(await provider.details('ChIJ123456789')).toBeNull();
  });
});
