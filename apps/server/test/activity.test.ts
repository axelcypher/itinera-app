import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodePolyline, type SectionRoute, type TripActivity, type TripDetail } from '@itinera/shared';
import { migrate, openDatabase } from '../src/db/database';
import { migrations } from '../src/db/migrations';
import { TripStore } from '../src/trips/store';
import { Client, createTestApp, type TestApp } from './helpers';

const line = encodePolyline([
  { lat: 38.7139, lng: -9.1335 },
  { lat: 38.713, lng: -9.132 },
  { lat: 38.7118, lng: -9.1301 },
]);

describe('ratings, ways, day numbers and imports', () => {
  let t: TestApp;
  let client: Client;
  let trip: TripDetail;
  let castle: string;
  let alfama: string;
  const day = (date: string) => trip.sections.find((s) => s.date === date)!;

  beforeEach(async () => {
    t = await createTestApp();
    client = await new Client(t.app).register();
    trip = await client.createTrip();
    const url = `/api/trips/${trip.id}/sections/${day('2026-05-01').id}/items`;
    castle = (await client.post(url, { type: 'place', placeId: 'mock_castelo' })).json().id;
    const added = await client.post(url, { type: 'place', placeId: 'mock_alfama' });
    alfama = added.json().id;
    trip = added.json().trip;
  });
  afterEach(() => t.close());

  const activity = async () => (await client.get(`/api/trips/${trip.id}/activity`)).json() as TripActivity;
  const route = async () =>
    (await client.get(`/api/trips/${trip.id}/sections/${day('2026-05-01').id}/route`)).json() as SectionRoute;

  it('rates a place in whole stars and clears it again', async () => {
    const ratingOf = (detail: TripDetail) => detail.sections.flatMap((s) => s.items).find((i) => i.id === castle)!.rating;
    const rated = await client.patch(`/api/trips/${trip.id}/items/${castle}`, { rating: 4 });
    expect(ratingOf(rated.json().trip)).toBe(4);
    expect((await client.patch(`/api/trips/${trip.id}/items/${castle}`, { rating: 6 })).statusCode).toBe(400);
    expect((await client.patch(`/api/trips/${trip.id}/items/${castle}`, { rating: 2.5 })).statusCode).toBe(400);
    const cleared = await client.patch(`/api/trips/${trip.id}/items/${castle}`, { rating: null });
    expect(ratingOf(cleared.json().trip)).toBeNull();
    const note = await client.post(`/api/trips/${trip.id}/sections/${day('2026-05-01').id}/items`, {
      type: 'note',
      text: 'Pause',
    });
    expect((await client.patch(`/api/trips/${trip.id}/items/${note.json().id}`, { rating: 3 })).statusCode).toBe(400);
  });

  it("gives a leg its own way: the route then takes the way's length and line", async () => {
    const before = await route();
    expect(before.segments[0]).toMatchObject({ track: null });

    const typed = await client.post(`/api/trips/${trip.id}/tracks`, {
      fromId: castle,
      toId: alfama,
      kind: 'walk',
      source: 'manual',
      distanceMeters: 1234,
    });
    expect(typed.statusCode).toBe(201);
    const typedLeg = (await route()).segments[0]!;
    expect(typedLeg).toMatchObject({ distanceMeters: 1234, polyline: before.segments[0]!.polyline });
    expect(typedLeg.track).toEqual({ id: typed.json().id, source: 'manual' });

    // A drawn way replaces the typed length; without a length it is measured along the line.
    const drawn = await client.post(`/api/trips/${trip.id}/tracks`, {
      fromId: castle,
      toId: alfama,
      kind: 'walk',
      source: 'drawn',
      polyline: line,
    });
    const tracks = drawn.json().trip.tracks;
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({ source: 'drawn', polyline: line, date: null });
    const drawnLeg = (await route()).segments[0]!;
    expect(drawnLeg).toMatchObject({ polyline: line, estimated: false, track: { source: 'drawn' } });
    expect(drawnLeg.distanceMeters).toBeGreaterThan(300);
    expect(drawnLeg.distanceMeters).toBeLessThan(400);

    await client.delete(`/api/trips/${trip.id}/tracks/${drawn.json().id}`);
    expect((await route()).segments[0]!.track).toBeNull();
  });

  it('forgets the ways of legs whose lodging is deleted or whose place is purged', async () => {
    const hotel = (
      await client.post(`/api/trips/${trip.id}/reservations`, { type: 'lodging', placeId: 'mock_hotel_baixa' })
    ).json().id;
    const way = (fromId: string, toId: string) =>
      client.post(`/api/trips/${trip.id}/tracks`, { fromId, toId, kind: 'walk', source: 'manual', distanceMeters: 5 });
    await way(hotel, castle);
    await way(castle, alfama);
    const left = (await client.delete(`/api/trips/${trip.id}/reservations/${hotel}`)).json().trip as TripDetail;
    expect(left.tracks.map((tr) => [tr.fromId, tr.toId])).toEqual([[castle, alfama]]);
    await client.delete(`/api/trips/${trip.id}/items/${alfama}`);
    new TripStore(t.db).purgeDeletedItems(-1);
    expect(((await client.get(`/api/trips/${trip.id}`)).json() as TripDetail).tracks).toEqual([]);
  });

  it('refuses ways that do not fit', async () => {
    const url = `/api/trips/${trip.id}/tracks`;
    const other = await client.createTrip({ startDate: '2026-07-01', endDate: '2026-07-01' });
    const foreign = (
      await client.post(`/api/trips/${other.id}/sections/${other.sections.find((s) => s.type === 'day')!.id}/items`, {
        type: 'place',
        placeId: 'mock_castelo',
      })
    ).json().id;
    const cases = [
      { fromId: castle, toId: foreign, kind: 'walk', source: 'manual', distanceMeters: 5 },
      { fromId: castle, kind: 'walk', source: 'manual', distanceMeters: 5 },
      { fromId: castle, toId: alfama, date: '2026-05-01', kind: 'walk', source: 'manual', distanceMeters: 5 },
      { date: '2026-06-01', kind: 'walk', source: 'gpx', polyline: line },
      { date: '2026-05-01', kind: 'walk', source: 'gpx' },
      { date: '2026-05-01', kind: 'walk', source: 'manual', polyline: line },
      { date: '2026-05-01', kind: 'walk', source: 'gpx', polyline: '_p~iF' },
      { date: '2026-05-01', kind: 'hover', source: 'gpx', polyline: line },
    ];
    for (const body of cases) expect((await client.post(url, body)).statusCode, JSON.stringify(body)).toBe(400);
    const hike = await client.post(url, { date: '2026-05-02', kind: 'walk', source: 'gpx', name: 'Sintra', polyline: line });
    expect(hike.statusCode).toBe(201);
    // Ways of days come with the activity, not with every trip answer.
    expect(hike.json().trip.tracks).toEqual([]);
    expect((await activity()).tracks[0]).toMatchObject({ date: '2026-05-02', name: 'Sintra', fromId: null });
  });

  it('keeps numbers typed for a day and removes a day left empty', async () => {
    const url = `/api/trips/${trip.id}/days/2026-05-02/metrics`;
    const typed = await client.put(url, { steps: 18000, sleepStart: '2026-05-02T23:30', sleepEnd: '2026-05-03T07:15' });
    expect(typed.json().trip.dayMetrics).toEqual([
      {
        date: '2026-05-02',
        steps: 18000,
        distanceMeters: null,
        sleepStart: '2026-05-02T23:30',
        sleepEnd: '2026-05-03T07:15',
        sources: ['manual'],
        typed: { steps: 18000, distanceMeters: null, sleepStart: '2026-05-02T23:30', sleepEnd: '2026-05-03T07:15' },
      },
    ]);
    // Only one end changed: checked against the other end stored, and refused when out of order.
    expect((await client.put(url, { sleepStart: '2026-05-03T08:00' })).statusCode).toBe(400);
    expect((await client.put(url, { sleepEnd: null })).statusCode).toBe(400);
    expect((await client.put(url, { sleepStart: '2026-05-03T00:10' })).statusCode).toBe(200);
    expect((await client.put(url, { sleepStart: '2026-05-03T08:00', sleepEnd: '2026-05-03T07:00' })).statusCode).toBe(400);
    expect((await client.put(`/api/trips/${trip.id}/days/2026-05-09/metrics`, { steps: 1 })).statusCode).toBe(400);
    // The night before the first day counts too.
    expect((await client.put(`/api/trips/${trip.id}/days/2026-04-30/metrics`, { steps: 1 })).statusCode).toBe(200);
    const cleared = await client.put(url, { steps: null, sleepStart: null, sleepEnd: null });
    expect(cleared.json().trip.dayMetrics.map((d: { date: string }) => d.date)).toEqual(['2026-04-30']);
  });

  it('keeps each source apart: typed values win, then the newest import, and removing one keeps the others', async () => {
    const url = `/api/trips/${trip.id}/imports`;
    const day = (detail: TripDetail) => detail.dayMetrics.find((d) => d.date === '2026-05-01');
    const samsung = await client.post(url, {
      source: 'samsung',
      days: [
        { date: '2026-05-01', steps: 15000, distanceMeters: 11000, sleepStart: '2026-05-01T23:00', sleepEnd: '2026-05-02T07:00' },
        // Outside the trip: dropped.
        { date: '2026-05-20', steps: 1 },
      ],
      tracks: [],
      visits: [],
    });
    expect(samsung.statusCode).toBe(200);
    expect(samsung.json().trip.dayMetrics).toHaveLength(1);
    const fit = (
      await client.post(url, { source: 'fit', days: [{ date: '2026-05-01', steps: 14000 }], tracks: [], visits: [] })
    ).json().trip as TripDetail;
    // The newer import's steps, Samsung's distance and night.
    expect(day(fit)).toMatchObject({
      steps: 14000,
      distanceMeters: 11000,
      sleepStart: '2026-05-01T23:00',
      sources: ['fit', 'samsung'],
    });
    const typed = (await client.put(`/api/trips/${trip.id}/days/2026-05-01/metrics`, { steps: 16000 })).json().trip as TripDetail;
    expect(day(typed)).toMatchObject({ steps: 16000, distanceMeters: 11000, sources: ['manual', 'fit', 'samsung'] });

    // Removing Fit leaves Samsung and the typed steps; removing Samsung its night and distance.
    expect(day((await client.delete(`${url}/fit`)).json().trip)).toMatchObject({ steps: 16000, sleepStart: '2026-05-01T23:00' });
    const left = day((await client.delete(`${url}/samsung`)).json().trip);
    expect(left).toMatchObject({ steps: 16000, distanceMeters: null, sleepStart: null, sources: ['manual'] });
    expect((await client.delete(`${url}/strava`)).statusCode).toBe(400);
  });

  it('imports Timeline ways and stays, links stays to planned places and replaces them on a new import', async () => {
    const url = `/api/trips/${trip.id}/imports`;
    const body = {
      source: 'timeline',
      days: [],
      tracks: [
        {
          date: '2026-05-01',
          kind: 'walk',
          polyline: line,
          distanceMeters: 420,
          durationSeconds: 600,
          startAt: '2026-05-01T10:00',
          endAt: '2026-05-01T10:10',
        },
      ],
      visits: [
        // The castle by its Google id, Alfama by being close to it, a café by neither.
        {
          date: '2026-05-01',
          name: 'Burg',
          lat: 38.7,
          lng: -9.1,
          placeId: 'mock_castelo',
          startAt: '2026-05-01T08:00',
          endAt: '2026-05-01T09:30',
        },
        {
          date: '2026-05-01',
          name: 'Aufenthalt',
          lat: 38.7119,
          lng: -9.1302,
          placeId: null,
          startAt: '2026-05-01T10:15',
          endAt: '2026-05-01T12:00',
        },
        {
          date: '2026-05-01',
          name: 'Café',
          lat: 38.72,
          lng: -9.15,
          placeId: null,
          startAt: '2026-05-01T12:30',
          endAt: '2026-05-01T13:00',
        },
        // An evening back at the hotel: a stay at the lodging, not an activity.
        {
          date: '2026-05-01',
          name: 'Aufenthalt',
          lat: 38.7106,
          lng: -9.1377,
          placeId: null,
          startAt: '2026-05-01T19:00',
          endAt: '2026-05-01T20:30',
        },
        // The night at the hotel: a stay at one of the trip's lodgings.
        {
          date: '2026-05-01',
          name: 'Aufenthalt',
          lat: 38.7105,
          lng: -9.1376,
          placeId: null,
          startAt: '2026-05-01T21:00',
          endAt: '2026-05-02T08:30',
        },
      ],
    };
    // Booked for these nights: a stay there on a day it covers is a night at the lodging.
    await client.post(`/api/trips/${trip.id}/reservations`, {
      type: 'lodging',
      placeId: 'mock_hotel_baixa',
      startAt: '2026-05-01T15:00',
      endAt: '2026-05-03T11:00',
    });
    expect((await client.post(url, body)).statusCode).toBe(200);
    const first = await activity();
    expect(first.tracks).toEqual([
      expect.objectContaining({ source: 'timeline', kind: 'walk', date: '2026-05-01', distanceMeters: 420 }),
    ]);
    expect(first.visits.map((v) => [v.itemId, v.atLodging])).toEqual([
      [castle, false],
      [alfama, false],
      [null, false],
      [null, true],
      [null, true],
    ]);

    await client.post(url, body);
    const again = await activity();
    expect(again.tracks).toHaveLength(1);
    expect(again.visits).toHaveLength(5);

    // Ways of legs are not the import's to replace.
    await client.post(`/api/trips/${trip.id}/tracks`, {
      fromId: castle,
      toId: alfama,
      kind: 'walk',
      source: 'manual',
      distanceMeters: 5,
    });
    const cleared = (await client.delete(`${url}/timeline`)).json().trip as TripDetail;
    expect(cleared.tracks.map((tr) => tr.source)).toEqual(['manual']);
    expect(await activity()).toEqual({ tracks: [], visits: [] });
  });

  it('accepts a long Timeline import above the default body limit', async () => {
    const points = Array.from({ length: 400 }, (_, i) => ({ lat: 38.7 + i * 0.0001, lng: -9.1 - i * 0.0001 }));
    const track = {
      date: '2026-05-02',
      kind: 'walk',
      polyline: encodePolyline(points),
      distanceMeters: 5000,
      durationSeconds: 3600,
      startAt: null,
      endAt: null,
    };
    const response = await client.post(`/api/trips/${trip.id}/imports`, {
      source: 'timeline',
      days: [],
      tracks: Array.from({ length: 400 }, () => track),
      visits: [],
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().trip.tracks).toEqual([]);
    expect((await activity()).tracks).toHaveLength(400);
  });
});

describe('migration 18 (ratings, ways, day numbers, stays)', () => {
  it('adds the tables and keeps their rules', () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      migrations.filter((m) => m.id <= 17),
    );
    db.exec(`INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now')`);
    db.exec(`INSERT INTO trips (id, owner_id, title, destination_name, destination_lat, destination_lng, start_date, end_date, created_at, updated_at)
             VALUES ('t', 'u', 'T', 'X', 0, 0, '2026-01-01', '2026-01-01', 'now', 'now')`);
    expect(
      migrate(
        db,
        migrations.filter((m) => m.id <= 18),
      ),
    ).toEqual([18]);
    const insert = (values: string) =>
      db.exec(
        `INSERT INTO tracks (id, trip_id, date, from_id, to_id, kind, source, polyline, distance_meters, created_at) VALUES ${values}`,
      );
    insert(`('a', 't', '2026-01-01', NULL, NULL, 'walk', 'gpx', 'abc', 10, 'now')`);
    insert(`('b', 't', NULL, 'x', 'y', 'car', 'manual', NULL, 10, 'now')`);
    // A second way for the same leg, a leg with a day, a day way without a line, half a leg, an unknown kind.
    expect(() => insert(`('c', 't', NULL, 'x', 'y', 'car', 'manual', NULL, 10, 'now')`)).toThrow(/UNIQUE/);
    expect(() => insert(`('d', 't', '2026-01-01', 'x', 'z', 'car', 'manual', NULL, 10, 'now')`)).toThrow(/CHECK/);
    expect(() => insert(`('e', 't', '2026-01-01', NULL, NULL, 'walk', 'manual', NULL, 10, 'now')`)).not.toThrow();
    expect(() => insert(`('f', 't', '2026-01-01', NULL, NULL, 'walk', 'gpx', NULL, 10, 'now')`)).toThrow(/CHECK/);
    expect(() => insert(`('g', 't', NULL, 'x', NULL, 'car', 'manual', NULL, 10, 'now')`)).toThrow(/CHECK/);
    expect(() => insert(`('h', 't', '2026-01-01', NULL, NULL, 'hover', 'gpx', 'abc', 10, 'now')`)).toThrow(/CHECK/);
    db.close();
  });
});
