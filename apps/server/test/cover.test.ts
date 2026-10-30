import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PhotoAlbum, PlaceDetails, PublicTrip, ShareLinkResult, TripDetail, TripMutationResult } from '@itinera/shared';
import { migrate, openDatabase } from '../src/db/database';
import { migrations } from '../src/db/migrations';
import type { PhotoLibrary } from '../src/photos/immich';
import { MockPlacesProvider } from '../src/places/mock';
import { ProviderError, type PlacesProvider } from '../src/places/provider';
import { PlacesService } from '../src/places/service';
import { imageType } from '../src/routes/cover';
import { TripCovers } from '../src/trips/covers';
import { TripExtrasStore } from '../src/trips/extras-store';
import { Client, createTestApp, multipart, type TestApp } from './helpers';

const ALBUM = '0b8a8a3e-1111-4c2e-9a51-5d1f2c3a4b5c';
/** Holds ASSET only. */
const OTHER_ALBUM = '0b8a8a3e-2222-4c2e-9a51-5d1f2c3a4b5c';
/** Holds ASSET_2 only. */
const THIRD_ALBUM = '0b8a8a3e-3333-4c2e-9a51-5d1f2c3a4b5c';
const ASSET = 'a55e7000-0000-4000-8000-000000000001';
const ASSET_2 = 'a55e7000-0000-4000-8000-000000000002';
const NOT_IN_ALBUM = 'a55e7000-0000-4000-8000-000000000009';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x40, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(64, 3)]);

/** Places whose lookup fails (Google down). */
const down = new Set<string>();

/** The offline fixtures with Google photos: a first photo per place and three more, each by its author. */
function photoProvider(): PlacesProvider {
  const mock = new MockPlacesProvider();
  const details = mock.details.bind(mock);
  return Object.assign(mock, {
    details: async (placeId: string) => {
      if (placeId === 'mock_down_place' || down.has(placeId)) throw new ProviderError('Google ist gerade nicht erreichbar');
      const place = await details(placeId);
      if (!place) return null;
      const photo = (n: string) => `places/${place.placeId}/photos/${n}`;
      return {
        ...place,
        photoName: photo('first'),
        photos: ['first', 'p1', 'p2', 'p3'].map((n) => ({ name: photo(n), attributions: [{ name: `Autor ${n}`, uri: null }] })),
      };
    },
    photoUrl: async (photoName: string, maxWidth: number) => `https://lh3.googleusercontent.com/${photoName}=w${maxWidth}`,
  });
}

class FakeLibrary implements PhotoLibrary {
  thumbnails: string[] = [];
  async albums(): Promise<PhotoAlbum[]> {
    return [];
  }
  async albumPhotos(albumId: string) {
    const asset = (id: string) => ({ id, fileName: `${id}.jpg`, takenAt: '2026-05-01T10:00', lat: null, lng: null });
    const albums: Record<string, string[]> = { [ALBUM]: [ASSET, ASSET_2], [OTHER_ALBUM]: [ASSET], [THIRD_ALBUM]: [ASSET_2] };
    return albums[albumId]?.map(asset) ?? null;
  }
  async thumbnail(id: string) {
    this.thumbnails.push(id);
    return { data: Buffer.from(`preview of ${id}`), contentType: 'image/jpeg' };
  }
}

const IMMICH_ENV = {
  IMMICH_URL: 'https://immich.example.net',
  IMMICH_API_KEY: 'k',
  ALLOW_REGISTRATION: 'true',
  MAX_UPLOAD_MB: '1',
};

describe('trip cover', () => {
  let t: TestApp;
  let library: FakeLibrary;
  let owner: Client;
  let trip: TripDetail;
  let tower: string;

  const uploads = () => fs.readdirSync(path.join(t.dataDir, 'uploads'));
  const upload = (content: Buffer, type = 'image/jpeg', client = owner) =>
    client.request({
      method: 'POST',
      url: `/api/trips/${trip.id}/cover/upload`,
      ...multipart('file', 'titel.jpg', type, content),
    });
  const cover = async (response: { statusCode: number; json: () => unknown; body: string }) => {
    expect(response.statusCode, response.body).toBe(200);
    return (response.json() as TripMutationResult).trip.cover;
  };
  const share = async () => {
    const result = (await owner.post(`/api/trips/${trip.id}/share`)).json() as ShareLinkResult;
    return result.path.replace('/share/', '');
  };

  beforeEach(async () => {
    down.clear();
    library = new FakeLibrary();
    t = await createTestApp(IMMICH_ENV, photoProvider(), library);
    owner = await new Client(t.app).register();
    trip = await owner.createTrip();
    const list = trip.sections.find((s) => s.type === 'list')!;
    tower = (
      (
        await owner.post(`/api/trips/${trip.id}/sections/${list.id}/items`, { type: 'place', placeId: 'mock_belem_tower' })
      ).json() as TripMutationResult
    ).id!;
  });
  afterEach(() => t.close());

  it("starts with the destination's Google photo", () => {
    expect(trip.cover).toEqual({
      kind: 'google',
      photoName: 'places/mock_lisbon_city/photos/first',
      credit: [{ name: 'Autor first', uri: null }],
      position: 50,
    });
  });

  it("takes a Google photo of the trip's places, but no other", async () => {
    const chosen = await cover(
      await owner.put(`/api/trips/${trip.id}/cover`, {
        kind: 'google',
        photoName: 'places/mock_belem_tower/photos/p2',
        position: 30,
      }),
    );
    expect(chosen).toEqual({
      kind: 'google',
      photoName: 'places/mock_belem_tower/photos/p2',
      credit: [{ name: 'Autor p2', uri: null }],
      position: 30,
    });
    for (const photoName of [
      'places/mock_porto_city/photos/first', // not a place of the trip
      'places/mock_belem_tower/photos/made-up', // a place of the trip, but a name the server never handed out
    ]) {
      const response = await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'google', photoName });
      expect(response.statusCode).toBe(400);
    }
    expect((await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'google', photoName: '../etc' })).statusCode).toBe(400);
  });

  it('accepts JPEG, PNG and WebP by their signature and serves them to the owner', async () => {
    for (const [content, type] of [
      [JPEG, 'image/jpeg'],
      [PNG, 'image/png'],
      [WEBP, 'image/webp'],
    ] as const) {
      // The browser's type is ignored: the bytes decide.
      const chosen = await cover(await upload(content, 'application/octet-stream'));
      expect(chosen).toMatchObject({ kind: 'upload', position: 50 });
      if (chosen?.kind !== 'upload') throw new Error('no upload');
      const served = await owner.get(`/api/trips/${trip.id}/cover?v=${chosen.version}`);
      expect(served.statusCode).toBe(200);
      expect(served.headers['content-type']).toBe(type);
      expect(served.headers['cache-control']).toBe('private, max-age=604800, immutable');
      expect(served.rawPayload.equals(content)).toBe(true);
      // An old address does not get the new picture.
      expect((await owner.get(`/api/trips/${trip.id}/cover?v=0000`)).statusCode).toBe(404);
    }
    // Each upload replaced the one before, file included.
    expect(uploads()).toHaveLength(1);
  });

  it('refuses other files and files above the size limit, leaving nothing behind', async () => {
    const html = await upload(Buffer.from('<svg onload="alert(1)"></svg>'), 'image/jpeg');
    expect(html.statusCode).toBe(415);
    expect(html.json()).toMatchObject({ error: 'unsupported_type' });
    expect((await upload(Buffer.from([0xff, 0xd8]))).statusCode).toBe(415);
    const big = await upload(Buffer.concat([JPEG, Buffer.alloc(1024 * 1024)]));
    expect(big.statusCode).toBe(413);
    expect(uploads()).toHaveLength(0);
    const unchanged = (await owner.get(`/api/trips/${trip.id}`)).json() as TripDetail;
    expect(unchanged.cover).toEqual(trip.cover);
    expect((await owner.post(`/api/trips/${trip.id}/cover/upload`, { file: 'x' })).statusCode).toBe(400);
  });

  it('removes the uploaded file when another cover replaces it, and resets to the destination', async () => {
    await upload(JPEG);
    expect(uploads()).toHaveLength(1);
    await cover(
      await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'google', photoName: 'places/mock_belem_tower/photos/p1' }),
    );
    expect(uploads()).toHaveLength(0);
    await upload(PNG);
    expect(await cover(await owner.delete(`/api/trips/${trip.id}/cover`))).toEqual(trip.cover);
    expect(uploads()).toHaveLength(0);
    expect((await owner.get(`/api/trips/${trip.id}/cover`)).statusCode).toBe(404);
  });

  it('keeps the uploaded file through the start-up sweep of orphaned files', async () => {
    await upload(JPEG);
    expect(new TripExtrasStore(t.db).storageKeys()).toEqual(new Set(uploads()));
  });

  it('moves the crop of the current cover', async () => {
    expect(await cover(await owner.patch(`/api/trips/${trip.id}/cover`, { position: 20 }))).toMatchObject({ position: 20 });
    expect((await owner.patch(`/api/trips/${trip.id}/cover`, { position: 101 })).statusCode).toBe(400);
    // A new picture starts in the middle again.
    expect(await cover(await upload(WEBP))).toMatchObject({ position: 50 });
  });

  it("takes a photo of the trip's own album only", async () => {
    const pick = (assetId: string) => owner.put(`/api/trips/${trip.id}/cover`, { kind: 'immich', assetId });
    expect((await pick(ASSET)).json()).toMatchObject({ message: 'Die Reise ist mit keinem Album verknüpft' });
    await owner.put(`/api/trips/${trip.id}/photos`, { albumId: ALBUM, assignments: [{ assetId: ASSET, itemId: tower }] });
    const refused = await pick(NOT_IN_ALBUM);
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ message: 'Das Foto gehört nicht zum Album der Reise' });
    const chosen = await cover(await pick(ASSET));
    expect(chosen).toMatchObject({ kind: 'immich', assetId: ASSET, position: 50 });
    if (chosen?.kind !== 'immich') throw new Error('no immich cover');
    const served = await owner.get(`/api/trips/${trip.id}/cover?v=${chosen.version}`);
    expect(served.statusCode).toBe(200);
    expect(served.body).toBe(`preview of ${ASSET}`);
    expect(library.thumbnails).toEqual([ASSET]);
  });

  it("belongs to the trip's owner", async () => {
    await upload(JPEG);
    const stranger = await new Client(t.app).register('fremd@example.com');
    expect((await stranger.get(`/api/trips/${trip.id}/cover`)).statusCode).toBe(404);
    expect((await upload(PNG, 'image/png', stranger)).statusCode).toBe(404);
    expect((await stranger.delete(`/api/trips/${trip.id}/cover`)).statusCode).toBe(404);
    expect((await stranger.patch(`/api/trips/${trip.id}/cover`, { position: 0 })).statusCode).toBe(404);
    const put = await stranger.put(`/api/trips/${trip.id}/cover`, {
      kind: 'google',
      photoName: 'places/mock_lisbon_city/photos/p1',
    });
    expect(put.statusCode).toBe(404);
    expect(uploads()).toHaveLength(1);
    expect((await new Client(t.app).get(`/api/trips/${trip.id}/cover`)).statusCode).toBe(401);
  });

  it('cannot be changed or read with an access token', async () => {
    const { token } = (await owner.post('/api/tokens', { name: 'Claude' })).json() as { token: string };
    const bearer = (method: 'GET' | 'PUT' | 'PATCH' | 'DELETE' | 'POST', url: string, payload?: object, headers = {}) =>
      t.app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}`, ...headers } });
    const base = `/api/trips/${trip.id}/cover`;
    const photoName = 'places/mock_belem_tower/photos/p1';
    const jpeg = multipart('file', 'titel.jpg', 'image/jpeg', JPEG);
    for (const response of [
      await bearer('PUT', base, { kind: 'google', photoName }),
      await bearer('POST', `${base}/upload`, jpeg.payload as unknown as object, jpeg.headers),
      await bearer('PATCH', base, { position: 10 }),
      await bearer('DELETE', base),
      await bearer('GET', base),
    ]) {
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ error: 'session_required' });
    }
    // Editing the trip is open to tokens, but its cover is not part of that.
    const patched = await bearer('PATCH', `/api/trips/${trip.id}`, { title: 'Neu', coverPhotoName: photoName });
    expect(patched.statusCode).toBe(200);
    expect((patched.json() as TripMutationResult).trip.cover).toEqual(trip.cover);
    expect(uploads()).toHaveLength(0);
  });

  it('is removed with the trip', async () => {
    await upload(JPEG);
    const attachment = multipart('file', 'ticket.pdf', 'application/pdf', '%PDF-1.4 test');
    await owner.request({ method: 'POST', url: `/api/trips/${trip.id}/attachments`, ...attachment });
    expect(uploads()).toHaveLength(2);
    expect((await owner.delete(`/api/trips/${trip.id}`)).statusCode).toBe(204);
    expect(uploads()).toHaveLength(0);
  });

  it('is part of the JSON export', async () => {
    await owner.put(`/api/trips/${trip.id}/photos`, { albumId: ALBUM, assignments: [] });
    await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'immich', assetId: ASSET });
    await owner.patch(`/api/trips/${trip.id}/cover`, { position: 70 });
    const exported = (await owner.get(`/api/trips/${trip.id}/export/json`)).json() as { trip: TripDetail };
    expect(exported.trip.cover).toMatchObject({ kind: 'immich', assetId: ASSET, position: 70 });
  });

  it('serves without a version only with no-cache, and never sniffed', async () => {
    const chosen = await cover(await upload(JPEG));
    if (chosen?.kind !== 'upload') throw new Error('no upload');
    const plain = await owner.get(`/api/trips/${trip.id}/cover`);
    expect(plain.statusCode).toBe(200);
    expect(plain.headers['cache-control']).toBe('private, no-cache');
    expect(plain.headers['x-content-type-options']).toBe('nosniff');
    const token = await share();
    const shared = await t.app.inject({ url: `/api/public/${token}/cover` });
    expect(shared.headers['cache-control']).toBe('private, no-cache');
    expect(shared.headers['x-content-type-options']).toBe('nosniff');
  });

  it('keeps exactly one file when uploads race', async () => {
    const results = await Promise.all([upload(JPEG), upload(PNG, 'image/png'), upload(WEBP, 'image/webp')]);
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect(uploads()).toHaveLength(1);
    const current = ((await owner.get(`/api/trips/${trip.id}`)).json() as TripDetail).cover;
    if (current?.kind !== 'upload') throw new Error('no upload');
    expect((await owner.get(`/api/trips/${trip.id}/cover?v=${current.version}`)).statusCode).toBe(200);
  });

  it('leaves no file behind when the trip is deleted during the upload', async () => {
    const { payload, headers } = multipart('file', 'titel.jpg', 'image/jpeg', JPEG);
    let deleted = false;
    // The trip disappears while the body streams in (another tab deleted it).
    const body = new Readable({
      read() {
        if (!deleted) {
          deleted = true;
          t.db.prepare('DELETE FROM trips WHERE id = ?').run(trip.id);
        }
        this.push(payload);
        this.push(null);
      },
    });
    const response = await owner.request({ method: 'POST', url: `/api/trips/${trip.id}/cover/upload`, payload: body, headers });
    expect(response.statusCode).toBe(404);
    expect(uploads()).toHaveLength(0);
  });

  describe('from the album', () => {
    const pick = async (assetId: string) => cover(await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'immich', assetId }));
    const link = (albumId: string | null, assignments: object[] = []) =>
      owner.put(`/api/trips/${trip.id}/photos`, { albumId, assignments });
    const destination = {
      kind: 'google',
      photoName: 'places/mock_lisbon_city/photos/first',
      credit: [{ name: 'Autor first', uri: null }],
      position: 50,
    };

    beforeEach(async () => {
      await link(ALBUM);
      // A Google cover of a place first: the album's cover replaces it, unlinking goes to the destination.
      await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'google', photoName: 'places/mock_belem_tower/photos/p1' });
      await pick(ASSET);
    });

    it("goes back to the destination's photo when the album is unlinked", async () => {
      const token = await share();
      expect(((await link(null)).json() as TripMutationResult).trip.cover).toEqual(destination);
      expect((await t.app.inject({ url: `/api/public/${token}/cover` })).statusCode).toBe(404);
      expect((await owner.get(`/api/trips/${trip.id}/cover`)).statusCode).toBe(404);
    });

    it('stays when another album holds the photo too, and goes when it does not', async () => {
      expect(((await link(OTHER_ALBUM)).json() as TripMutationResult).trip.cover).toMatchObject({
        kind: 'immich',
        assetId: ASSET,
      });
      expect(((await link(THIRD_ALBUM)).json() as TripMutationResult).trip.cover).toEqual(destination);
    });

    it('keeps the stored Google photo when Google cannot be asked', async () => {
      // A destination whose lookup fails (Google down): the Google photo the trip had stays.
      t.db.prepare("UPDATE trips SET destination_place_id = 'mock_down_place' WHERE id = ?").run(trip.id);
      expect(((await link(null)).json() as TripMutationResult).trip.cover).toMatchObject({
        kind: 'google',
        photoName: 'places/mock_belem_tower/photos/p1',
      });
    });

    it('is left out of the link while its photo is hidden', async () => {
      await link(ALBUM, [{ assetId: ASSET, itemId: tower }]);
      const token = await share();
      const photoId = ((await owner.get(`/api/trips/${trip.id}`)).json() as TripDetail).photos[0]!.id;
      const publicCover = async () => ((await t.app.inject({ url: `/api/public/${token}` })).json() as PublicTrip).cover;
      expect(await publicCover()).toMatchObject({ kind: 'immich', assetId: '' });

      await owner.patch(`/api/trips/${trip.id}/photos`, { photoIds: [photoId], hidden: true });
      expect(await publicCover()).toBeNull();
      expect((await t.app.inject({ url: `/api/public/${token}/cover` })).statusCode).toBe(404);
      // The owner still has it.
      expect((await owner.get(`/api/trips/${trip.id}/cover`)).statusCode).toBe(200);

      await owner.patch(`/api/trips/${trip.id}/photos`, { photoIds: [photoId], hidden: false });
      expect(await publicCover()).toMatchObject({ kind: 'immich' });
    });
  });

  it("looks a place up once for its photo's authors when its details are no longer cached", async () => {
    const photoName = 'places/mock_belem_tower/photos/first'; // the place's own photo, stored with it
    t.db.prepare('DELETE FROM api_cache').run();
    const chosen = await cover(await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'google', photoName }));
    expect(chosen).toMatchObject({ photoName, credit: [{ name: 'Autor first', uri: null }] });
  });

  it('names no author when Google cannot tell', async () => {
    const photoName = 'places/mock_belem_tower/photos/first';
    t.db.prepare('DELETE FROM api_cache').run();
    down.add('mock_belem_tower');
    const chosen = await cover(await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'google', photoName }));
    expect(chosen).toMatchObject({ photoName, credit: [] });
  });

  it('leaves a cover chosen meanwhile alone when the album change resets the old one', async () => {
    await owner.put(`/api/trips/${trip.id}/photos`, { albumId: ALBUM, assignments: [] });
    await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'immich', assetId: ASSET });
    // The album handler saw ASSET as the cover; meanwhile an upload replaced it.
    const uploaded = await cover(await upload(JPEG));
    const places = new PlacesService(t.db, photoProvider(), 'de', t.app.log);
    expect(await new TripCovers(t.db).resetToDestination(trip.id, places, ASSET)).toBeNull();
    expect(((await owner.get(`/api/trips/${trip.id}`)).json() as TripDetail).cover).toEqual(uploaded);
    expect(uploads()).toHaveLength(1);
  });

  it('starts in the middle again, with the new author, when an expired Google name is replaced', async () => {
    const old = 'places/mock_belem_tower/photos/p2';
    await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'google', photoName: old, position: 15 });
    const fresh = 'places/mock_belem_tower/photos/new';
    const provider = {
      name: 'google',
      details: async () =>
        ({ photoName: fresh, photos: [{ name: fresh, attributions: [{ name: 'Neu', uri: null }] }] }) as unknown as PlaceDetails,
      photoUrl: async (name: string) => (name === fresh ? 'https://lh3.googleusercontent.com/new' : null),
    } as unknown as PlacesProvider;
    // A details cache without the old name, as after its expiry.
    t.db.prepare('DELETE FROM api_cache').run();
    await new PlacesService(t.db, provider, 'de', t.app.log).photoUrl(old, 400);
    const updated = ((await owner.get(`/api/trips/${trip.id}`)).json() as TripDetail).cover;
    expect(updated).toEqual({ kind: 'google', photoName: fresh, credit: [{ name: 'Neu', uri: null }], position: 50 });
  });

  describe('behind the public link', () => {
    it('serves the uploaded cover and nothing else', async () => {
      const chosen = await cover(await upload(PNG, 'image/png'));
      const token = await share();
      const shown = (await t.app.inject({ url: `/api/public/${token}` })).json() as PublicTrip;
      expect(shown.cover).toEqual(chosen);
      if (chosen?.kind !== 'upload') throw new Error('no upload');
      const served = await t.app.inject({ url: `/api/public/${token}/cover?v=${chosen.version}` });
      expect(served.statusCode).toBe(200);
      expect(served.headers['content-type']).toBe('image/png');
      expect(served.headers['cache-control']).toBe('private, max-age=3600');
      expect(served.headers['x-robots-tag']).toBe('noindex, nofollow');
      expect(served.rawPayload.equals(PNG)).toBe(true);
      expect((await t.app.inject({ url: `/api/public/${'x'.repeat(43)}/cover` })).statusCode).toBe(404);
      // A token header changes nothing on a public route.
      const withToken = await t.app.inject({ url: `/api/public/${token}/cover`, headers: { authorization: 'Bearer nope' } });
      expect(withToken.statusCode).toBe(200);
    });

    it('serves the chosen Immich photo without naming it, and only that one', async () => {
      await owner.put(`/api/trips/${trip.id}/photos`, { albumId: ALBUM, assignments: [{ assetId: ASSET, itemId: tower }] });
      await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'immich', assetId: ASSET });
      const token = await share();
      const response = await t.app.inject({ url: `/api/public/${token}` });
      expect(response.body).not.toContain(ASSET);
      expect((response.json() as PublicTrip).cover).toMatchObject({ kind: 'immich', assetId: '' });
      const served = await t.app.inject({ url: `/api/public/${token}/cover`, query: { assetId: NOT_IN_ALBUM } });
      expect(served.body).toBe(`preview of ${ASSET}`);
      expect(library.thumbnails).toEqual([ASSET]);
    });

    it("leaves the Immich cover out while the owner may not use the library (the link's photos)", async () => {
      // An Immich cover chosen while the library was this account's, then IMMICH_USERS names someone else.
      const other = await createTestApp({ ...IMMICH_ENV, IMMICH_USERS: 'jemand@example.com' }, photoProvider(), library);
      try {
        const someone = await new Client(other.app).register();
        const otherTrip = await someone.createTrip();
        other.db
          .prepare(`UPDATE trips SET cover_kind = 'immich', cover_ref = ?, photo_album_id = ? WHERE id = ?`)
          .run(ASSET, ALBUM, otherTrip.id);
        const result = (await someone.post(`/api/trips/${otherTrip.id}/share`)).json() as ShareLinkResult;
        const otherToken = result.path.replace('/share/', '');
        expect(((await other.app.inject({ url: `/api/public/${otherToken}` })).json() as PublicTrip).cover).toBeNull();
        expect((await other.app.inject({ url: `/api/public/${otherToken}/cover` })).statusCode).toBe(404);
        // Nor does the owner see it in the planner without the library.
        expect((await someone.get(`/api/trips/${otherTrip.id}/cover`)).statusCode).toBe(404);
      } finally {
        await other.close();
      }
    });

    it('has no file for a Google cover, which goes through the place-photo proxy even for a list place', async () => {
      // The tower is in a list without photos, so the link leaves it out; its photo as the cover still shows.
      await owner.put(`/api/trips/${trip.id}/cover`, { kind: 'google', photoName: 'places/mock_belem_tower/photos/p3' });
      const token = await share();
      const shown = (await t.app.inject({ url: `/api/public/${token}` })).json() as PublicTrip;
      expect(shown.sections.flatMap((s) => s.items)).toHaveLength(0);
      expect((await t.app.inject({ url: `/api/public/${token}/cover` })).statusCode).toBe(404);
      const photo = await t.app.inject({
        url: `/api/public/${token}/place-photo`,
        query: { name: 'places/mock_belem_tower/photos/p3', w: '1200' },
      });
      expect(photo.statusCode).toBe(302);
      const other = await t.app.inject({
        url: `/api/public/${token}/place-photo`,
        query: { name: 'places/mock_belem_tower/photos/p1', w: '1200' },
      });
      expect(other.statusCode).toBe(404);
    });
  });
});

describe('cover image types', () => {
  it('knows JPEG, PNG and WebP by their first bytes', () => {
    expect(imageType(JPEG)).toBe('image/jpeg');
    expect(imageType(PNG)).toBe('image/png');
    expect(imageType(WEBP)).toBe('image/webp');
    expect(imageType(Buffer.from('GIF89a........'))).toBeNull();
    expect(imageType(Buffer.from('RIFF....WAVE'))).toBeNull();
    expect(imageType(Buffer.alloc(0))).toBeNull();
  });
});

describe('migration 13 (chosen covers)', () => {
  it("keeps existing covers as the destination's Google photo", () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      migrations.filter((m) => m.id < 13),
    );
    db.exec(`
      INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now');
      INSERT INTO trips (id, owner_id, title, destination_name, destination_lat, destination_lng, start_date, end_date,
          cover_photo_name, created_at, updated_at)
        VALUES ('t', 'u', 'T', 'L', 0, 0, '2026-05-01', '2026-05-01', 'places/x/photos/y', 'now', 'now');
    `);
    expect(migrate(db)).toContain(13);
    expect(db.prepare('SELECT cover_kind, cover_photo_name, cover_ref, cover_type, cover_position FROM trips').get()).toEqual({
      cover_kind: 'google',
      cover_photo_name: 'places/x/photos/y',
      cover_ref: null,
      cover_type: null,
      cover_position: 50,
    });
    expect(() => db.prepare(`UPDATE trips SET cover_kind = 'gif'`).run()).toThrow(/CHECK/);
    db.close();
  });
});
