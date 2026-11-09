import { describe, expect, it } from 'vitest';
import {
  dayLodgings,
  effectiveLodgingLegMinutes,
  effectiveLodgingLegMode,
  isSameLeg,
  isSameSpot,
  lodgingLegs,
  NO_LODGING_LEG_CHOICE,
  optimizeDayOrder,
  optimizeDayWithStops,
  shownPlace,
  stopLodgings,
} from './lodging';
import { optimizeOrder } from './geo';
import { lodgingLegPatchSchema, optimizeSectionSchema, routeQuerySchema, updateSectionSchema } from './schemas';
import type { PlaceSnapshot, Reservation } from './types';

const place = (name: string, lat: number, lng: number, placeId: string | null = `id_${name}`): PlaceSnapshot => ({
  placeId,
  name,
  address: null,
  lat,
  lng,
  rating: null,
  ratingCount: null,
  photoName: null,
  category: null,
  googleMapsUri: null,
});

const lodging = (
  id: string,
  startAt: string | null,
  endAt: string | null,
  overrides: Partial<Reservation> = {},
): Reservation => ({
  id,
  type: 'lodging',
  title: id,
  confirmationCode: '',
  startAt,
  endAt,
  place: place(id, 35, 139),
  details: {},
  cost: null,
  costSplit: null,
  notes: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const ids = ({ start, end }: { start: Reservation | null; end: Reservation | null }) => [start?.id ?? null, end?.id ?? null];

describe('dayLodgings', () => {
  // The Japan trip as booked.
  const japan = [
    lodging('tokyo', '2026-06-28T17:30', '2026-07-08T10:00'),
    lodging('kyoto', '2026-07-08T17:00', '2026-07-12T11:00'),
    lodging('fujinomiya', '2026-07-12T15:00', '2026-07-13T05:30'),
  ];

  it('starts a day where the night before was spent and ends it where the next night is', () => {
    expect(ids(dayLodgings(japan, '2026-06-27'))).toEqual([null, null]);
    // Arrival: no lodging to start from.
    expect(ids(dayLodgings(japan, '2026-06-28'))).toEqual([null, 'tokyo']);
    expect(ids(dayLodgings(japan, '2026-07-01'))).toEqual(['tokyo', 'tokyo']);
    // Moving on: check-out in Tokyo, check-in in Kyoto, back to back.
    expect(ids(dayLodgings(japan, '2026-07-08'))).toEqual(['tokyo', 'kyoto']);
    expect(ids(dayLodgings(japan, '2026-07-12'))).toEqual(['kyoto', 'fujinomiya']);
    // The journey home (a check-out at 05:30 is still that day's start).
    expect(ids(dayLodgings(japan, '2026-07-13'))).toEqual(['fujinomiya', null]);
    expect(ids(dayLodgings(japan, '2026-07-14'))).toEqual([null, null]);
  });

  it('sleeps in a stay booked inside a longer one, and back in the longer one afterwards', () => {
    const hakone = lodging('hakone', '2026-07-03T15:00', '2026-07-04T10:00');
    for (const order of [
      [...japan, hakone],
      [hakone, ...japan],
    ]) {
      expect(ids(dayLodgings(order, '2026-07-03'))).toEqual(['tokyo', 'hakone']);
      expect(ids(dayLodgings(order, '2026-07-04'))).toEqual(['hakone', 'tokyo']);
    }
  });

  it('picks overlapping stays the same way whatever their order: later check-in, then the shorter stay', () => {
    const long = lodging('long', '2026-07-01T15:00', '2026-07-05T10:00');
    const short = lodging('short', '2026-07-01T15:00', '2026-07-02T10:00');
    const later = lodging('later', '2026-07-01T18:00', '2026-07-05T10:00');
    expect(ids(dayLodgings([long, short], '2026-07-01'))).toEqual([null, 'short']);
    expect(ids(dayLodgings([short, long], '2026-07-01'))).toEqual([null, 'short']);
    expect(ids(dayLodgings([long, short, later], '2026-07-01'))).toEqual([null, 'later']);
    expect(ids(dayLodgings([later, long], '2026-07-02'))).toEqual(['later', 'later']);
  });

  it('needs both dates of a lodging, and only counts lodgings', () => {
    const reservations = [
      lodging('no-out', '2026-07-01T15:00', null),
      lodging('no-in', null, '2026-07-03T10:00'),
      // A day room: in and out on the same day, no night.
      lodging('day-use', '2026-07-02T09:00', '2026-07-02T18:00'),
      { ...lodging('flight', '2026-07-01T08:00', '2026-07-03T08:00'), type: 'flight' as const },
    ];
    for (const date of ['2026-07-01', '2026-07-02', '2026-07-03']) {
      expect(ids(dayLodgings(reservations, date)), date).toEqual([null, null]);
    }
  });

  it('compares dates as written, local at each lodging, whatever their zones', () => {
    // A transit hotel in Doha before the flight to Tokyo: its own local dates count, not Tokyo's.
    const doha = lodging('doha', '2026-06-27T23:00', '2026-06-28T06:00', {
      details: { startZone: 'Asia/Qatar', endZone: 'Asia/Qatar' },
    });
    const late = lodging('late', '2026-07-08T23:59', '2026-07-09T00:30');
    expect(ids(dayLodgings([doha], '2026-06-27'))).toEqual([null, 'doha']);
    expect(ids(dayLodgings([doha], '2026-06-28'))).toEqual(['doha', null]);
    expect(ids(dayLodgings([late], '2026-07-08'))).toEqual([null, 'late']);
  });
});

describe('lodgingLegs', () => {
  const hotel = {
    ...lodging('hotel', '2026-07-01T15:00', '2026-07-05T10:00'),
    title: 'Hotel Gracery',
    place: place('Gracery', 35.6945, 139.7019),
  };
  const other = { ...lodging('ryokan', '2026-07-05T15:00', '2026-07-07T10:00'), place: place('Ryokan', 35.0, 135.77) };
  const stop = (id: string, p: PlaceSnapshot) => ({ id, place: p });
  const sensoji = stop('a', place('Senso-ji', 35.7148, 139.7967));
  const skytree = stop('b', place('Skytree', 35.7101, 139.8107));
  const route = (legs: ReturnType<typeof lodgingLegs>) => ({
    start: legs.start && [legs.start.from.id, legs.start.to.id],
    end: legs.end && [legs.end.from.id, legs.end.to.id],
  });

  it('runs from the lodging to the first place and from the last place to the lodging, named for the plan', () => {
    const legs = lodgingLegs([sensoji, skytree], { start: hotel, end: hotel });
    expect(route(legs)).toEqual({ start: ['hotel', 'a'], end: ['b', 'hotel'] });
    expect(legs.start!.from).toMatchObject({ type: 'lodging', name: 'Hotel Gracery', place: hotel.place });
    expect(legs.start!.to).toMatchObject({ type: 'place', name: 'Senso-ji' });
    // A single place has both.
    expect(route(lodgingLegs([sensoji], { start: hotel, end: other }))).toEqual({ start: ['hotel', 'a'], end: ['a', 'ryokan'] });
    // The lodging's place name stands in for a missing title.
    expect(lodgingLegs([sensoji], { start: { ...hotel, title: '' }, end: null }).start!.from.name).toBe('Gracery');
  });

  it('has no leg to a lodging that is missing, has no place, or is the place itself', () => {
    expect(route(lodgingLegs([sensoji], { start: null, end: { ...hotel, place: null } }))).toEqual({ start: null, end: null });
    // The hotel added as the first place: same Google place, or a few metres off.
    const atHotel = stop('h', { ...hotel.place, placeId: 'another-entry', lat: hotel.place.lat + 0.0003 });
    expect(route(lodgingLegs([stop('h', hotel.place), sensoji], { start: hotel, end: hotel }))).toEqual({
      start: null,
      end: ['a', 'hotel'],
    });
    expect(route(lodgingLegs([sensoji, atHotel], { start: hotel, end: hotel }))).toEqual({ start: ['hotel', 'a'], end: null });
  });

  it('goes straight from one lodging to the next on a day without places, never back to the same one', () => {
    expect(route(lodgingLegs([], { start: hotel, end: other }))).toEqual({ start: null, end: ['hotel', 'ryokan'] });
    expect(lodgingLegs([], { start: hotel, end: other }).end!.from.type).toBe('lodging');
    expect(route(lodgingLegs([], { start: hotel, end: hotel }))).toEqual({ start: null, end: null });
    // Another booking of the same hotel, or a lodging missing on one side: nowhere to go.
    expect(route(lodgingLegs([], { start: hotel, end: { ...other, place: hotel.place } }))).toEqual({ start: null, end: null });
    expect(route(lodgingLegs([], { start: hotel, end: null }))).toEqual({ start: null, end: null });
    expect(route(lodgingLegs([], { start: null, end: other }))).toEqual({ start: null, end: null });
  });

  it('knows a route’s leg only when both ends are the same', () => {
    const ends = lodgingLegs([sensoji], { start: hotel, end: null }).start!;
    expect(isSameLeg({ from: { type: 'lodging', id: 'hotel' }, to: { type: 'place', id: 'a' } }, ends)).toBe(true);
    expect(isSameLeg({ from: { type: 'lodging', id: 'hotel' }, to: { type: 'place', id: 'b' } }, ends)).toBe(false);
    expect(isSameLeg({ from: { type: 'place', id: 'hotel' }, to: { type: 'place', id: 'a' } }, ends)).toBe(false);
  });

  it('treats places within 50 m or with the same Google id as one spot', () => {
    const a = place('A', 35.0, 139.0);
    expect(isSameSpot(a, { ...a, placeId: 'x', lat: 35.0004 })).toBe(true);
    expect(isSameSpot(a, { ...a, placeId: 'x', lat: 35.0006 })).toBe(false);
    expect(isSameSpot(a, { ...a, lat: 36 })).toBe(true);
    expect(isSameSpot({ ...a, placeId: null }, { ...a, placeId: null, lat: 36 })).toBe(false);
  });
});

describe('lodging leg choices', () => {
  const leg = { from: { id: 'hotel' }, to: { id: 'a' } };
  const choice = {
    ...NO_LODGING_LEG_CHOICE,
    legMode: 'TRANSIT' as const,
    legFrom: 'hotel',
    legTo: 'a',
    legMinutes: 25,
    legMinutesFrom: 'hotel',
    legMinutesTo: 'a',
    legMinutesMode: 'TRANSIT' as const,
  };

  it('apply only while the day has the leg they were chosen for, a time only in its mode', () => {
    expect(effectiveLodgingLegMode(choice, leg)).toBe('TRANSIT');
    expect(effectiveLodgingLegMinutes(choice, leg, 'TRANSIT')).toBe(25);
    // Another first place, another lodging, another mode.
    expect(effectiveLodgingLegMode(choice, { ...leg, to: { id: 'b' } })).toBeNull();
    expect(effectiveLodgingLegMode(choice, { ...leg, from: { id: 'ryokan' } })).toBeNull();
    expect(effectiveLodgingLegMinutes(choice, { ...leg, to: { id: 'b' } }, 'TRANSIT')).toBeNull();
    expect(effectiveLodgingLegMinutes(choice, { ...leg, from: { id: 'ryokan' } }, 'TRANSIT')).toBeNull();
    expect(effectiveLodgingLegMinutes(choice, leg, 'WALK')).toBeNull();
    expect(effectiveLodgingLegMode(NO_LODGING_LEG_CHOICE, leg)).toBeNull();
    expect(effectiveLodgingLegMinutes(NO_LODGING_LEG_CHOICE, leg, 'TRANSIT')).toBeNull();
    // A mode and a time can belong to different legs (a stale tab): each applies to its own.
    const split = { ...choice, legTo: 'b' };
    expect(effectiveLodgingLegMode(split, leg)).toBeNull();
    expect(effectiveLodgingLegMinutes(split, leg, 'TRANSIT')).toBe(25);
  });

  it('are validated as a whole: a leg with both ends, a time with its mode', () => {
    const ok = (value: unknown) => lodgingLegPatchSchema.safeParse(value).success;
    const a = '00000000-0000-4000-8000-00000000000a';
    const b = '00000000-0000-4000-8000-00000000000b';
    expect(ok({ from: a, to: b, legMode: 'WALK' })).toBe(true);
    expect(ok({ from: a, to: b, legMinutes: 90, legMinutesMode: 'TRANSIT' })).toBe(true);
    expect(ok({ legMode: null })).toBe(true);
    expect(ok({ legMinutes: null })).toBe(true);
    expect(ok({ from: a, to: b })).toBe(false);
    expect(ok({ legMode: 'WALK' })).toBe(false);
    expect(ok({ from: a, legMode: 'WALK' })).toBe(false);
    expect(ok({ from: a, to: a, legMode: 'WALK' })).toBe(false);
    expect(ok({ from: a, to: b, legMinutes: 90 })).toBe(false);
    expect(ok({ from: a, to: b, legMinutes: null, legMinutesMode: 'WALK' })).toBe(false);
    for (const legMinutes of [0, 6000, 1.5]) expect(ok({ from: a, to: b, legMinutes, legMinutesMode: 'WALK' })).toBe(false);
    expect(ok({ from: 'hotel', to: b, legMode: 'WALK' })).toBe(false);
    expect(updateSectionSchema.safeParse({ subtitle: 'x', endLeg: { from: a, to: b, legMode: 'DRIVE' } }).success).toBe(true);
  });
});

describe('route query with lodgings', () => {
  const a = '00000000-0000-4000-8000-00000000000a';
  it('takes the lodgings and their legs as the client shows them, and a day without places', () => {
    const query = routeQuerySchema.parse({
      items: '',
      startLodging: a,
      endLodging: '',
      startMode: 'TRANSIT',
      startMinutes: '135',
      endMode: '',
      endMinutes: '',
    });
    expect(query).toMatchObject({
      items: [],
      startLodging: a,
      endLodging: '',
      startMode: 'TRANSIT',
      startMinutes: 135,
      endMinutes: null,
    });
    const stored = routeQuerySchema.parse({});
    expect([stored.items, stored.startLodging, stored.startMinutes]).toEqual([undefined, undefined, undefined]);
    for (const bad of [{ startLodging: 'hotel' }, { startMode: 'FLY' }, { endMinutes: '0' }, { endMinutes: '6000' }]) {
      expect(routeQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('optimizeDayOrder', () => {
  // Places along a line, planned out of order: lng 3, 1, 2.
  const at = (lng: number) => ({ lat: 0, lng: lng / 100 });
  const places = [at(3), at(1), at(2)];

  it('keeps the first place first without a lodging, as before', () => {
    expect(optimizeDayOrder(places, { start: null, end: null })).toEqual(optimizeOrder(places, { fixStart: true }));
    expect(optimizeDayOrder(places, { start: null, end: null })).toEqual([0, 2, 1]);
  });

  it('starts at the lodging of the night before and ends at the one of the night after', () => {
    expect(optimizeDayOrder(places, { start: at(0), end: null })).toEqual([1, 2, 0]);
    expect(optimizeDayOrder(places, { start: at(0), end: at(4) })).toEqual([1, 2, 0]);
    // Moving on: the day heads towards the next lodging.
    expect(optimizeDayOrder(places, { start: at(4), end: at(0) })).toEqual([0, 2, 1]);
    expect(optimizeDayOrder([at(1), at(3), at(2)], { start: null, end: at(4) })).toEqual([0, 2, 1]);
    // Two places are worth ordering once a lodging fixes the start.
    expect(optimizeDayOrder([at(2), at(1)], { start: at(0), end: null })).toEqual([1, 0]);
  });

  it('pins the first or last place instead when asked; the lodging on that side then plays no part', () => {
    expect(optimizeDayOrder(places, { start: at(0), end: null }, { fixStart: true })).toEqual([0, 2, 1]);
    const evening = [at(1), at(5), at(2)];
    expect(optimizeDayOrder(evening, { start: at(0), end: at(6) })).toEqual([0, 2, 1]);
    expect(optimizeDayOrder(evening, { start: at(0), end: at(6) }, { fixEnd: true })).toEqual([0, 1, 2]);
    expect(optimizeSectionSchema.parse({})).toEqual({ fixEnd: false });
  });
});

describe('stops at a lodging', () => {
  const at = (lng: number, stop = false) => ({ lat: 0, lng: lng / 100, stop });

  it('keeps the stops where they are and orders the places between them on their own', () => {
    // From the hotel (0) through the morning to the new hotel (4), then on through the afternoon to the evening's (10).
    const places = [at(3), at(1), at(2), at(4, true), at(9), at(7), at(8)];
    expect(optimizeDayWithStops(places, { start: at(0), end: at(10) })).toEqual([1, 2, 0, 3, 5, 6, 4]);
    // Without stops it is the same as optimizeDayOrder.
    const plain = [at(3), at(1), at(2)];
    expect(optimizeDayWithStops(plain, { start: at(0), end: null })).toEqual(
      optimizeDayOrder(plain, { start: at(0), end: null }),
    );
  });

  it('starts the places after a stop from it, also on a day that begins there', () => {
    expect(optimizeDayWithStops([at(0, true), at(2), at(1)], { start: null, end: null })).toEqual([0, 2, 1]);
    // fixEnd pins the day's last place, not the last one before a stop.
    expect(optimizeDayWithStops([at(1), at(4, true), at(9), at(6)], { start: at(0), end: at(10) }, { fixEnd: true })).toEqual([
      0, 1, 2, 3,
    ]);
  });

  it('offers the lodgings a day starts and ends at, once each and only with a place', () => {
    const tokyo = lodging('tokyo', '2026-04-01T15:00', '2026-04-04T10:00');
    const kyoto = lodging('kyoto', '2026-04-04T15:00', '2026-04-07T10:00');
    const reservations = [tokyo, kyoto];
    expect(stopLodgings(dayLodgings(reservations, '2026-04-02')).map((r) => r.id)).toEqual(['tokyo']);
    expect(stopLodgings(dayLodgings(reservations, '2026-04-04')).map((r) => r.id)).toEqual(['tokyo', 'kyoto']);
    expect(stopLodgings(dayLodgings([{ ...tokyo, place: null }, kyoto], '2026-04-04')).map((r) => r.id)).toEqual(['kyoto']);
  });

  it('shows a stop under its lodging’s name, and as its own place once the booking is gone', () => {
    const hotel = lodging('r1', null, null, { title: 'Hotel Gracery' });
    const stop = { lodgingId: 'r1', place: place('Gracery Shinjuku', 35, 139) };
    expect(shownPlace(stop, [hotel]).name).toBe('Hotel Gracery');
    expect(shownPlace(stop, []).name).toBe('Gracery Shinjuku');
    expect(shownPlace({ ...stop, lodgingId: null }, [hotel]).name).toBe('Gracery Shinjuku');
  });
});
