import { describe, expect, it } from 'vitest';
import { NO_FOOD_RATING, type Item, type PlaceSnapshot, type Reservation, type Section } from './types';
import { pastDays, tripToday, weatherKind, weatherSpot } from './weather';

const snapshot = (name: string, lat: number, lng: number): PlaceSnapshot => ({
  placeId: null,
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

const place = (name: string, lat: number, lng: number, overrides: Partial<Item> = {}): Item => ({
  id: name,
  sectionId: 'day',
  type: 'place',
  position: 0,
  text: '',
  notes: '',
  startTime: null,
  endTime: null,
  checked: false,
  place: snapshot(name, lat, lng),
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

const day = (items: Item[]): Pick<Section, 'items' | 'date'> => ({ items, date: '2026-05-02' });

const hotel: Reservation = {
  id: 'hotel',
  type: 'lodging',
  title: 'Hotel Kyoto',
  confirmationCode: '',
  startAt: '2026-05-02T15:00',
  endAt: '2026-05-04T11:00',
  place: snapshot('Hotel Kyoto', 35.0, 135.76),
  details: {},
  cost: null,
  costSplit: null,
  notes: '',
  createdAt: '',
};
const trip = { destination: { name: 'Japan', placeId: null, lat: 36.2, lng: 138.25 }, reservations: [hotel] } as never;

describe('weather spot', () => {
  it('takes the middle of the area most of the day’s places lie in', () => {
    // A day moving on: one place in Tokyo, then three in Kyoto.
    const spot = weatherSpot(
      trip,
      day([place('Tokio', 35.68, 139.76), place('A', 35.0, 135.7), place('B', 35.02, 135.78), place('C', 35.01, 135.76)]),
    );
    expect(spot.lat).toBeCloseTo(35.01, 2);
    expect(spot.lng).toBeCloseTo(135.747, 2);
  });

  it('leaves out transit stations and places off the map, and gives a tie to where the day ends', () => {
    const spot = weatherSpot(
      trip,
      day([
        place('Tokio', 35.68, 139.76),
        place('Nagoya', 35.17, 136.88, { placeKind: 'transit' }),
        place('Doha', 25.27, 51.6, { hiddenOnMap: true }),
        place('Kyoto', 35.0, 135.76),
      ]),
    );
    expect(spot).toEqual({ lat: 35.0, lng: 135.76 });
  });

  it('falls back to the lodging, then to the destination', () => {
    expect(weatherSpot(trip, day([]))).toEqual({ lat: 35.0, lng: 135.76 });
    expect(weatherSpot({ ...(trip as object), reservations: [] } as never, day([]))).toEqual({ lat: 36.2, lng: 138.25 });
  });
});

describe('weather kind', () => {
  it('reads the WMO codes as kinds of weather', () => {
    expect([0, 2, 3, 45, 53, 63, 75, 81, 95, 42].map(weatherKind)).toEqual([
      'clear',
      'partly',
      'cloudy',
      'fog',
      'drizzle',
      'rain',
      'snow',
      'showers',
      'thunder',
      'cloudy',
    ]);
  });
});

describe('past days', () => {
  const days = ['2026-05-01', '2026-05-02', '2026-05-03'].map((date) => ({ ...day([]), type: 'day' as const, date }));

  it('counts the days before today where the trip is, the same on server and browser', () => {
    const now = new Date('2026-05-02T23:30:00Z');
    // Already the 3rd in Tokyo, still the 2nd in UTC (a trip without a zone).
    expect(tripToday({ timeZone: 'Asia/Tokyo' }, now)).toBe('2026-05-03');
    expect(tripToday({ timeZone: null }, now)).toBe('2026-05-02');
    const sections = days as never;
    expect(pastDays({ sections, timeZone: 'Asia/Tokyo' }, now).map((d) => d.date)).toEqual(['2026-05-01', '2026-05-02']);
    expect(pastDays({ sections, timeZone: null }, now).map((d) => d.date)).toEqual(['2026-05-01']);
  });
});
