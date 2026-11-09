import { describe, expect, it } from 'vitest';
import { NO_LODGING_LEG_CHOICE } from './lodging';
import { heatCells, heatForDates, photoHeat, photoStats, placeHeat, plannedHours } from './stats';
import { NO_FOOD_RATING, type Item, type PhotoAsset, type Section } from './types';

const photo = (id: string, takenAt: string | null, lat: number | null, lng: number | null): PhotoAsset => ({
  id,
  fileName: `${id}.jpg`,
  takenAt,
  lat,
  lng,
});

const place = (lat: number, lng: number, overrides: Partial<Item> = {}): Item => ({
  id: `${lat},${lng}`,
  sectionId: '',
  type: 'place',
  position: 0,
  text: '',
  notes: '',
  startTime: null,
  endTime: null,
  checked: false,
  place: {
    placeId: null,
    name: 'Ort',
    address: null,
    lat,
    lng,
    rating: null,
    ratingCount: null,
    photoName: null,
    category: null,
    googleMapsUri: null,
  },
  legMode: null,
  legTo: null,
  legMinutes: null,
  legMinutesTo: null,
  legMinutesMode: null,
  hiddenOnMap: false,
  placeKind: 'normal',
  rating: null,
  restaurant: false,
  foodRating: NO_FOOD_RATING,
  lodgingId: null,
  createdAt: '',
  ...overrides,
});

const section = (type: Section['type'], date: string | null, items: Item[]): Section => ({
  id: `${type}-${date}`,
  type,
  title: '',
  subtitle: '',
  date,
  stageTitle: null,
  color: null,
  stageScheme: null,
  position: 0,
  travelMode: 'WALK',
  items,
  startLeg: NO_LODGING_LEG_CHOICE,
  endLeg: NO_LODGING_LEG_CHOICE,
});

describe('heat cells', () => {
  it('sums points of the same day in the same ~100 m cell', () => {
    const cells = heatCells([
      { lat: 35.71481, lng: 139.79661, date: '2026-04-02', weight: 1 },
      { lat: 35.71459, lng: 139.79651, date: '2026-04-02', weight: 1 },
      // The same spot on another day stays its own cell, so the day filter can find it.
      { lat: 35.71481, lng: 139.79661, date: '2026-04-03', weight: 1 },
      { lat: 35.7162, lng: 139.79661, date: '2026-04-02', weight: 0.5 },
    ]);
    expect(cells).toEqual([
      { lat: 35.715, lng: 139.797, date: '2026-04-02', weight: 2 },
      { lat: 35.716, lng: 139.797, date: '2026-04-02', weight: 0.5 },
      { lat: 35.715, lng: 139.797, date: '2026-04-03', weight: 1 },
    ]);
  });

  it('takes every located photo of the album, on the day the camera recorded', () => {
    const photos = [
      photo('a', '2026-04-02T09:00', 35.0116, 135.7681),
      photo('b', '2026-04-02T23:59', 35.01161, 135.76812),
      photo('c', null, 35.0116, 135.7681),
      photo('d', '2026-04-03T08:00', null, null),
    ];
    expect(photoHeat(photos)).toEqual([
      { lat: 35.012, lng: 135.768, date: null, weight: 1 },
      { lat: 35.012, lng: 135.768, date: '2026-04-02', weight: 2 },
    ]);
  });

  it('counts the album’s photos per day', () => {
    const counts = photoStats([
      photo('a', '2026-04-03T09:00', 35, 135),
      photo('b', '2026-04-02T10:00', null, null),
      photo('c', '2026-04-03T11:00', null, null),
      photo('d', null, 35, 135),
    ]);
    expect(counts).toEqual({
      heat: [
        { lat: 35, lng: 135, date: null, weight: 1 },
        { lat: 35, lng: 135, date: '2026-04-03', weight: 1 },
      ],
      total: 4,
      located: 2,
      byDate: [
        { date: '2026-04-02', count: 1 },
        { date: '2026-04-03', count: 2 },
      ],
    });
  });

  it('falls back to the days’ places: planned hours as weight, an hour without times; lists and hidden places left out', () => {
    const sections = [
      section('list', null, [place(35.6, 139.7)]),
      section('day', '2026-04-02', [
        place(35.1, 135.1, { startTime: '09:00', endTime: '12:30' }),
        place(35.2, 135.2, { startTime: '14:00' }),
        place(25.27, 51.6, { hiddenOnMap: true }),
        // Only changed trains at: no time spent there.
        place(34.73, 135.5, { placeKind: 'transit', startTime: '08:00', endTime: '08:30' }),
        { ...place(35.3, 135.3), type: 'note', place: null },
      ]),
    ];
    expect(placeHeat(sections)).toEqual([
      { lat: 35.1, lng: 135.1, date: '2026-04-02', weight: 3.5 },
      { lat: 35.2, lng: 135.2, date: '2026-04-02', weight: 1 },
    ]);
  });

  it('knows planned hours only for a real time span', () => {
    expect(plannedHours({ startTime: '10:15', endTime: '11:45' })).toBe(1.5);
    expect(plannedHours({ startTime: '10:00', endTime: null })).toBeNull();
    expect(plannedHours({ startTime: '22:00', endTime: '01:00' })).toBeNull();
  });

  it('shows one day’s cells, or all of them with the days at one spot summed', () => {
    const cells = [
      { lat: 1, lng: 2, date: '2026-04-02', weight: 2 },
      { lat: 1, lng: 2, date: '2026-04-03', weight: 3 },
      { lat: 1, lng: 2, date: null, weight: 1 },
      { lat: 5, lng: 6, date: '2026-04-03', weight: 1 },
    ];
    expect(heatForDates(cells, ['2026-04-03'])).toEqual([
      { lat: 1, lng: 2, weight: 3 },
      { lat: 5, lng: 6, weight: 1 },
    ]);
    expect(heatForDates(cells, null)).toEqual([
      { lat: 1, lng: 2, weight: 6 },
      { lat: 5, lng: 6, weight: 1 },
    ]);
    expect(heatForDates(cells, ['2026-04-09'])).toEqual([]);
  });

  it('shows the cells of several days (a stage) summed per spot, without the undated ones', () => {
    const cells = [
      { lat: 1, lng: 2, date: '2026-04-02', weight: 2 },
      { lat: 1, lng: 2, date: '2026-04-03', weight: 3 },
      { lat: 1, lng: 2, date: null, weight: 1 },
      { lat: 5, lng: 6, date: '2026-04-04', weight: 1 },
    ];
    expect(heatForDates(cells, ['2026-04-02', '2026-04-03'])).toEqual([{ lat: 1, lng: 2, weight: 5 }]);
    expect(heatForDates(cells, null)).toEqual([
      { lat: 1, lng: 2, weight: 6 },
      { lat: 5, lng: 6, weight: 1 },
    ]);
    expect(heatForDates(cells, [])).toEqual([]);
  });
});
