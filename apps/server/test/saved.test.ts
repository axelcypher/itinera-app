import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_SAVED_PLACES, type SavedPlace } from '@itinera/shared';
import { MockPlacesProvider } from '../src/places/mock';
import { Client, createTestApp, type TestApp } from './helpers';

describe('saved places (Merkliste)', () => {
  let t: TestApp;
  let client: Client;

  beforeEach(async () => {
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' });
    client = await new Client(t.app).register();
  });
  afterEach(() => t.close());

  const save = (body: object) => client.post('/api/saved-places', body);

  it('saves places apart from any trip, newest first, each place once', async () => {
    const first = await save({ placeId: 'mock_belem_tower', notes: 'Bei Sonnenuntergang' });
    expect(first.statusCode).toBe(201);
    const tower = first.json() as SavedPlace;
    expect(tower).toMatchObject({ notes: 'Bei Sonnenuntergang', place: { placeId: 'mock_belem_tower', name: 'Torre de Belém' } });
    expect((await save({ placeId: 'mock_colosseum' })).statusCode).toBe(201);

    // Saving it again keeps the entry and its notes.
    const again = await save({ placeId: 'mock_belem_tower', notes: 'überschrieben?' });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ id: tower.id, notes: 'Bei Sonnenuntergang' });

    const list = (await client.get('/api/saved-places')).json() as SavedPlace[];
    expect(list.map((s) => s.place.name)).toEqual(['Kolosseum', 'Torre de Belém']);
    // No trip was touched.
    expect((await client.get('/api/trips')).json()).toEqual([]);
  });

  it('edits notes and removes entries', async () => {
    const saved = (await save({ placeId: 'mock_alfama' })).json() as SavedPlace;
    const patched = await client.patch(`/api/saved-places/${saved.id}`, { notes: 'Fado am Abend' });
    expect(patched.json()).toMatchObject({ notes: 'Fado am Abend' });
    expect((await client.delete(`/api/saved-places/${saved.id}`)).statusCode).toBe(204);
    expect((await client.delete(`/api/saved-places/${saved.id}`)).statusCode).toBe(404);
    expect((await client.patch(`/api/saved-places/${saved.id}`, { notes: 'x' })).statusCode).toBe(404);
    expect((await client.get('/api/saved-places')).json()).toEqual([]);
  });

  it('is private to its owner', async () => {
    const saved = (await save({ placeId: 'mock_alfama' })).json() as SavedPlace;
    const other = await new Client(t.app).register('gast@example.com');
    expect((await other.get('/api/saved-places')).json()).toEqual([]);
    expect((await other.patch(`/api/saved-places/${saved.id}`, { notes: 'meins' })).statusCode).toBe(404);
    expect((await other.delete(`/api/saved-places/${saved.id}`)).statusCode).toBe(404);
    // The same place on the other list is a separate entry.
    expect((await other.post('/api/saved-places', { placeId: 'mock_alfama' })).statusCode).toBe(201);
    expect((await new Client(t.app).get('/api/saved-places')).statusCode).toBe(401);
  });

  it('validates input and reports unknown places', async () => {
    expect((await save({ placeId: 'x' })).statusCode).toBe(400);
    expect((await save({ placeId: 'mock_alfama', notes: 'n'.repeat(10_001) })).statusCode).toBe(400);
    expect((await save({ placeId: 'mock_does_not_exist' })).statusCode).toBe(404);
    // Writes need the CSRF header like every other change.
    expect(
      (await client.request({ method: 'POST', url: '/api/saved-places', payload: { placeId: 'mock_alfama' }, csrf: false }))
        .statusCode,
    ).toBe(403);
  });

  it('answers a known place and a full list without a Google lookup', async () => {
    const provider = new MockPlacesProvider();
    let lookups = 0;
    const details = provider.details.bind(provider);
    provider.details = async (...args) => {
      lookups++;
      return details(...args);
    };
    const counted = await createTestApp({}, provider);
    try {
      const owner = await new Client(counted.app).register();
      const first = (await owner.post('/api/saved-places', { placeId: 'mock_alfama' })).json() as SavedPlace;
      expect(lookups).toBe(1);
      counted.db.prepare('DELETE FROM api_cache').run();
      // Already saved: the stored entry, no lookup (even with nothing cached).
      const again = await owner.post('/api/saved-places', { placeId: 'mock_alfama' });
      expect(again.statusCode).toBe(200);
      expect(again.json()).toMatchObject({ id: first.id });
      expect(lookups).toBe(1);

      // Full: 409, again before any lookup.
      const ownerId = (counted.db.prepare('SELECT owner_id FROM saved_places').get() as { owner_id: string }).owner_id;
      const insert = counted.db.prepare(
        "INSERT INTO saved_places (id, owner_id, place_id, place_json, notes, created_at) VALUES (?, ?, ?, '{}', '', '')",
      );
      for (let i = 1; i < MAX_SAVED_PLACES; i++) insert.run(`filler-${i}`, ownerId, `filler_place_${i}`);
      const full = await owner.post('/api/saved-places', { placeId: 'mock_colosseum' });
      expect(full.statusCode).toBe(409);
      expect(full.json().message).toContain('Merkliste ist voll');
      expect(lookups).toBe(1);
    } finally {
      await counted.close();
    }
  });

  it('goes with the account', async () => {
    await save({ placeId: 'mock_alfama' });
    t.db.prepare('DELETE FROM users').run();
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM saved_places').get()).toEqual({ n: 0 });
  });
});
