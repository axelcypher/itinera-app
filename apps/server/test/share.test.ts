import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PhotoAlbum, PublicTrip, ShareLinkResult, TripDetail, TripMutationResult } from '@itinera/shared';
import type { PhotoLibrary } from '../src/photos/immich';
import { MockPlacesProvider } from '../src/places/mock';
import type { PlacesProvider } from '../src/places/provider';
import { Client, createTestApp, type TestApp } from './helpers';

const ALBUM = '0b8a8a3e-1111-4c2e-9a51-5d1f2c3a4b5c';
const ASSET = 'a55e7000-0000-4000-8000-000000000001';
const OTHER_ASSET = 'a55e7000-0000-4000-8000-000000000002';

/** The offline fixtures, with Google photos resolving to a fake CDN address. */
const photoProvider = (): PlacesProvider =>
  Object.assign(new MockPlacesProvider(), {
    photoUrl: async (photoName: string, maxWidth: number) => `https://lh3.googleusercontent.com/${photoName}=w${maxWidth}`,
  });

class FakeLibrary implements PhotoLibrary {
  thumbnails: string[] = [];
  async albums(): Promise<PhotoAlbum[]> {
    return [];
  }
  async albumPhotos() {
    return [
      { id: ASSET, fileName: 'a.jpg', takenAt: '2026-05-01T10:00', lat: null, lng: null },
      { id: OTHER_ASSET, fileName: 'b.jpg', takenAt: '2026-05-01T11:00', lat: null, lng: null },
    ];
  }
  async thumbnail(id: string) {
    this.thumbnails.push(id);
    return { data: Buffer.from('jpeg'), contentType: 'image/jpeg' };
  }
}

describe('public presentation link', () => {
  let t: TestApp;
  let library: FakeLibrary;
  let owner: Client;
  let stranger: Client;
  let trip: TripDetail;
  let tower: string;
  let hotel: string;

  const share = async (notes?: boolean) => {
    const response = await owner.post(`/api/trips/${trip.id}/share`, notes === undefined ? undefined : { notes });
    expect(response.statusCode).toBe(201);
    return response.json() as ShareLinkResult;
  };
  const token = (result: ShareLinkResult) => result.path.replace('/share/', '');

  beforeEach(async () => {
    library = new FakeLibrary();
    t = await createTestApp(
      { IMMICH_URL: 'https://immich.example.net', IMMICH_API_KEY: 'k', ALLOW_REGISTRATION: 'true' },
      photoProvider(),
      library,
    );
    owner = await new Client(t.app).register();
    stranger = new Client(t.app);
    trip = await owner.createTrip();
    const day = trip.sections.find((s) => s.date === '2026-05-01')!;
    const add = (body: object) => owner.post(`/api/trips/${trip.id}/sections/${day.id}/items`, body);
    tower = ((await add({ type: 'place', placeId: 'mock_belem_tower' })).json() as TripMutationResult).id!;
    await owner.patch(`/api/trips/${trip.id}/items/${tower}`, { notes: 'Tickets online, Code 4711' });
    await add({ type: 'note', text: 'Privat: Geld abheben' });
    const checklist = (
      (await owner.post(`/api/trips/${trip.id}/sections`, { type: 'checklist', title: 'Packliste' })).json() as TripMutationResult
    ).id!;
    await owner.post(`/api/trips/${trip.id}/sections/${checklist}/items`, { type: 'todo', text: 'Reisepass' });
    await owner.post(`/api/trips/${trip.id}/reservations`, {
      type: 'flight',
      title: 'TAP',
      confirmationCode: 'ABC123',
      cost: 180,
    });
    // The day starts at a hotel; the leg from it has its own mode, which names the booking.
    hotel = (
      (
        await owner.post(`/api/trips/${trip.id}/reservations`, {
          type: 'lodging',
          placeId: 'mock_hotel_baixa',
          startAt: '2026-04-30T15:00',
          endAt: '2026-05-02T11:00',
        })
      ).json() as TripMutationResult
    ).id!;
    const leg = await owner.patch(`/api/trips/${trip.id}/sections/${day.id}`, {
      startLeg: { from: hotel, to: tower, legMode: 'WALK' },
    });
    expect(leg.statusCode).toBe(200);
    await owner.post(`/api/trips/${trip.id}/expenses`, { title: 'Eintritt', amount: 15, category: 'sightseeing' });
    await owner.patch(`/api/trips/${trip.id}`, { notes: 'Hotel-Code 1234' });
    await owner.put(`/api/trips/${trip.id}/photos`, { albumId: ALBUM, assignments: [{ assetId: ASSET, itemId: tower }] });
  });
  afterEach(() => t.close());

  it('shows the places and photos without a session, and nothing private', async () => {
    await owner.patch(`/api/trips/${trip.id}/items/${tower}`, { rating: 5, restaurant: true, foodRating: { taste: 4 } });
    const created = await share();
    expect(created.path).toMatch(/^\/share\/[A-Za-z0-9_-]{43}$/);
    expect(created.trip.publicShare).toEqual({ notes: false });

    const response = await stranger.get(`/api/public/${token(created)}`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
    const shown = response.json() as PublicTrip;
    expect(Object.keys(shown).sort()).toEqual(['cover', 'destination', 'endDate', 'photos', 'sections', 'startDate', 'title']);
    expect(shown.sections.some((s) => s.type === 'checklist')).toBe(false);
    const items = shown.sections.flatMap((s) => s.items);
    expect(items.map((i) => i.type)).toEqual(['place']);
    expect(items[0]!.notes).toBe('');
    expect(items[0]!.rating).toBeNull();
    expect(items[0]!.foodRating).toEqual({ taste: null, service: null, ambience: null, value: null });
    // Photos by their own id only: the Immich asset ids stay on the server.
    expect(shown.photos).toHaveLength(1);
    expect(shown.photos[0]).toMatchObject({ itemId: tower, assetId: '' });
    // Hidden ones are left out, so the flag would say nothing.
    expect(shown.photos[0]).not.toHaveProperty('hidden');
    expect(response.body).not.toContain(ASSET);
    expect(response.body).not.toContain(hotel);
    for (const secret of ['ABC123', 'Hotel-Code', 'Geld abheben', 'Reisepass', 'Eintritt', 'Code 4711']) {
      expect(response.body).not.toContain(secret);
    }
  });

  it('shows the places’ notes only when the link was made with them', async () => {
    const created = await share(true);
    expect(created.trip.publicShare).toEqual({ notes: true });
    const shown = (await stranger.get(`/api/public/${token(created)}`)).json() as PublicTrip;
    expect(shown.sections.flatMap((s) => s.items)[0]!.notes).toBe('Tickets online, Code 4711');
  });

  it('a new link replaces the old one, and ending the share stops it', async () => {
    const first = await share();
    const second = await share();
    expect((await stranger.get(`/api/public/${token(first)}`)).statusCode).toBe(404);
    expect((await stranger.get(`/api/public/${token(second)}`)).statusCode).toBe(200);
    const ended = await owner.delete(`/api/trips/${trip.id}/share`);
    expect((ended.json() as TripMutationResult).trip.publicShare).toBeNull();
    expect((await stranger.get(`/api/public/${token(second)}`)).statusCode).toBe(404);
    expect((await stranger.get('/api/public/not-a-token')).statusCode).toBe(404);
  });

  it('only the owner can make or end a link', async () => {
    expect((await stranger.post(`/api/trips/${trip.id}/share`)).statusCode).toBe(401);
    const other = await new Client(t.app).register('gast@example.com');
    expect((await other.post(`/api/trips/${trip.id}/share`)).statusCode).toBe(404);
    expect((await other.delete(`/api/trips/${trip.id}/share`)).statusCode).toBe(404);
  });

  it('leaves out list places without photos, which the presentation does not show', async () => {
    const ideas = trip.sections.find((s) => s.type === 'list')!;
    const add = (placeId: string) => owner.post(`/api/trips/${trip.id}/sections/${ideas.id}/items`, { type: 'place', placeId });
    const hidden = ((await add('mock_castelo')).json() as TripMutationResult).id!;
    await owner.patch(`/api/trips/${trip.id}/items/${hidden}`, { notes: 'Schlüssel bei der Nachbarin' });
    const visited = ((await add('mock_alfama')).json() as TripMutationResult).id!;
    await owner.put(`/api/trips/${trip.id}/photos`, {
      albumId: ALBUM,
      assignments: [
        { assetId: ASSET, itemId: tower },
        { assetId: OTHER_ASSET, itemId: visited },
      ],
    });
    const link = token(await share(true));
    const response = await stranger.get(`/api/public/${link}`);
    const shown = response.json() as PublicTrip;
    // The list itself stays (its position decides the colours), with only the place that has photos.
    expect(shown.sections.find((s) => s.id === ideas.id)!.items.map((i) => i.id)).toEqual([visited]);
    expect(response.body).not.toContain('Nachbarin');
    expect((await stranger.get(`/api/public/${link}/places/mock_castelo`)).statusCode).toBe(404);
  });

  it('keeps an emptied list for the colours, but not its name', async () => {
    const ideas = trip.sections.find((s) => s.type === 'list')!;
    await owner.patch(`/api/trips/${trip.id}/sections/${ideas.id}`, {
      title: 'Geschenkideen für Anna',
      subtitle: 'Nicht verraten',
    });
    await owner.post(`/api/trips/${trip.id}/sections/${ideas.id}/items`, { type: 'place', placeId: 'mock_castelo' });
    const visited = (
      (await owner.post(`/api/trips/${trip.id}/sections`, { type: 'list', title: 'Besucht' })).json() as TripMutationResult
    ).id!;
    const alfama = (
      (
        await owner.post(`/api/trips/${trip.id}/sections/${visited}/items`, { type: 'place', placeId: 'mock_alfama' })
      ).json() as TripMutationResult
    ).id!;
    await owner.put(`/api/trips/${trip.id}/photos`, {
      albumId: ALBUM,
      assignments: [
        { assetId: ASSET, itemId: tower },
        { assetId: OTHER_ASSET, itemId: alfama },
      ],
    });
    const response = await stranger.get(`/api/public/${token(await share())}`);
    const shown = response.json() as PublicTrip;
    expect(shown.sections.find((s) => s.id === ideas.id)).toMatchObject({ title: '', subtitle: '', items: [] });
    // A list that keeps a place keeps its name.
    expect(shown.sections.find((s) => s.id === visited)).toMatchObject({ title: 'Besucht' });
    expect(response.body).not.toContain('Anna');
    expect(response.body).not.toContain('verraten');
  });

  it('looks up Google details and photos for the trip’s own places only', async () => {
    // Names the server handed out: the place's own photo and the trip's cover.
    t.db
      .prepare(
        "UPDATE items SET place_json = json_set(place_json, '$.photoName', 'places/mock_belem_tower/photos/p1') WHERE id = ?",
      )
      .run(tower);
    t.db.prepare("UPDATE trips SET cover_photo_name = 'places/mock_lisbon_city/photos/p1' WHERE id = ?").run(trip.id);
    const link = token(await share());
    const details = await stranger.get(`/api/public/${link}/places/mock_belem_tower`);
    expect(details.statusCode).toBe(200);
    expect(details.json()).toMatchObject({ name: 'Torre de Belém' });
    expect((await stranger.get(`/api/public/${link}/places/mock_colosseum`)).statusCode).toBe(404);

    const photo = await stranger.get(`/api/public/${link}/place-photo?name=places/mock_belem_tower/photos/p1&w=1600`);
    // Downloaded once and served from the server, so later views cost no Google call.
    expect(photo.statusCode).toBe(200);
    expect(photo.headers['content-type']).toBe('image/jpeg');
    expect(photo.body).toBe('https://lh3.googleusercontent.com/places/mock_belem_tower/photos/p1=w1600');
    // The destination's photo (the title page's cover) is allowed too.
    expect((await stranger.get(`/api/public/${link}/place-photo?name=places/mock_lisbon_city/photos/p1&w=1200`)).statusCode).toBe(
      200,
    );
    expect((await stranger.get(`/api/public/${link}/place-photo?name=places/mock_colosseum/photos/p1&w=1600`)).statusCode).toBe(
      404,
    );
    // A made-up photo of an allowed place is refused before it could cost a Google call.
    expect(
      (await stranger.get(`/api/public/${link}/place-photo?name=places/mock_belem_tower/photos/made-up&w=1600`)).statusCode,
    ).toBe(404);
    // The plan's thumbnails; odd widths would each be another billed Google photo.
    expect((await stranger.get(`/api/public/${link}/place-photo?name=places/mock_belem_tower/photos/p1&w=400`)).statusCode).toBe(
      200,
    );
    expect((await stranger.get(`/api/public/${link}/place-photo?name=places/mock_belem_tower/photos/p1&w=640`)).statusCode).toBe(
      400,
    );
  });

  it('serves the trip’s own photos by their id, and no others', async () => {
    const link = token(await share());
    const shown = (await stranger.get(`/api/public/${link}`)).json() as PublicTrip;
    const image = await stranger.get(`/api/public/${link}/photos/${shown.photos[0]!.id}`);
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/jpeg');
    expect(image.headers['cache-control']).toBe('private, max-age=3600');
    expect(library.thumbnails).toEqual([ASSET]);
    // An asset id (or any photo of another trip) is not a photo of this link.
    expect((await stranger.get(`/api/public/${link}/photos/${OTHER_ASSET}`)).statusCode).toBe(404);
  });

  it('leaves hidden photos out, and list places whose photos are all hidden', async () => {
    const ideas = trip.sections.find((s) => s.type === 'list')!;
    const alfama = (
      (
        await owner.post(`/api/trips/${trip.id}/sections/${ideas.id}/items`, { type: 'place', placeId: 'mock_alfama' })
      ).json() as TripMutationResult
    ).id!;
    const saved = (
      (
        await owner.put(`/api/trips/${trip.id}/photos`, {
          albumId: ALBUM,
          assignments: [
            { assetId: ASSET, itemId: tower },
            { assetId: OTHER_ASSET, itemId: alfama },
          ],
        })
      ).json() as TripMutationResult
    ).trip;
    const link = token(await share());
    const before = (await stranger.get(`/api/public/${link}`)).json() as PublicTrip;
    expect(before.photos).toHaveLength(2);

    await owner.patch(`/api/trips/${trip.id}/photos`, { photoIds: saved.photos.map((p) => p.id), hidden: true });
    const shown = (await stranger.get(`/api/public/${link}`)).json() as PublicTrip;
    expect(shown.photos).toEqual([]);
    // The day's place stays (the plan shows it); the list place only had hidden photos.
    expect(shown.sections.flatMap((s) => s.items).map((i) => i.id)).toEqual([tower]);
    for (const photo of before.photos) {
      expect((await stranger.get(`/api/public/${link}/photos/${photo.id}`)).statusCode).toBe(404);
    }
    expect(library.thumbnails).toEqual([]);
  });

  it('leaves the photos out when the owner may not use the photo library', async () => {
    // Only the first account may use the library; a second one's trip has a photo row all the same.
    const guest = await new Client(t.app).register('gast@example.com');
    const own = await guest.createTrip();
    const day = own.sections.find((s) => s.type === 'day')!;
    const item = (
      (
        await guest.post(`/api/trips/${own.id}/sections/${day.id}/items`, { type: 'place', placeId: 'mock_alfama' })
      ).json() as TripMutationResult
    ).id!;
    t.db
      .prepare("INSERT INTO item_photos (id, trip_id, item_id, asset_id, taken_at, created_at) VALUES (?, ?, ?, ?, NULL, '')")
      .run('7e57e57e-0000-4000-8000-000000000001', own.id, item, ASSET);
    const link = ((await guest.post(`/api/trips/${own.id}/share`)).json() as ShareLinkResult).path.replace('/share/', '');
    expect(((await stranger.get(`/api/public/${link}`)).json() as PublicTrip).photos).toEqual([]);
    expect((await stranger.get(`/api/public/${link}/photos/7e57e57e-0000-4000-8000-000000000001`)).statusCode).toBe(404);
    expect(library.thumbnails).toEqual([]);
  });
});
