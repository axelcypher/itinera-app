import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreatedApiToken, TripDetail, TripMutationResult, VisitedPlaces } from '@itinera/shared';
import { Client, createTestApp, type TestApp } from './helpers';

describe('GET /api/visited-places', () => {
  let t: TestApp;
  let client: Client;
  let trip: TripDetail;

  beforeEach(async () => {
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' });
    client = await new Client(t.app).register();
    // Lisbon, 2026-05-01 to 2026-05-03.
    trip = await client.createTrip();
  });
  afterEach(() => {
    vi.useRealTimers();
    return t.close();
  });

  const day = (date: string, from: TripDetail = trip) => from.sections.find((s) => s.date === date)!;
  const addPlace = async (sectionId: string, placeId: string, owner = client, tripId = trip.id) =>
    (
      (
        await owner.post(`/api/trips/${tripId}/sections/${sectionId}/items`, { type: 'place', placeId })
      ).json() as TripMutationResult
    ).id!;
  const addVisit = (date: string, lat: number, lng: number, tripId = trip.id) =>
    t.db
      .prepare(
        `INSERT INTO visits (id, trip_id, date, name, lat, lng, at_lodging, start_at, end_at, created_at)
         VALUES (lower(hex(randomblob(16))), ?, ?, 'Café', ?, ?, 0, ?, ?, 'now')`,
      )
      .run(tripId, date, lat, lng, `${date}T10:00`, `${date}T11:00`);
  const at = (iso: string) => vi.useFakeTimers({ now: new Date(iso), toFake: ['Date'] });
  const visited = (query: string, headers: Record<string, string> = {}) =>
    t.app.inject({ method: 'GET', url: `/api/visited-places${query}`, headers });

  it('lists the planned places of past days, the lodgings and the recorded stays of the own trips', async () => {
    await addPlace(day('2026-05-01').id, 'mock_belem_tower');
    const gone = await addPlace(day('2026-05-01').id, 'mock_alfama');
    expect((await client.delete(`/api/trips/${trip.id}/items/${gone}`)).statusCode).toBe(200);
    await client.post(`/api/trips/${trip.id}/sections/${day('2026-05-01').id}/items`, { type: 'note', text: 'Nur eine Notiz' });
    await addPlace(day('2026-05-02').id, 'mock_castelo');
    // Today: only planned, not yet over.
    await addPlace(day('2026-05-03').id, 'mock_jeronimos');
    // A list is no day.
    await addPlace(trip.sections.find((s) => s.type === 'list')!.id, 'mock_lx_factory');
    for (const placeId of ['mock_time_out_market', null]) {
      await client.post(`/api/trips/${trip.id}/reservations`, {
        type: 'lodging',
        ...(placeId ? { placeId } : {}),
        startAt: '2026-05-01T15:00',
        endAt: '2026-05-03T11:00',
      });
    }
    await client.post(`/api/trips/${trip.id}/reservations`, {
      type: 'restaurant',
      placeId: 'mock_pasteis_belem',
      startAt: '2026-05-01T20:00',
    });
    // Recorded: counts on the day itself.
    addVisit('2026-05-03', 38.70123, -9.14567);
    // Another user's trip in the same days.
    const other = await new Client(t.app).register('gast@example.com');
    const theirs = await other.createTrip();
    await addPlace(day('2026-05-01', theirs).id, 'mock_castelo', other, theirs.id);
    addVisit('2026-05-01', 41.9, 12.5, theirs.id);
    await other.post(`/api/trips/${theirs.id}/reservations`, {
      type: 'lodging',
      placeId: 'mock_rome_city',
      startAt: '2026-05-01T15:00',
    });
    // A lodging without a check-in has no date.
    await client.post(`/api/trips/${trip.id}/reservations`, { type: 'lodging', placeId: 'mock_porto_city' });

    at('2026-05-03T12:00:00Z');
    const response = await client.get('/api/visited-places?since=2026-04-01&until=2026-05-31');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      since: '2026-04-01',
      until: '2026-05-31',
      places: [
        { date: '2026-05-01', lat: 38.6916, lng: -9.216, kind: 'place' },
        { date: '2026-05-01', lat: 38.7069, lng: -9.1459, kind: 'lodging' },
        { date: '2026-05-02', lat: 38.7139, lng: -9.1335, kind: 'place' },
        { date: '2026-05-03', lat: 38.70123, lng: -9.14567, kind: 'visit' },
      ],
    } satisfies VisitedPlaces);
    // No names, no ids.
    expect(response.body).not.toMatch(/Bel[ée]m|Café|Castelo|mock_|[0-9a-f]{8}-[0-9a-f]{4}/i);
  });

  it('leaves out transit stations and marks highlights', async () => {
    const tower = await addPlace(day('2026-05-01').id, 'mock_belem_tower');
    const station = await addPlace(day('2026-05-01').id, 'mock_alfama');
    await addPlace(day('2026-05-02').id, 'mock_castelo');
    await client.patch(`/api/trips/${trip.id}/items/${tower}`, { placeKind: 'highlight' });
    await client.patch(`/api/trips/${trip.id}/items/${station}`, { placeKind: 'transit' });
    at('2026-06-01T12:00:00Z');
    const response = await client.get('/api/visited-places?since=2026-04-01&until=2026-05-31');
    expect((response.json() as VisitedPlaces).places).toEqual([
      { date: '2026-05-01', lat: 38.6916, lng: -9.216, kind: 'place', highlight: true },
      { date: '2026-05-02', lat: 38.7139, lng: -9.1335, kind: 'place' },
    ]);
  });

  it('takes since and until as inclusive bounds', async () => {
    await addPlace(day('2026-05-01').id, 'mock_belem_tower');
    await addPlace(day('2026-05-02').id, 'mock_castelo');
    addVisit('2026-05-03', 38.7, -9.14);
    at('2026-06-01T12:00:00Z');
    const dates = async (since: string, until: string) =>
      ((await client.get(`/api/visited-places?since=${since}&until=${until}`)).json() as VisitedPlaces).places.map((p) => p.date);
    expect(await dates('2026-05-02', '2026-05-02')).toEqual(['2026-05-02']);
    expect(await dates('2026-05-01', '2026-05-02')).toEqual(['2026-05-01', '2026-05-02']);
    expect(await dates('2026-05-03', '2026-05-03')).toEqual(['2026-05-03']);
    expect(await dates('2026-05-04', '2026-12-31')).toEqual([]);
    expect(await dates('2023-05-03', '2026-05-03')).toHaveLength(3);
  });

  it("counts a planned day once it is over in the trip's time zone", async () => {
    expect(trip.timeZone).toBe('Europe/Lisbon');
    await addPlace(day('2026-05-02').id, 'mock_castelo');
    const count = async () =>
      ((await client.get('/api/visited-places?since=2026-05-01&until=2026-05-03')).json() as VisitedPlaces).places.length;
    // 23:30 UTC is 00:30 the next day in Lisbon (UTC+1 in May): the 2nd is over there, not yet in UTC.
    at('2026-05-02T22:30:00Z');
    expect(await count()).toBe(0);
    at('2026-05-02T23:30:00Z');
    expect(await count()).toBe(1);
  });

  it('counts a lodging on its check-in day, also today, while a place planned today waits', async () => {
    await addPlace(day('2026-05-03').id, 'mock_jeronimos');
    await client.post(`/api/trips/${trip.id}/reservations`, {
      type: 'lodging',
      placeId: 'mock_time_out_market',
      startAt: '2026-05-03T15:00',
      endAt: '2026-05-04T11:00',
    });
    at('2026-05-03T12:00:00Z');
    const response = await client.get('/api/visited-places?since=2026-05-03&until=2026-05-03');
    expect((response.json() as VisitedPlaces).places).toEqual([
      { date: '2026-05-03', lat: 38.7069, lng: -9.1459, kind: 'lodging' },
    ]);
  });

  it('answers malformed or reversed dates with invalid_date', async () => {
    for (const query of [
      '',
      '?since=2026-05-01',
      '?until=2026-05-01',
      '?since=2026-13-01&until=2026-12-31',
      '?since=2026-02-30&until=2026-03-01',
      '?since=gestern&until=heute',
      '?since=2026-5-1&until=2026-05-31',
      '?since=2026-05-02&until=2026-05-01',
      '?since=2026-05-01&since=2026-05-02&until=2026-05-31',
    ]) {
      const response = await client.get(`/api/visited-places${query}`);
      expect(response.statusCode, query).toBe(400);
      expect(response.json(), query).toMatchObject({ error: 'invalid_date', detail: expect.any(String) });
    }
  });

  it('works with an access token, a read-only one too, and answers 401 without a valid one', async () => {
    await addPlace(day('2026-05-01').id, 'mock_belem_tower');
    at('2026-06-01T12:00:00Z');
    for (const readOnly of [false, true]) {
      const { token } = (await client.post('/api/tokens', { name: 'Website', readOnly })).json() as CreatedApiToken;
      const response = await visited('?since=2026-05-01&until=2026-05-31', { authorization: `Bearer ${token}` });
      expect(response.statusCode).toBe(200);
      expect((response.json() as VisitedPlaces).places).toHaveLength(1);
    }
    for (const headers of [{}, { authorization: 'Bearer itn_unbekannt' }, { authorization: 'Bearer' }] as Record<
      string,
      string
    >[]) {
      const response = await visited('?since=2026-05-01&until=2026-05-31', headers);
      expect(response.statusCode).toBe(401);
      expect(response.json()).toMatchObject({ error: expect.any(String), detail: expect.any(String) });
    }
  });
});
