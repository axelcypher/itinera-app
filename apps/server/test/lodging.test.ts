import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  NO_LODGING_LEG_CHOICE,
  type LatLng,
  type Section,
  type SectionRoute,
  type TravelMode,
  type TripDetail,
  type TripMutationResult,
} from '@itinera/shared';
import { migrate, openDatabase } from '../src/db/database';
import { migrations } from '../src/db/migrations';
import { MockPlacesProvider } from '../src/places/mock';
import type { RouteResult } from '../src/places/provider';
import { Client, createTestApp, type TestApp } from './helpers';

/** Google without transit (Japan, say): only the car is routed. */
class NoTransitProvider extends MockPlacesProvider {
  override async route(_origin?: LatLng, _destination?: LatLng, mode?: TravelMode): Promise<RouteResult | null> {
    return mode === 'DRIVE' ? { durationSeconds: 900, distanceMeters: 5000, polyline: 'abc' } : null;
  }
}

describe('legs to and from the lodgings', () => {
  let t: TestApp;
  let client: Client;
  let trip: TripDetail;
  // The trip runs 1–3 May; the hotel is booked from the first evening to the last morning.
  let hotel: string;

  const setup = async (provider?: MockPlacesProvider) => {
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' }, provider);
    client = await new Client(t.app).register();
    trip = await client.createTrip();
    hotel = await addLodging('mock_hotel_baixa', '2026-05-01T15:00', '2026-05-03T11:00');
  };
  afterEach(() => t.close());

  const day = (date: string, from: TripDetail = trip) => from.sections.find((s) => s.date === date)!;
  const fetchTrip = async () => (await client.get(`/api/trips/${trip.id}`)).json() as TripDetail;
  const addLodging = async (placeId: string | null, startAt: string | null, endAt: string | null, title = '') =>
    (
      (
        await client.post(`/api/trips/${trip.id}/reservations`, {
          type: 'lodging',
          title,
          ...(placeId ? { placeId } : {}),
          startAt,
          endAt,
        })
      ).json() as TripMutationResult
    ).id!;
  const addPlace = async (date: string, placeId: string) =>
    (
      (
        await client.post(`/api/trips/${trip.id}/sections/${day(date).id}/items`, { type: 'place', placeId })
      ).json() as TripMutationResult
    ).id!;
  const route = async (date: string, query = '') => {
    const response = await client.get(`/api/trips/${trip.id}/sections/${day(date).id}/route${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json() as SectionRoute;
  };
  const ends = (leg: SectionRoute['start']) => leg && [`${leg.from.type}:${leg.from.id}`, `${leg.to.type}:${leg.to.id}`];
  const patchDay = (date: string, body: object) => client.patch(`/api/trips/${trip.id}/sections/${day(date).id}`, body);
  const order = (date: string, itemIds: string[]) =>
    client.put(`/api/trips/${trip.id}/items/order`, { sections: [{ sectionId: day(date).id, itemIds }] });

  describe('in the day route', () => {
    beforeEach(() => setup());

    it('start at the lodging of the night before and end at the one of the night after', async () => {
      const castle = await addPlace('2026-05-02', 'mock_castelo');
      const alfama = await addPlace('2026-05-02', 'mock_alfama');
      const middle = await route('2026-05-02');
      expect(ends(middle.start)).toEqual([`lodging:${hotel}`, `place:${castle}`]);
      expect(ends(middle.end)).toEqual([`place:${alfama}`, `lodging:${hotel}`]);
      expect(middle.segments.map((s) => [s.fromItemId, s.toItemId])).toEqual([[castle, alfama]]);
      // Offline there is no routing: a marked straight-line estimate, in the day's mode.
      expect(middle.start).toMatchObject({ mode: 'DRIVE', estimated: true, manual: false, polyline: null, fallbackMode: null });
      expect(middle.start!.distanceMeters).toBeGreaterThan(0);

      // Arrival: nowhere to start from. Leaving: nowhere to end at.
      const first = await addPlace('2026-05-01', 'mock_belem_tower');
      const last = await addPlace('2026-05-03', 'mock_jeronimos');
      expect(ends((await route('2026-05-01')).start)).toBeNull();
      expect(ends((await route('2026-05-01')).end)).toEqual([`place:${first}`, `lodging:${hotel}`]);
      expect(ends((await route('2026-05-03')).start)).toEqual([`lodging:${hotel}`, `place:${last}`]);
      expect((await route('2026-05-03')).end).toBeNull();
    });

    it('leave out a leg to a place that is the lodging itself, and lodgings without a place', async () => {
      const atHotel = await addPlace('2026-05-02', 'mock_hotel_baixa');
      const castle = await addPlace('2026-05-02', 'mock_castelo');
      const legs = await route('2026-05-02');
      expect(legs.start).toBeNull();
      expect(ends(legs.end)).toEqual([`place:${castle}`, `lodging:${hotel}`]);
      expect(legs.segments.map((s) => s.fromItemId)).toEqual([atHotel]);

      // A later booking without a place takes over the second night: no leg to it.
      await addLodging(null, '2026-05-02T18:00', '2026-05-03T11:00', 'Pension');
      expect((await route('2026-05-02')).end).toBeNull();
    });

    it('go from one lodging to the next on a day without places, and not back to the same one', async () => {
      expect(await route('2026-05-02')).toMatchObject({ segments: [], start: null, end: null });
      // Moving on to Rome on the second day: check-out in Lisbon, check-in in Rome.
      await client.patch(`/api/trips/${trip.id}/reservations/${hotel}`, { endAt: '2026-05-02T10:00' });
      const rome = await addLodging('mock_colosseum', '2026-05-02T16:00', '2026-05-04T10:00', 'Hotel Roma');
      const moving = await route('2026-05-02');
      expect(moving.start).toBeNull();
      expect(ends(moving.end)).toEqual([`lodging:${hotel}`, `lodging:${rome}`]);
      // Over 1000 km without a route: estimated as a flight, along the great circle.
      expect(moving.end).toMatchObject({ estimated: true });
      expect(moving.end!.distanceMeters).toBeGreaterThan(1_500_000);
      expect(moving.end!.durationSeconds).toBeLessThan(6 * 3600);

      // With a place, the day runs from the old lodging to it and from it to the new one.
      const castle = await addPlace('2026-05-02', 'mock_castelo');
      const planned = await route('2026-05-02');
      expect(ends(planned.start)).toEqual([`lodging:${hotel}`, `place:${castle}`]);
      expect(ends(planned.end)).toEqual([`place:${castle}`, `lodging:${rome}`]);
    });

    it('refuse another user’s lodging, in the route and in a leg’s choice', async () => {
      const castle = await addPlace('2026-05-02', 'mock_castelo');
      const other = await new Client(t.app).register('gast@example.com');
      const theirs = await other.createTrip();
      const foreign = (
        (
          await other.post(`/api/trips/${theirs.id}/reservations`, {
            type: 'lodging',
            placeId: 'mock_hotel_baixa',
            startAt: '2026-05-01T15:00',
            endAt: '2026-05-03T11:00',
          })
        ).json() as TripMutationResult
      ).id!;
      const url = `/api/trips/${trip.id}/sections/${day('2026-05-02').id}/route?items=${castle}&startLodging=${foreign}`;
      const response = await client.get(url);
      expect(response.statusCode).toBe(404);
      expect(response.json().message).toBe('Unterkunft nicht gefunden');
      expect((await patchDay('2026-05-02', { startLeg: { from: foreign, to: castle, legMode: 'WALK' } })).statusCode).toBe(400);
    });

    it('are left out for a trip without lodgings', async () => {
      await client.delete(`/api/trips/${trip.id}/reservations/${hotel}`);
      const a = await addPlace('2026-05-02', 'mock_castelo');
      const b = await addPlace('2026-05-02', 'mock_alfama');
      const legs = await route('2026-05-02');
      expect(legs).toMatchObject({ start: null, end: null });
      expect(legs.segments.map((s) => [s.fromItemId, s.toItemId])).toEqual([[a, b]]);
    });

    it('follow the lodgings, modes and times the client shows', async () => {
      const castle = await addPlace('2026-05-02', 'mock_castelo');
      const alfama = await addPlace('2026-05-02', 'mock_alfama');
      const shown = await route(
        '2026-05-02',
        `?items=${alfama},${castle}&startLodging=${hotel}&endLodging=&startMode=TRANSIT&startMinutes=40`,
      );
      expect(ends(shown.start)).toEqual([`lodging:${hotel}`, `place:${alfama}`]);
      expect(shown.start).toMatchObject({ mode: 'TRANSIT', manual: true, durationSeconds: 2400 });
      expect(shown.end).toBeNull();
      // '' is the day's mode and the route's time; left out, the stored ones.
      const plain = await route('2026-05-02', `?items=${castle}&startLodging=${hotel}&startMode=&startMinutes=`);
      expect(plain.start).toMatchObject({ mode: 'DRIVE', manual: false });
      expect(ends(plain.end)).toEqual([`place:${castle}`, `lodging:${hotel}`]);

      // A day without places, as the client shows it.
      const pension = await addLodging('mock_ribeira', '2026-05-02T15:00', '2026-05-03T10:00');
      const empty = await route('2026-05-02', `?items=&startLodging=${hotel}&endLodging=${pension}&endMode=WALK`);
      expect(empty).toMatchObject({ segments: [], start: null, end: { mode: 'WALK' } });
      expect(ends(empty.end)).toEqual([`lodging:${hotel}`, `lodging:${pension}`]);

      const flight = (
        (await client.post(`/api/trips/${trip.id}/reservations`, { type: 'flight', title: 'TAP' })).json() as TripMutationResult
      ).id!;
      // Lists start and end nowhere.
      const list = trip.sections.find((s) => s.type === 'list')!;
      const listRoute = await client.get(`/api/trips/${trip.id}/sections/${list.id}/route?items=${castle}&startLodging=${hotel}`);
      expect((listRoute.json() as SectionRoute).start).toBeNull();

      const base = `/api/trips/${trip.id}/sections/${day('2026-05-02').id}/route?items=${castle}`;
      expect((await client.get(`${base}&startLodging=${flight}`)).statusCode).toBe(404);
      expect((await client.get(`${base}&startLodging=hotel`)).statusCode).toBe(400);
      expect((await client.get(`${base}&startMode=FLY`)).statusCode).toBe(400);
      expect((await client.get(`${base}&endMinutes=0`)).statusCode).toBe(400);
    });
  });

  describe('mode and time by hand', () => {
    beforeEach(() => setup());

    it('apply only while the day keeps the leg: the same lodging, the same first place, the same mode', async () => {
      const castle = await addPlace('2026-05-02', 'mock_castelo');
      const alfama = await addPlace('2026-05-02', 'mock_alfama');
      const start = async () => (await route('2026-05-02')).start!;

      expect((await patchDay('2026-05-02', { startLeg: { from: hotel, to: castle, legMode: 'WALK' } })).statusCode).toBe(200);
      expect(await start()).toMatchObject({ mode: 'WALK', manual: false });
      const set = await patchDay('2026-05-02', { startLeg: { from: hotel, to: castle, legMinutes: 25, legMinutesMode: 'WALK' } });
      expect(set.statusCode).toBe(200);
      expect(day('2026-05-02', (set.json() as TripMutationResult).trip).startLeg).toEqual({
        legMode: 'WALK',
        legFrom: hotel,
        legTo: castle,
        legMinutes: 25,
        legMinutesFrom: hotel,
        legMinutesTo: castle,
        legMinutesMode: 'WALK',
      });
      expect(await start()).toMatchObject({ mode: 'WALK', manual: true, durationSeconds: 1500 });

      // Another first place: the day's mode and the route's time; back again, both return.
      await order('2026-05-02', [alfama, castle]);
      expect(await start()).toMatchObject({ to: { id: alfama }, mode: 'DRIVE', manual: false });
      await order('2026-05-02', [castle, alfama]);
      expect(await start()).toMatchObject({ mode: 'WALK', manual: true });

      // Another mode: the time was read for walking.
      await patchDay('2026-05-02', { startLeg: { from: hotel, to: castle, legMode: 'TRANSIT' } });
      expect(await start()).toMatchObject({ mode: 'TRANSIT', manual: false });
      await patchDay('2026-05-02', { startLeg: { legMode: null } });
      await patchDay('2026-05-02', { travelMode: 'WALK' });
      expect(await start()).toMatchObject({ mode: 'WALK', manual: true });

      // Another lodging for the night before (a later booking takes over): the choice waits.
      const pension = await addLodging('mock_ribeira', '2026-05-01T18:00', '2026-05-02T10:00');
      expect(await start()).toMatchObject({ from: { id: pension }, manual: false });
      await client.delete(`/api/trips/${trip.id}/reservations/${pension}`);
      expect(await start()).toMatchObject({ from: { id: hotel }, manual: true });

      // Cleared together with what they were bound to.
      const cleared = await patchDay('2026-05-02', { startLeg: { legMinutes: null } });
      expect(day('2026-05-02', (cleared.json() as TripMutationResult).trip).startLeg).toMatchObject({
        legMinutes: null,
        legMinutesFrom: null,
        legMinutesTo: null,
        legMinutesMode: null,
      });
      expect(await start()).toMatchObject({ manual: false });
    });

    it('are forgotten when the lodging moves to another place, not when the same hotel is looked up again', async () => {
      const castle = await addPlace('2026-05-02', 'mock_castelo');
      const alfama = await addPlace('2026-05-02', 'mock_alfama');
      const legs = { legMode: 'WALK', legMinutes: 25, legMinutesMode: 'WALK' };
      await patchDay('2026-05-02', {
        startLeg: { from: hotel, to: castle, ...legs },
        endLeg: { from: alfama, to: hotel, ...legs },
      });
      // Another lodging's choice (the day before moves on to a pension) stays as it is.
      await client.patch(`/api/trips/${trip.id}/reservations/${hotel}`, { startAt: '2026-05-02T15:00' });
      const pension = await addLodging('mock_ribeira', '2026-05-01T15:00', '2026-05-02T10:00');
      await patchDay('2026-05-02', { startLeg: { from: pension, to: castle, legMinutes: 40, legMinutesMode: 'DRIVE' } });

      const reservation = (body: object) => client.patch(`/api/trips/${trip.id}/reservations/${hotel}`, body);
      expect((await reservation({ placeId: 'mock_hotel_baixa', title: 'Baixa' })).statusCode).toBe(200);
      expect((await route('2026-05-02')).end).toMatchObject({ mode: 'WALK', manual: true, durationSeconds: 1500 });

      // Booked elsewhere: the time and the mode were for the way to the old place.
      expect((await reservation({ placeId: 'mock_time_out_market' })).statusCode).toBe(200);
      const stored = day('2026-05-02', await fetchTrip());
      expect(stored.endLeg).toEqual(NO_LODGING_LEG_CHOICE);
      expect(stored.startLeg).toMatchObject({ legMode: null, legMinutes: 40, legMinutesFrom: pension });
      expect((await route('2026-05-02')).end).toMatchObject({ mode: 'DRIVE', manual: false });
    });

    it('keep the end leg’s choices apart from the start leg’s, also on a day without places', async () => {
      await client.patch(`/api/trips/${trip.id}/reservations/${hotel}`, { endAt: '2026-05-02T10:00' });
      const pension = await addLodging('mock_ribeira', '2026-05-02T16:00', '2026-05-03T10:00');
      const moving = await patchDay('2026-05-02', {
        endLeg: { from: hotel, to: pension, legMode: 'TRANSIT', legMinutes: 180, legMinutesMode: 'TRANSIT' },
      });
      expect(moving.statusCode).toBe(200);
      expect(day('2026-05-02', (moving.json() as TripMutationResult).trip)).toMatchObject({
        startLeg: { legMode: null, legMinutes: null },
        endLeg: { legMode: 'TRANSIT', legFrom: hotel, legTo: pension, legMinutes: 180 },
      });
      expect((await route('2026-05-02')).end).toMatchObject({ mode: 'TRANSIT', manual: true, durationSeconds: 10_800 });
      // A place on that day: the way to the pension starts there now.
      await addPlace('2026-05-02', 'mock_castelo');
      expect((await route('2026-05-02')).end).toMatchObject({ mode: 'DRIVE', manual: false });
    });

    it('are validated before anything is written', async () => {
      const castle = await addPlace('2026-05-02', 'mock_castelo');
      const alfama = await addPlace('2026-05-02', 'mock_alfama');
      const noPlace = await addLodging(null, '2026-05-02T12:00', '2026-05-03T10:00');
      const flight = (
        (await client.post(`/api/trips/${trip.id}/reservations`, { type: 'flight', title: 'TAP' })).json() as TripMutationResult
      ).id!;
      const unknown = '00000000-0000-4000-8000-000000000000';
      const refused = async (body: object) => {
        const response = await patchDay('2026-05-02', { subtitle: 'Geändert', ...body });
        expect(response.statusCode, JSON.stringify(body)).toBe(400);
        return response.json().message as string;
      };
      const fromLodging = 'Die Strecke von der Unterkunft führt von einer Unterkunft mit Ort zu einem Ort dieser Reise';
      const toLodging =
        'Die Strecke zur Unterkunft führt von einem Ort oder einer Unterkunft dieser Reise zu einer Unterkunft mit Ort';
      for (const startLeg of [
        { from: castle, to: alfama, legMode: 'WALK' },
        { from: hotel, to: noPlace, legMode: 'WALK' },
        { from: noPlace, to: castle, legMode: 'WALK' },
        { from: flight, to: castle, legMode: 'WALK' },
        { from: unknown, to: castle, legMinutes: 20, legMinutesMode: 'WALK' },
      ]) {
        expect(await refused({ startLeg })).toBe(fromLodging);
      }
      expect(await refused({ endLeg: { from: hotel, to: castle, legMode: 'WALK' } })).toBe(toLodging);
      // The leg, a time's mode, and times from 1 to 5999 minutes.
      expect(await refused({ startLeg: { legMode: 'WALK' } })).toMatch(/Strecke fehlt/);
      expect(await refused({ startLeg: { from: hotel, to: hotel, legMode: 'WALK' } })).toMatch(/Strecke fehlt/);
      expect(await refused({ startLeg: { from: hotel, to: castle, legMinutes: 20 } })).toMatch(/Verkehrsmittel der Fahrzeit/);
      expect(await refused({ startLeg: { from: hotel, to: castle } })).toMatch(/Verkehrsmittel oder Fahrzeit/);
      for (const legMinutes of [0, 6000, 2.5])
        await refused({ startLeg: { from: hotel, to: castle, legMinutes, legMinutesMode: 'WALK' } });
      expect(day('2026-05-02', await fetchTrip()).subtitle).toBe('');

      // Lists have no lodgings.
      const list = trip.sections.find((s: Section) => s.type === 'list')!;
      const onList = await client.patch(`/api/trips/${trip.id}/sections/${list.id}`, { startLeg: { legMode: null } });
      expect(onList.json().message).toBe('Strecken zu Unterkünften gibt es nur an Tagen');
      // Clearing is always fine; a leg from a lodging to another works for days without places.
      expect((await patchDay('2026-05-02', { startLeg: { legMode: null, legMinutes: null } })).statusCode).toBe(200);
      expect((await patchDay('2026-05-02', { endLeg: { from: hotel, to: noPlace, legMode: 'WALK' } })).statusCode).toBe(400);
      const pension = await addLodging('mock_ribeira', '2026-05-02T13:00', '2026-05-03T10:00');
      expect((await patchDay('2026-05-02', { endLeg: { from: hotel, to: pension, legMode: 'WALK' } })).statusCode).toBe(200);
    });
  });

  it('time a lodging leg with the car route where Google has no transit, and by hand on top', async () => {
    await setup(new NoTransitProvider());
    const castle = await addPlace('2026-05-02', 'mock_castelo');
    await patchDay('2026-05-02', { travelMode: 'TRANSIT' });
    expect((await route('2026-05-02')).start).toMatchObject({
      mode: 'TRANSIT',
      fallbackMode: 'DRIVE',
      estimated: false,
      polyline: 'abc',
      durationSeconds: 900,
    });
    await patchDay('2026-05-02', { startLeg: { from: hotel, to: castle, legMinutes: 35, legMinutesMode: 'TRANSIT' } });
    expect((await route('2026-05-02')).start).toMatchObject({
      fallbackMode: 'DRIVE',
      manual: true,
      durationSeconds: 2100,
      distanceMeters: 5000,
    });
  });

  it('optimizes a day from the lodging it starts at instead of from its first place', async () => {
    await setup();
    // Planned out of order: Belém (far west) first, Alfama (next to the hotel) second.
    const plan = async (date: string) => {
      const ids = [];
      for (const placeId of ['mock_belem_tower', 'mock_alfama', 'mock_lx_factory']) ids.push(await addPlace(date, placeId));
      return ids;
    };
    const [belem, alfama, lx] = await plan('2026-05-03');
    const optimized = (await client.post(`/api/trips/${trip.id}/sections/${day('2026-05-03').id}/optimize`, {})).json();
    expect(day('2026-05-03', optimized.trip).items.map((i) => i.id)).toEqual([alfama, lx, belem]);

    // The day of arrival has no lodging to start from: the first place stays first, as before.
    const [belem1, alfama1, lx1] = await plan('2026-05-01');
    const arrival = (await client.post(`/api/trips/${trip.id}/sections/${day('2026-05-01').id}/optimize`, {})).json();
    expect(day('2026-05-01', arrival.trip).items.map((i) => i.id)).toEqual([belem1, lx1, alfama1]);
  });
});

describe('migration 15 (legs to and from the lodgings)', () => {
  it('adds empty choices to existing sections and keeps out-of-range values out', () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      migrations.filter((m) => m.id <= 13),
    );
    db.exec(`INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now')`);
    db.exec(`INSERT INTO trips (id, owner_id, title, destination_name, destination_lat, destination_lng, start_date, end_date, created_at, updated_at)
             VALUES ('t', 'u', 'T', 'X', 0, 0, '2026-01-01', '2026-01-01', 'now', 'now')`);
    db.exec(`INSERT INTO sections (id, trip_id, type, date, position) VALUES ('s', 't', 'day', '2026-01-01', 0)`);
    expect(migrate(db)).toContain(15);
    const row = db.prepare('SELECT * FROM sections').get() as Record<string, unknown>;
    for (const leg of ['start_leg', 'end_leg']) {
      for (const column of ['mode', 'from', 'to', 'minutes', 'minutes_from', 'minutes_to', 'minutes_mode']) {
        expect(row[`${leg}_${column}`], `${leg}_${column}`).toBeNull();
      }
    }
    db.exec(`UPDATE sections SET start_leg_minutes = 135, start_leg_minutes_mode = 'TRANSIT', end_leg_mode = 'WALK'`);
    expect(() => db.exec('UPDATE sections SET start_leg_minutes = 0')).toThrow(/CHECK/);
    expect(() => db.exec('UPDATE sections SET end_leg_minutes = 6000')).toThrow(/CHECK/);
    expect(() => db.exec(`UPDATE sections SET end_leg_mode = 'FLY'`)).toThrow(/CHECK/);
    expect(() => db.exec(`UPDATE sections SET start_leg_minutes_mode = 'FLY'`)).toThrow(/CHECK/);
    db.close();
  });
});
