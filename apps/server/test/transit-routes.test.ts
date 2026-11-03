import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodePolyline, type PlaceDetails, type SectionRoute, type TripActivity, type TripDetail } from '@itinera/shared';
import { MockPlacesProvider } from '../src/places/mock';
import { planTransit } from '../src/transit';
import { Client, createTestApp, type TestApp } from './helpers';

const SHIBUYA = { lat: 35.658, lng: 139.7016 };
const ASAKUSA = { lat: 35.7111, lng: 139.7976 };

/** Two places in Tokyo; like Google there, no transit route (the mock routes nothing at all). */
class TokyoProvider extends MockPlacesProvider {
  override async details(placeId: string): Promise<PlaceDetails | null> {
    const at = { tokyo_shibuya: SHIBUYA, tokyo_asakusa: ASAKUSA }[placeId];
    const base = await super.details(placeId === 'tokyo_shibuya' || placeId === 'tokyo_asakusa' ? 'mock_castelo' : placeId);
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
    expect(subway.lines![0]).toMatchObject({ lineId: ride.lineId, lineName: ride.lineName });
    expect(subway.lines![0]!.meters).toBeGreaterThan(1000);
    expect(tracks.find((w) => w.kind === 'walk')!.lines).toBeNull();
  });
});
