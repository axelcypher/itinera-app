import { describe, expect, it } from 'vitest';
import { NO_LODGING_LEG_CHOICE } from './lodging';
import { photoTargets, suggestPhotoPlaces } from './photos';
import { NO_FOOD_RATING, type Item, type PhotoAsset, type Section } from './types';

const place = (id: string, lat: number, lng: number, times: Partial<Pick<Item, 'startTime' | 'endTime'>> = {}): Item => ({
  id,
  sectionId: '',
  type: 'place',
  position: 0,
  text: '',
  notes: '',
  startTime: times.startTime ?? null,
  endTime: times.endTime ?? null,
  checked: false,
  place: {
    placeId: null,
    name: id,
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
});

const section = (id: string, type: Section['type'], date: string | null, items: Item[]): Section => ({
  id,
  type,
  title: '',
  subtitle: '',
  date,
  stageTitle: null,
  color: null,
  stageScheme: null,
  position: 0,
  travelMode: 'WALK',
  items: items.map((item) => ({ ...item, sectionId: id })),
  startLeg: NO_LODGING_LEG_CHOICE,
  endLeg: NO_LODGING_LEG_CHOICE,
});

const photo = (id: string, takenAt: string | null, at: [number, number] | null = null): PhotoAsset => ({
  id,
  fileName: `${id}.jpg`,
  takenAt,
  lat: at?.[0] ?? null,
  lng: at?.[1] ?? null,
});

// Lisbon: Belém tower and the Jerónimos monastery are ~1 km apart, Alfama ~6 km east.
const tower = place('tower', 38.6916, -9.216);
const monastery = place('monastery', 38.6979, -9.2068, { startTime: '10:00', endTime: '12:00' });
const alfama = place('alfama', 38.7118, -9.1301, { startTime: '15:00' });
const note: Item = { ...place('note', 0, 0), type: 'note', place: null };
const sections = [
  section('ideas', 'list', null, [place('cafe', 38.7139, -9.1335)]),
  section('day1', 'day', '2026-05-01', [tower, monastery, note]),
  section('day2', 'day', '2026-05-02', [alfama, place('tower-again', 38.6916, -9.216)]),
];

describe('photoTargets', () => {
  it('lists the places in plan order and skips notes', () => {
    expect(photoTargets(sections).map((t) => `${t.section.id}/${t.item.id}`)).toEqual([
      'ideas/cafe',
      'day1/tower',
      'day1/monastery',
      'day2/alfama',
      'day2/tower-again',
    ]);
  });
});

describe('suggestPhotoPlaces', () => {
  it('picks the nearest place planned for the day the photo was taken', () => {
    const result = suggestPhotoPlaces(sections, [
      photo('a', '2026-05-01T09:30', [38.6918, -9.2155]),
      photo('b', '2026-05-01T11:00', [38.6975, -9.2075]),
      // Day 2 has the tower again: the same spot belongs to that day's entry.
      photo('c', '2026-05-02T18:00', [38.6918, -9.2155]),
    ]);
    expect(Object.fromEntries(result)).toEqual({ a: 'tower', b: 'monastery', c: 'tower-again' });
  });

  it('takes a place of another day or a list only when the photo was taken right there', () => {
    const result = suggestPhotoPlaces(sections, [
      // Next to the café on the ideas list, on a day that plans Belém (6 km away).
      photo('cafe', '2026-05-01T16:00', [38.714, -9.1336]),
      // 600 m from Alfama, but a day without Alfama: too far for a guess.
      photo('near', '2026-05-01T17:00', [38.7165, -9.1335]),
      // Outside the trip, at the tower.
      photo('later', '2026-06-10T12:00', [38.6916, -9.216]),
    ]);
    expect(Object.fromEntries(result)).toEqual({ cafe: 'cafe', near: null, later: 'tower' });
  });

  it('places photos without a location by the planned times of their day', () => {
    const result = suggestPhotoPlaces(sections, [
      photo('during', '2026-05-01T11:15'),
      photo('after-end', '2026-05-01T12:30'),
      photo('before-any', '2026-05-01T08:00'),
      photo('open-end', '2026-05-02T21:00'),
      photo('no-time', null),
    ]);
    expect(Object.fromEntries(result)).toEqual({
      during: 'monastery',
      'after-end': null,
      'before-any': null,
      'open-end': 'alfama',
      'no-time': null,
    });
  });

  it('leaves photos alone when the plan has no places', () => {
    const result = suggestPhotoPlaces([section('day1', 'day', '2026-05-01', [note])], [photo('a', '2026-05-01T10:00', [0, 0])]);
    expect(result.get('a')).toBeNull();
  });
});
