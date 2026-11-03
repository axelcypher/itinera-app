import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  encodePolyline,
  type PlaceDetails,
  type SectionRoute,
  type TransitLine,
  type TransitPlan,
  type TripActivity,
  type TripDetail,
} from '@itinera/shared';
import { migrate, openDatabase } from '../src/db/database';
import { migrations } from '../src/db/migrations';
import { MockPlacesProvider } from '../src/places/mock';
import { planTransit, transitOptions } from '../src/transit';
import { Client, createTestApp, type TestApp } from './helpers';

const SHIBUYA = { lat: 35.658, lng: 139.7016 };
const ASAKUSA = { lat: 35.7111, lng: 139.7976 };
const SHINJUKU = { lat: 35.6896, lng: 139.7006 };
const KIYOMIZU = { lat: 34.9949, lng: 135.785 };
// Line ids of the network (OpenStreetMap route masters).
const GINZA = 'rm8026077';
const HANZOMON = 'rm8026157';
const ASAKUSA_LINE = 'rm8019854';
const TAMA_MONORAIL = 'rm9337953';

/** Two places in Tokyo; like Google there, no transit route (the mock routes nothing at all). */
class TokyoProvider extends MockPlacesProvider {
  override async details(placeId: string): Promise<PlaceDetails | null> {
    const at = { tokyo_shibuya: SHIBUYA, tokyo_asakusa: ASAKUSA, tokyo_hotel: SHINJUKU, kyoto_kiyomizu: KIYOMIZU }[placeId];
    const base = await super.details(at ? 'mock_castelo' : placeId);
    return at && base ? { ...base, placeId, name: placeId, ...at } : base;
  }
}

describe('public transport in Tokyo', () => {
  let t: TestApp;
  let client: Client;
  let trip: TripDetail;
  let shibuya: string;
  let asakusa: string;
  const day = () => trip.sections.find((s) => s.date === '2026-05-01')!;
  const route = async () => {
    const response = await client.get(`/api/trips/${trip.id}/sections/${day().id}/route`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json() as SectionRoute;
  };

  beforeEach(async () => {
    t = await createTestApp({}, new TokyoProvider());
    client = await new Client(t.app).register();
    trip = await client.createTrip();
    const url = `/api/trips/${trip.id}/sections/${day().id}/items`;
    shibuya = (await client.post(url, { type: 'place', placeId: 'tokyo_shibuya' })).json().id;
    const added = (await client.post(url, { type: 'place', placeId: 'tokyo_asakusa' })).json();
    asakusa = added.id;
    trip = added.trip;
  });
  afterEach(() => t.close());

  it('plans a leg by public transport on the network, with its lines and time', async () => {
    // By car nothing changes: the network only stands in for Google's missing transit.
    expect((await route()).segments[0]!.transit).toBeNull();

    await client.patch(`/api/trips/${trip.id}/sections/${day().id}`, { travelMode: 'TRANSIT' });
    const leg = (await route()).segments[0]!;
    const plan = planTransit(SHIBUYA, ASAKUSA)!;
    expect(leg).toMatchObject({
      mode: 'TRANSIT',
      estimated: false,
      fallbackMode: null,
      durationSeconds: plan.minutes * 60,
      distanceMeters: plan.distanceMeters,
      polyline: plan.polyline,
    });
    expect(leg.transit!.rides.map((ride) => ride.lineId)).toEqual(plan.rides.map((ride) => ride.lineId));

    // A typed time wins over the estimate; the lines stay.
    const typing = { legMinutes: 25, legMinutesTo: asakusa, legMinutesMode: 'TRANSIT' };
    expect((await client.patch(`/api/trips/${trip.id}/items/${shibuya}`, typing)).statusCode).toBe(200);
    const typed = (await route()).segments[0]!;
    expect(typed).toMatchObject({ durationSeconds: 25 * 60, manual: true });
    expect(typed.transit).not.toBeNull();

    // A drawn way of its own replaces the network's plan.
    const drawn = await client.post(`/api/trips/${trip.id}/tracks`, {
      fromId: shibuya,
      toId: asakusa,
      kind: 'walk',
      source: 'drawn',
      polyline: encodePolyline([SHIBUYA, ASAKUSA]),
    });
    expect(drawn.statusCode, drawn.body).toBe(201);
    expect((await route()).segments[0]).toMatchObject({ transit: null, track: { source: 'drawn' } });
  });

  it('assigns imported rail rides to their lines, and not walks', async () => {
    const ride = planTransit(SHIBUYA, ASAKUSA)!.rides[0]!;
    const track = (kind: string, startAt: string) => ({
      date: '2026-05-01',
      kind,
      polyline: ride.polyline,
      distanceMeters: 5000,
      durationSeconds: 1200,
      startAt,
      endAt: startAt.replace(/:00$/, ':20'),
    });
    const response = await client.post(`/api/trips/${trip.id}/imports`, {
      source: 'timeline',
      days: [],
      tracks: [track('subway', '2026-05-01T10:00'), track('walk', '2026-05-01T11:00')],
      visits: [],
    });
    expect(response.statusCode, response.body).toBe(200);
    const { tracks } = (await client.get(`/api/trips/${trip.id}/activity`)).json() as TripActivity;
    const subway = tracks.find((w) => w.kind === 'subway')!;
    expect(subway.lines![0]).toMatchObject({ lineId: ride.lineId, lineName: ride.lineName, lineRef: ride.lineRef });
    expect(subway.lines![0]!.meters).toBeGreaterThan(1000);
    expect(tracks.find((w) => w.kind === 'walk')!.lines).toBeNull();

    // Rides matched before lines had codes get theirs when read.
    const stored = JSON.parse(t.db.prepare(`SELECT lines_json FROM tracks WHERE kind = 'subway'`).pluck().get() as string);
    t.db
      .prepare(`UPDATE tracks SET lines_json = ? WHERE kind = 'subway'`)
      .run(JSON.stringify(stored.map(({ lineRef: _, lineKind: __, ...line }: { lineRef: string; lineKind: string }) => line)));
    const reread = (await client.get(`/api/trips/${trip.id}/activity`)).json() as TripActivity;
    expect(reread.tracks.find((w) => w.kind === 'subway')!.lines![0]).toMatchObject({
      lineRef: ride.lineRef,
      lineKind: ride.kind,
    });
  });

  it('plans a leg on the lines chosen for it, and back on the automatic ones', async () => {
    await client.patch(`/api/trips/${trip.id}/sections/${day().id}`, { travelMode: 'TRANSIT' });
    const choose = (lineIds: string[] | null, ends = { fromId: shibuya, toId: asakusa }) =>
      client.put(`/api/trips/${trip.id}/leg-lines`, { ...ends, lineIds });

    // Only the Hanzomon Line (Z) out of Shibuya, then whatever it takes: one of the chosen lines only.
    const chosen = await choose([HANZOMON, ASAKUSA_LINE]);
    expect(chosen.statusCode, chosen.body).toBe(200);
    expect((chosen.json().trip as TripDetail).legLines).toEqual([
      { fromId: shibuya, toId: asakusa, lineIds: [HANZOMON, ASAKUSA_LINE] },
    ]);
    const leg = (await route()).segments[0]!;
    expect(leg.lineChoice).toEqual([HANZOMON, ASAKUSA_LINE]);
    expect(leg.transit!.chosen).toBe(true);
    expect(leg.transit!.rides.every((ride) => [HANZOMON, ASAKUSA_LINE].includes(ride.lineId))).toBe(true);
    expect(leg.transit!.rides[0]!.lineRef).toBe('Z');

    // A line that does not reach: the automatic connection, said so.
    await choose([TAMA_MONORAIL]);
    const missed = (await route()).segments[0]!;
    expect(missed).toMatchObject({ lineChoice: [TAMA_MONORAIL], transit: { chosen: false } });
    expect(missed.transit!.rides.some((ride) => ride.lineId === GINZA)).toBe(true);

    expect((await choose(null)).json().trip.legLines).toEqual([]);
    expect((await route()).segments[0]).toMatchObject({ lineChoice: null, transit: { chosen: false } });

    expect((await choose(['no-such-line'])).statusCode).toBe(400);
    expect((await choose([GINZA], { fromId: shibuya, toId: shibuya })).statusCode).toBe(400);
    expect((await choose([GINZA], { fromId: shibuya, toId: 'a0000000-0000-4000-8000-000000000000' })).statusCode).toBe(400);
    expect((await choose([])).statusCode).toBe(400);
  });

  it('chooses the lines of a leg to the lodging, and forgets them with the lodging', async () => {
    await client.patch(`/api/trips/${trip.id}/sections/${day().id}`, { travelMode: 'TRANSIT' });
    const booked = await client.post(`/api/trips/${trip.id}/reservations`, {
      type: 'lodging',
      title: 'Hotel',
      placeId: 'tokyo_hotel',
      startAt: '2026-05-01T15:00',
      endAt: '2026-05-03T10:00',
    });
    const hotel = booked.json().id as string;
    expect((await route()).end).toMatchObject({ to: { type: 'lodging', id: hotel }, lineChoice: null });
    // The second connection offered: other lines than the automatic one.
    const other = transitOptions(ASAKUSA, SHINJUKU)[1]!;
    const lineIds = [...new Set(other.rides.map((ride) => ride.lineId))];
    const chosen = await client.put(`/api/trips/${trip.id}/leg-lines`, { fromId: asakusa, toId: hotel, lineIds });
    expect(chosen.statusCode, chosen.body).toBe(200);
    const end = (await route()).end!;
    expect(end).toMatchObject({ lineChoice: lineIds, transit: { chosen: true } });
    expect(end.transit!.rides.map((ride) => ride.lineId)).toEqual(other.rides.map((ride) => ride.lineId));

    await client.delete(`/api/trips/${trip.id}/reservations/${hotel}`);
    expect(((await client.get(`/api/trips/${trip.id}`)).json() as TripDetail).legLines).toEqual([]);
  });

  it('goes on to Kyoto by Shinkansen and on Kyoto’s own lines', async () => {
    await client.patch(`/api/trips/${trip.id}/sections/${day().id}`, { travelMode: 'TRANSIT' });
    await client.post(`/api/trips/${trip.id}/sections/${day().id}/items`, { type: 'place', placeId: 'kyoto_kiyomizu' });
    const leg = (await route()).segments[1]!;
    expect(leg).toMatchObject({ mode: 'TRANSIT', estimated: false, transit: { network: 'japan' } });
    const rides = leg.transit!.rides;
    expect(rides.some((ride) => /Shinkansen|新幹線|Nozomi|のぞみ/.test(`${ride.lineName} ${ride.lineNameEn}`))).toBe(true);
    expect(rides.at(-1)!.toStation).not.toMatch(/^Tokyo$/);
    expect(leg.durationSeconds / 60).toBeGreaterThan(140);
    expect(leg.durationSeconds / 60).toBeLessThan(240);
  });

  it('offers the lines and connections to choose from', async () => {
    const lines = (await client.get('/api/transit/lines')).json() as TransitLine[];
    expect(lines.find((line) => line.id === GINZA)).toMatchObject({ ref: 'G', kind: 'subway', color: expect.any(String) });
    // For a leg in Kyoto, Kyoto's lines come first.
    const ends = `fromLat=${KIYOMIZU.lat}&fromLng=${KIYOMIZU.lng}&toLat=34.9858&toLng=135.7588`;
    const kyoto = (await client.get(`/api/transit/lines?${ends}`)).json() as TransitLine[];
    expect(kyoto[0]!.near).toBe(true);
    expect(kyoto.findIndex((line) => !line.near)).toBeGreaterThan(0);
    expect(kyoto.find((line) => line.id === GINZA)!.near).toBe(false);
    const q = `fromLat=${SHIBUYA.lat}&fromLng=${SHIBUYA.lng}&toLat=${ASAKUSA.lat}&toLng=${ASAKUSA.lng}`;
    const options = (await client.get(`/api/transit/options?${q}`)).json() as TransitPlan[];
    expect(options.length).toBeGreaterThanOrEqual(2);
    expect(options[0]).toEqual(planTransit(SHIBUYA, ASAKUSA));
    const kinds = new Set(options.map((o) => o.rides.map((ride) => ride.lineId).join()));
    expect(kinds.size).toBe(options.length);
    expect(options.map((o) => o.minutes)).toEqual([...options.map((o) => o.minutes)].sort((a, b) => a - b));
    expect((await client.get('/api/transit/options?fromLat=99&fromLng=0&toLat=0&toLng=0')).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'GET', url: '/api/transit/lines' })).statusCode).toBe(401);
  });
});

describe('migration 20 (lines chosen for legs)', () => {
  it('keeps one choice per leg, gone with its trip', () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      migrations.filter((m) => m.id <= 19),
    );
    db.exec(`INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now')`);
    db.exec(`INSERT INTO trips (id, owner_id, title, destination_name, destination_lat, destination_lng, start_date, end_date, created_at, updated_at)
             VALUES ('t', 'u', 'T', 'X', 0, 0, '2026-01-01', '2026-01-01', 'now', 'now')`);
    expect(
      migrate(
        db,
        migrations.filter((m) => m.id <= 20),
      ),
    ).toEqual([20]);
    const insert = db.prepare(
      `INSERT INTO leg_lines (trip_id, from_id, to_id, line_ids_json, created_at) VALUES ('t', 'a', 'b', ?, 'now')`,
    );
    insert.run('["g"]');
    expect(() => insert.run('["z"]')).toThrow(/UNIQUE|PRIMARY/);
    db.exec(`DELETE FROM trips WHERE id = 't'`);
    expect(db.prepare('SELECT count(*) FROM leg_lines').pluck().get()).toBe(0);
    db.close();
  });
});
