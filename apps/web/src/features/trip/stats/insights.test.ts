import { describe, expect, it } from 'vitest';
import { encodePolyline, type DayMetrics, type RouteSegment, type SectionRoute, type Track, type Visit } from '@itinera/shared';
import { item, place, section, trip as makeTrip } from '../../../test/fixtures';
import { minutesBetween, tripExperiences, tripMovement, tripPlaces, tripRhythm } from './insights';

const leg = (from: string, to: string, overrides: Partial<RouteSegment> = {}): RouteSegment => ({
  fromItemId: from,
  toItemId: to,
  mode: 'WALK',
  durationSeconds: 600,
  distanceMeters: 1000,
  polyline: 'abc',
  estimated: false,
  fallbackMode: null,
  manual: false,
  track: null,
  transit: null,
  lineChoice: null,
  ...overrides,
});

const way = (date: string, overrides: Partial<Track> = {}): Track => ({
  id: `w-${date}-${Math.random()}`,
  date,
  fromId: null,
  toId: null,
  kind: 'walk',
  source: 'timeline',
  name: '',
  polyline: 'abc',
  distanceMeters: 2000,
  durationSeconds: 1200,
  startAt: `${date}T09:00`,
  endAt: `${date}T09:20`,
  lines: null,
  createdAt: '',
  ...overrides,
});

const none = { tracks: [], visits: [] };

const metrics = (date: string, overrides: Partial<DayMetrics> = {}): DayMetrics => ({
  date,
  steps: null,
  distanceMeters: null,
  sleepStart: null,
  sleepEnd: null,
  sources: ['samsung'],
  typed: null,
  ...overrides,
});

function buildTrip() {
  const day1 = section({ type: 'day', date: '2026-05-01', title: '' });
  const day2 = section({ type: 'day', date: '2026-05-02', title: '' });
  const day3 = section({ type: 'day', date: '2026-05-03', title: '' });
  const castle = item(day1.id, {
    place: { ...place('Castelo'), category: 'Burg' },
    startTime: '09:30',
    endTime: '12:00',
    rating: 5,
  });
  const ramen = item(day1.id, {
    place: { ...place('Ramen Ya'), category: 'Ramen-Restaurant' },
    startTime: '12:30',
    endTime: '13:30',
    rating: 3,
  });
  const museum = item(day1.id, {
    place: { ...place('Museu'), category: 'Museum' },
    startTime: '14:00',
    endTime: '18:30',
    rating: 4,
  });
  day1.items = [castle, ramen, museum];
  const sushi = item(day2.id, { place: { ...place('Sushi Bar'), category: 'Sushi-Restaurant' } });
  const ramen2 = item(day2.id, { place: { ...place('Ramen Ya'), category: 'Ramen-Restaurant' } });
  const doha = item(day2.id, { place: place('Doha', 25.27, 51.6) });
  day2.items = [sushi, ramen2, doha];
  const trip = makeTrip({ startDate: '2026-05-01', endDate: '2026-05-03', sections: [day1, day2, day3] });
  const routes = new Map<string, SectionRoute | undefined>([
    [
      day1.id,
      {
        sectionId: day1.id,
        mode: 'WALK',
        segments: [leg(castle.id, ramen.id), leg(ramen.id, museum.id, { mode: 'TRANSIT', distanceMeters: 5000 })],
        start: null,
        end: null,
      },
    ],
    [
      day2.id,
      {
        sectionId: day2.id,
        mode: 'WALK',
        segments: [
          leg(sushi.id, ramen2.id, { distanceMeters: 500 }),
          // No route over 1000 km: an estimated flight.
          leg(ramen2.id, doha.id, { mode: 'DRIVE', distanceMeters: 8_000_000, estimated: true, polyline: null }),
        ],
        start: null,
        end: null,
      },
    ],
  ]);
  return { trip, day1, day2, day3, castle, ramen, museum, routes };
}

describe('tripMovement', () => {
  it('counts the planned legs by group, flights estimated as flights, and estimates steps from walking', () => {
    const { trip, routes } = buildTrip();
    const movement = tripMovement(trip, none, routes);
    const [d1, d2, d3] = movement.days;
    expect(d1).toMatchObject({ source: 'planned', meters: 6000, steps: 1300, stepsEstimated: true, loading: false });
    expect(d1!.byGroup).toEqual([
      { group: 'walk', meters: 1000 },
      { group: 'transit', meters: 5000 },
    ]);
    expect(d1).toMatchObject({ walkedMeters: 1000, walkedMeasured: false, flightMeters: 0 });
    // The flight is no distance travelled: counted apart.
    expect(d2).toMatchObject({ meters: 500, flightMeters: 8_000_000 });
    expect(d2!.byGroup.map((g) => g.group)).toEqual(['walk']);
    expect(d3).toMatchObject({ meters: 0, steps: null, byGroup: [], walkedMeters: 0 });
    expect(movement.totals.map((t) => t.group)).toEqual(['walk', 'transit']);
    expect(movement).toMatchObject({ meters: 6500, flightMeters: 8_000_000 });
  });

  it('takes recorded ways instead of the plan on a day with Timeline, and counted steps over estimates', () => {
    const { trip, day1, routes } = buildTrip();
    const tracks = [
      way('2026-05-01'),
      way('2026-05-01', { kind: 'subway', distanceMeters: 7000 }),
      // On a day with Timeline, a GPX way of the same hike is not counted twice.
      way('2026-05-01', { source: 'gpx', distanceMeters: 1500 }),
      way('2026-05-03', { source: 'gpx', kind: 'run', distanceMeters: 4000 }),
    ];
    trip.dayMetrics = [metrics('2026-05-01', { steps: 15234, distanceMeters: 11000 })];
    const movement = tripMovement(trip, { tracks, visits: [] }, routes);
    expect(movement.recordedDays).toBe(1);
    expect(movement.days[0]).toMatchObject({
      section: day1,
      source: 'recorded',
      meters: 9000,
      steps: 15234,
      stepsEstimated: false,
      measuredMeters: 11000,
      // The step counter's distance is what was walked.
      walkedMeters: 11000,
      walkedMeasured: true,
    });
    // A GPX way of a day without Timeline adds to the plan (the third day has none).
    expect(movement.days[2]).toMatchObject({ source: 'planned', meters: 4000, steps: 5300, stepsEstimated: true });
  });

  it('says a day is still loading while its route or the activity is missing', () => {
    const { trip, day1, day3, routes } = buildTrip();
    expect(tripMovement(trip, none, new Map()).days.find((d) => d.section === day1)!.loading).toBe(true);
    expect(tripMovement(trip, none, routes).days.find((d) => d.section === day3)!.loading).toBe(false);
    expect(tripMovement(trip, undefined, routes).days.find((d) => d.section === day3)!.loading).toBe(true);
  });

  it('keeps a flight with a typed length a flight, and a drawn leg its mode', () => {
    const { trip, routes, day2 } = buildTrip();
    const route = routes.get(day2.id)!;
    const flight = route.segments[1]!;
    routes.set(day2.id, {
      ...route,
      segments: [route.segments[0]!, { ...flight, distanceMeters: 6_700_000, track: { id: 't', source: 'manual' } }],
    });
    expect(tripMovement(trip, none, routes).days[1]).toMatchObject({ meters: 500, flightMeters: 6_700_000 });
    routes.set(day2.id, {
      ...route,
      segments: [route.segments[0]!, { ...flight, estimated: false, polyline: 'abc', track: { id: 't', source: 'drawn' } }],
    });
    expect(tripMovement(trip, none, routes).days[1]!.byGroup.map((g) => g.group)).toEqual(['walk', 'car']);
  });

  it('adds up the rail lines ridden: recorded rides on their days, else the planned rides', () => {
    const { trip, day1, day2, routes } = buildTrip();
    const ginza = { lineId: 'ginza', lineName: '銀座線', lineNameEn: 'Ginza Line', operator: 'Tokyo Metro', color: '#ff9500' };
    const coded = { lineRef: 'G', lineKind: 'subway' as const };
    const ride = (lineId: string, polyline: string) => ({
      ...ginza,
      lineId,
      lineRef: 'G',
      kind: 'subway' as const,
      fromStation: 'Shibuya',
      toStation: 'Asakusa',
      stops: 3,
      minutes: 10,
      polyline,
    });
    const plan = (rides: ReturnType<typeof ride>[]) => ({
      network: 'japan' as const,
      minutes: 20,
      walkMeters: 300,
      localMeters: 0,
      rides,
      polyline: 'abc',
      distanceMeters: 5000,
      chosen: false,
    });
    // About 1.1 km of track each; a drawn leg knows no lines.
    const track = encodePolyline([
      { lat: 35.68, lng: 139.76 },
      { lat: 35.69, lng: 139.76 },
    ]);
    const day2Route = routes.get(day2.id)!;
    routes.set(day2.id, {
      ...day2Route,
      segments: [
        { ...day2Route.segments[0]!, mode: 'TRANSIT', transit: plan([ride('ginza', track), ride('yamanote', track)]) },
        { ...day2Route.segments[1]!, transit: plan([ride('oedo', track)]), track: { id: 't', source: 'drawn' } },
      ],
    });
    const tracks = [
      way('2026-05-01', {
        kind: 'subway',
        lines: [{ ...ginza, ...coded, meters: 4000 }],
      }),
    ];
    const movement = tripMovement(trip, { tracks, visits: [] }, routes);
    expect(movement.days.find((d) => d.section === day1)!.byLine).toEqual([
      { key: 'ginza', name: 'Ginza Line', operator: 'Tokyo Metro', color: '#ff9500', ref: 'G', kind: 'subway', meters: 4000 },
    ]);
    expect(movement.byLine.map((l) => [l.key, Math.round(l.meters / 100) * 100])).toEqual([
      ['ginza', 5100],
      ['yamanote', 1100],
    ]);
  });
});

describe('tripRhythm', () => {
  it('takes getting up and going to sleep from sleep data, else recorded movement, else the plan', () => {
    const { trip } = buildTrip();
    trip.dayMetrics = [
      metrics('2026-04-30', { sleepStart: '2026-04-30T23:00', sleepEnd: '2026-05-01T07:15' }),
      metrics('2026-05-01', { sleepStart: '2026-05-02T00:30', sleepEnd: '2026-05-02T08:00' }),
    ];
    const tracks = [
      way('2026-05-02', { startAt: '2026-05-02T10:05', endAt: '2026-05-02T10:30' }),
      // The ride home after midnight belongs to the evening before (assigned so by the import).
      way('2026-05-02', { startAt: '2026-05-03T00:20', endAt: '2026-05-03T00:40' }),
    ];
    const [d1, d2, d3] = tripRhythm(trip, { tracks, visits: [] });
    expect(d1).toMatchObject({
      start: 7 * 60 + 15,
      startSource: 'sleep',
      end: 24 * 60 + 30,
      endSource: 'sleep',
      sleepMinutes: 450,
    });
    expect(d2).toMatchObject({
      start: 8 * 60,
      startSource: 'sleep',
      end: 24 * 60 + 40,
      endSource: 'recorded',
      sleepMinutes: null,
    });
    expect(d3).toMatchObject({ start: null, end: null });
  });

  it('falls back to the planned times', () => {
    const { trip } = buildTrip();
    expect(tripRhythm(trip, undefined)[0]).toMatchObject({
      start: 9 * 60 + 30,
      startSource: 'plan',
      end: 18 * 60 + 30,
      endSource: 'plan',
    });
  });

  it('measures across midnight', () => {
    expect(minutesBetween('2026-05-01T23:30', '2026-05-02T07:00')).toBe(450);
  });
});

describe('tripPlaces', () => {
  it('counts planned places up to today, planned time per activity and food by kind', () => {
    const { trip } = buildTrip();
    const places = tripPlaces(trip, undefined, '2026-05-01');
    expect(places).toMatchObject({ visited: 3, visitedSource: 'planned', longestSource: 'planned' });
    expect(places.longest).toEqual({ name: 'Museu', minutes: 270, date: '2026-05-01' });
    expect(places.timeByActivity).toEqual([
      { group: 'museums', minutes: 270 },
      { group: 'sights', minutes: 150 },
      { group: 'food', minutes: 60 },
    ]);
    // The same ramen place on two days is one place.
    expect(places.cuisines).toEqual([
      { name: 'Ramen', count: 1 },
      { name: 'Sushi', count: 1 },
    ]);
  });

  it('uses recorded stays where there are any, without nights (at the lodging or elsewhere) and the day before', () => {
    const { trip, castle } = buildTrip();
    const visit = (overrides: Partial<Visit>): Visit => ({
      id: Math.random().toString(),
      date: '2026-05-01',
      name: 'Aufenthalt',
      lat: 1,
      lng: 1,
      placeId: null,
      itemId: null,
      atLodging: false,
      startAt: '2026-05-01T10:00',
      endAt: '2026-05-01T11:00',
      ...overrides,
    });
    const visits = [
      visit({ itemId: castle.id, startAt: '2026-05-01T09:00', endAt: '2026-05-01T12:15' }),
      visit({ itemId: castle.id, date: '2026-05-02', startAt: '2026-05-02T09:00', endAt: '2026-05-02T09:30' }),
      visit({}),
      // The hotel (matched to the lodging), a night at a friend's (unmatched), the evening at home before.
      visit({ name: 'Hotel', atLodging: true, startAt: '2026-05-01T20:00', endAt: '2026-05-01T23:00' }),
      visit({ name: 'Bei Freunden', date: '2026-05-02', startAt: '2026-05-02T22:00', endAt: '2026-05-03T09:00' }),
      visit({ name: 'Zuhause', date: '2026-04-30', startAt: '2026-04-30T08:00', endAt: '2026-04-30T22:00' }),
    ];
    const places = tripPlaces(trip, { tracks: [], visits }, '2026-05-01');
    expect(places).toMatchObject({ visited: 2, visitedSource: 'recorded', longestSource: 'recorded' });
    expect(places.longest).toEqual({ name: 'Castelo', minutes: 195, date: '2026-05-01' });
    expect(places.timeByActivity).toEqual([
      { group: 'sights', minutes: 225 },
      { group: 'other', minutes: 60 },
    ]);
  });
});

describe('tripExperiences', () => {
  it('averages the own stars per activity and lists the best places', () => {
    const { trip } = buildTrip();
    const experiences = tripExperiences(trip);
    expect(experiences).toMatchObject({ rated: 3, average: 4 });
    expect(experiences.byActivity.map((a) => [a.group, a.average])).toEqual([
      ['sights', 5],
      ['museums', 4],
      ['food', 3],
    ]);
    expect(experiences.best.map((b) => b.item.place.name)).toEqual(['Castelo', 'Museu', 'Ramen Ya']);
  });

  it('counts a restaurant without own stars by its food, and never a transit station', () => {
    const { trip } = buildTrip();
    const [, day2] = trip.sections;
    const [sushi, , doha] = day2!.items;
    Object.assign(sushi!, { restaurant: true, foodRating: { taste: 5, service: 4, ambience: null, value: 5 } });
    Object.assign(doha!, { placeKind: 'transit', rating: 5 });
    const experiences = tripExperiences(trip);
    expect(experiences).toMatchObject({ rated: 4, average: 4.3 });
    expect(experiences.byActivity.find((a) => a.group === 'food')).toMatchObject({ average: 4, count: 2 });
    expect(experiences.best.slice(0, 2).map((b) => [b.item.place.name, b.rating])).toEqual([
      ['Castelo', 5],
      ['Sushi Bar', 5],
    ]);
  });

  it('is empty without ratings', () => {
    expect(tripExperiences(makeTrip())).toMatchObject({ rated: 0, average: null, best: [] });
  });
});
