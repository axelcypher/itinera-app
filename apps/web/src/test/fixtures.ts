import {
  NO_FOOD_RATING,
  NO_LODGING_LEG_CHOICE,
  type Item,
  type PlaceSnapshot,
  type Reservation,
  type Section,
  type TripDetail,
} from '@itinera/shared';

let counter = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

export const place = (name: string, lat = 38.7, lng = -9.1): PlaceSnapshot => ({
  placeId: `mock_${name.toLowerCase().replace(/\W/g, '_')}`,
  name,
  address: `${name}, Lissabon`,
  lat,
  lng,
  rating: 4.5,
  ratingCount: 1200,
  photoName: null,
  category: 'Sehenswürdigkeit',
  googleMapsUri: null,
});

export const item = (sectionId: string, overrides: Partial<Item> = {}): Item => ({
  id: uuid(),
  sectionId,
  type: 'place',
  position: 0,
  text: '',
  notes: '',
  startTime: null,
  endTime: null,
  checked: false,
  place: place('Ort'),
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
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

export const section = (overrides: Partial<Section> = {}): Section => ({
  id: uuid(),
  type: 'list',
  title: 'Orte zum Besuchen',
  subtitle: '',
  date: null,
  stageTitle: null,
  color: null,
  stageScheme: null,
  position: 0,
  travelMode: 'DRIVE',
  items: [],
  startLeg: NO_LODGING_LEG_CHOICE,
  endLeg: NO_LODGING_LEG_CHOICE,
  ...overrides,
});

export function trip(overrides: Partial<TripDetail> = {}): TripDetail {
  return {
    id: uuid(),
    title: 'Reise nach Lissabon',
    destination: { name: 'Lissabon', placeId: 'mock_lisbon_city', lat: 38.72, lng: -9.14 },
    startDate: '2026-05-01',
    endDate: '2026-05-02',
    timeZone: 'Europe/Lisbon',
    calendarFeedActive: false,
    publicShare: null,
    photoAlbumId: null,
    photos: [],
    notes: '',
    cover: null,
    budget: null,
    currency: 'EUR',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    sections: [],
    reservations: [],
    tracks: [],
    legLines: [],
    dayMetrics: [],
    expenses: [],
    attachments: [],
    ...overrides,
  };
}

export const reservation = (overrides: Partial<Reservation> = {}): Reservation => ({
  id: 'r',
  type: 'other',
  title: '',
  confirmationCode: '',
  startAt: null,
  endAt: null,
  place: null,
  details: {},
  cost: null,
  costSplit: null,
  notes: '',
  createdAt: '',
  ...overrides,
});
