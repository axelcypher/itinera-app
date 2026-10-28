import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SectionRoute, TripDetail, TripMutationResult } from '@itinera/shared';
import { TripStore } from '../src/trips/store';
import { Client, createTestApp, multipart, type TestApp } from './helpers';

const days = (trip: TripDetail) => trip.sections.filter((s) => s.type === 'day');
const list = (trip: TripDetail) => trip.sections.find((s) => s.type === 'list')!;
const planByDate = (trip: TripDetail) =>
  Object.fromEntries(days(trip).map((d) => [d.date, d.items.map((i) => i.place?.name ?? i.text)]));

describe('plan integrity', () => {
  let t: TestApp;
  let client: Client;
  beforeEach(async () => {
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' });
    client = await new Client(t.app).register();
  });
  afterEach(() => t.close());

  const addPlace = async (tripId: string, sectionId: string, placeId: string) =>
    (
      await client.post(`/api/trips/${tripId}/sections/${sectionId}/items`, { type: 'place', placeId })
    ).json() as TripMutationResult;

  /** 1–3 May with one place per day. */
  const plannedTrip = async () => {
    const trip = await client.createTrip({ startDate: '2026-05-01', endDate: '2026-05-03' });
    const [d1, d2, d3] = days(trip);
    await addPlace(trip.id, d1!.id, 'mock_castelo');
    await addPlace(trip.id, d2!.id, 'mock_alfama');
    const { trip: full } = await addPlace(trip.id, d3!.id, 'mock_lx_factory');
    return full;
  };
  const changeDates = async (tripId: string, startDate: string, endDate: string) =>
    (await client.patch(`/api/trips/${tripId}`, { startDate, endDate })).json().trip as TripDetail;

  describe('date changes', () => {
    it('keeps plans on their dates when the end is trimmed', async () => {
      const trip = await plannedTrip();
      const after = await changeDates(trip.id, '2026-05-01', '2026-05-02');
      expect(planByDate(after)).toEqual({ '2026-05-01': ['Castelo de São Jorge'], '2026-05-02': ['Alfama'] });
      expect(list(after).items.map((i) => i.place!.name)).toEqual(['LX Factory']);
    });

    it('keeps plans on their dates when the start is trimmed', async () => {
      const trip = await plannedTrip();
      const after = await changeDates(trip.id, '2026-05-02', '2026-05-03');
      expect(planByDate(after)).toEqual({ '2026-05-02': ['Alfama'], '2026-05-03': ['LX Factory'] });
      expect(list(after).items.map((i) => i.place!.name)).toEqual(['Castelo de São Jorge']);
    });

    it('adds an empty day in front without moving the plan', async () => {
      const trip = await plannedTrip();
      const after = await changeDates(trip.id, '2026-04-30', '2026-05-03');
      expect(planByDate(after)).toEqual({
        '2026-04-30': [],
        '2026-05-01': ['Castelo de São Jorge'],
        '2026-05-02': ['Alfama'],
        '2026-05-03': ['LX Factory'],
      });
      expect(days(after).map((d) => d.position)).toEqual([0, 1, 2, 3]);
    });

    it('moves the whole plan along when the new range does not overlap', async () => {
      const trip = await plannedTrip();
      const after = await changeDates(trip.id, '2026-08-10', '2026-08-12');
      expect(planByDate(after)).toEqual({
        '2026-08-10': ['Castelo de São Jorge'],
        '2026-08-11': ['Alfama'],
        '2026-08-12': ['LX Factory'],
      });
    });
  });

  describe('undo for deleted items', () => {
    it('hides a deleted item and restores it at its old index', async () => {
      const trip = await client.createTrip();
      const day = days(trip)[0]!;
      await addPlace(trip.id, day.id, 'mock_castelo');
      const { id: middle } = await addPlace(trip.id, day.id, 'mock_alfama');
      await addPlace(trip.id, day.id, 'mock_lx_factory');

      const deleted = (await client.delete(`/api/trips/${trip.id}/items/${middle}`)).json().trip as TripDetail;
      expect(days(deleted)[0]!.items).toHaveLength(2);
      expect((await client.patch(`/api/trips/${trip.id}/items/${middle}`, { notes: 'x' })).statusCode).toBe(404);
      expect((await client.get('/api/trips')).json()[0].placeCount).toBe(2);

      const restored = (await client.post(`/api/trips/${trip.id}/items/${middle}/restore`)).json().trip as TripDetail;
      expect(days(restored)[0]!.items.map((i) => i.place!.name)).toEqual(['Castelo de São Jorge', 'Alfama', 'LX Factory']);
      expect(days(restored)[0]!.items.map((i) => i.position)).toEqual([0, 1, 2]);
      expect((await client.post(`/api/trips/${trip.id}/items/${middle}/restore`)).statusCode).toBe(404);
    });

    it('leaves deleted items out of reorder checks', async () => {
      const trip = await client.createTrip();
      const day = days(trip)[0]!;
      const { id: a } = await addPlace(trip.id, day.id, 'mock_castelo');
      const { id: b } = await addPlace(trip.id, day.id, 'mock_alfama');
      await client.delete(`/api/trips/${trip.id}/items/${a}`);
      const response = await client.put(`/api/trips/${trip.id}/items/order`, { sections: [{ sectionId: day.id, itemIds: [b] }] });
      expect(response.statusCode).toBe(200);
    });

    it('purges deleted items after the retention period', async () => {
      const trip = await client.createTrip();
      const { id } = await addPlace(trip.id, days(trip)[0]!.id, 'mock_castelo');
      await client.delete(`/api/trips/${trip.id}/items/${id}`);
      const store = new TripStore(t.db);
      expect(store.purgeDeletedItems()).toBe(0);
      t.db.prepare("UPDATE items SET deleted_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(id);
      expect(store.purgeDeletedItems()).toBe(1);
      expect((await client.post(`/api/trips/${trip.id}/items/${id}/restore`)).statusCode).toBe(404);
    });
  });

  describe('routes in the order the client shows', () => {
    it('routes the given order, not the stored one', async () => {
      const trip = await client.createTrip();
      const day = days(trip)[0]!;
      const { id: a } = await addPlace(trip.id, day.id, 'mock_castelo');
      const { id: b } = await addPlace(trip.id, day.id, 'mock_alfama');
      const { id: c } = await addPlace(trip.id, day.id, 'mock_belem_tower');
      const route = (
        await client.get(`/api/trips/${trip.id}/sections/${day.id}/route?items=${[c, a, b].join(',')}`)
      ).json() as SectionRoute;
      expect(route.segments.map((s) => [s.fromItemId, s.toItemId])).toEqual([
        [c, a],
        [a, b],
      ]);
    });

    it('rejects ids that are not places of this trip', async () => {
      const trip = await client.createTrip();
      const day = days(trip)[0]!;
      const { id: note } = (
        await client.post(`/api/trips/${trip.id}/sections/${day.id}/items`, { type: 'note', text: 'x' })
      ).json();
      expect((await client.get(`/api/trips/${trip.id}/sections/${day.id}/route?items=${note}`)).statusCode).toBe(404);
      expect((await client.get(`/api/trips/${trip.id}/sections/${day.id}/route?items=nope`)).statusCode).toBe(400);
    });
  });

  describe('nested ids of another user', () => {
    it('cannot reach sections, items, reservations or files of a foreign trip through an own trip', async () => {
      const foreignTrip = await client.createTrip();
      const foreignDay = days(foreignTrip)[0]!;
      const { id: foreignItem } = await addPlace(foreignTrip.id, foreignDay.id, 'mock_castelo');
      const { id: foreignReservation } = (
        await client.post(`/api/trips/${foreignTrip.id}/reservations`, { type: 'other', title: 'x' })
      ).json();
      const upload = multipart('file', 'a.pdf', 'application/pdf', '%PDF');
      const { id: foreignFile } = (
        await client.request({ method: 'POST', url: `/api/trips/${foreignTrip.id}/attachments`, ...upload })
      ).json();

      const intruder = await new Client(t.app).register('intruder@example.com');
      const own = await intruder.createTrip();
      const base = `/api/trips/${own.id}`;
      const statuses = await Promise.all([
        intruder.patch(`${base}/sections/${foreignDay.id}`, { subtitle: 'x' }),
        intruder.post(`${base}/sections/${foreignDay.id}/items`, { type: 'note', text: 'x' }),
        intruder.get(`${base}/sections/${foreignDay.id}/route`),
        intruder.get(`${base}/sections/${days(own)[0]!.id}/route?items=${foreignItem}`),
        intruder.patch(`${base}/items/${foreignItem}`, { notes: 'x' }),
        intruder.delete(`${base}/items/${foreignItem}`),
        intruder.patch(`${base}/reservations/${foreignReservation}`, { title: 'x' }),
        intruder.get(`${base}/attachments/${foreignFile}`),
        intruder.get(`/api/trips/${foreignTrip.id}/attachments/${foreignFile}`),
        intruder.post(`${base}/expenses`, { title: 'x', amount: 1, category: 'food', itemId: foreignItem }),
      ]).then((responses) => responses.map((r) => r.statusCode));
      expect(statuses).toEqual([404, 404, 404, 404, 404, 404, 404, 404, 404, 400]);

      const untouched = (await client.get(`/api/trips/${foreignTrip.id}`)).json() as TripDetail;
      expect(days(untouched)[0]!.items[0]!.notes).toBe('');
      expect(untouched.reservations[0]!.title).toBe('x');
    });
  });
});
