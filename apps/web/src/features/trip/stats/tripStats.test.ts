import { describe, expect, it } from 'vitest';
import type { ItemPhoto, RouteSegment, TripStats } from '@itinera/shared';
import { item, place, section, trip as makeTrip } from '../../../test/fixtures';
import { heatCaption, statCards, type StatCard } from './tripStats';

function buildTrip() {
  const day1 = section({ type: 'day', date: '2026-05-01', title: '' });
  const day2 = section({ type: 'day', date: '2026-05-02', title: '' });
  const castle = item(day1.id, { place: place('Castelo', 38.714, -9.134) });
  const alfama = item(day1.id, { place: place('Alfama', 38.712, -9.13) });
  const note = item(day1.id, { type: 'note', place: null, text: 'Pause' });
  const tram = item(day1.id, { place: place('Tram 28', 38.711, -9.14) });
  // The same place on the next day counts once; a stopover hidden on the map keeps its legs off the sums.
  const castleAgain = item(day2.id, { place: place('Castelo', 38.714, -9.134) });
  const doha = item(day2.id, { place: place('Doha', 25.27, 51.6), hiddenOnMap: true });
  day1.items = [castle, alfama, note, tram];
  day2.items = [castleAgain, doha];
  const list = section({ type: 'list' });
  list.items = [item(list.id, { place: place('Sintra', 38.8, -9.39) })];
  return { trip: makeTrip({ sections: [list, day1, day2] }), day1, day2, castle, alfama, tram, castleAgain, doha };
}

const leg = (from: string, to: string, overrides: Partial<RouteSegment> = {}): RouteSegment => ({
  fromItemId: from,
  toItemId: to,
  mode: 'WALK',
  durationSeconds: 600,
  distanceMeters: 800,
  polyline: 'abc',
  estimated: false,
  fallbackMode: null,
  ...overrides,
});

const photo = (itemId: string, n: number): ItemPhoto => ({
  id: `p${n}`,
  itemId,
  assetId: `a${n}`,
  takenAt: '2026-05-01T10:00',
  hidden: n === 3,
});

const STATS: TripStats = {
  heatSource: 'photos',
  heat: [{ lat: 38.714, lng: -9.134, date: '2026-05-01', weight: 3 }],
  photos: {
    total: 250,
    located: 230,
    byDate: [
      { date: '2026-04-30', count: 20 },
      { date: '2026-05-01', count: 180 },
      { date: '2026-05-02', count: 50 },
    ],
  },
  photosError: null,
};

const byId = (cards: StatCard[]) => Object.fromEntries(cards.map((c) => [c.id, c]));
/** Intl writes a no-break space before the currency sign. */
const spaces = (card: StatCard | undefined) => card && JSON.parse(JSON.stringify(card).replace(/\s/g, ' '));

describe('stat cards', () => {
  it('shows what the plan alone supports while photos and legs are missing', () => {
    const { trip } = buildTrip();
    const cards = statCards({ trip, stats: undefined, routes: new Map() });
    expect(cards.map((c) => c.id)).toEqual(['days', 'places']);
    expect(byId(cards).days).toMatchObject({ value: '2', label: 'Reisetage', detail: '1.–2. Mai 2026' });
    // Castelo twice is one place; the list's ideas are not planned; the hidden stopover still is.
    expect(byId(cards).places).toEqual({ id: 'places', value: '4', label: 'geplante Orte' });
  });

  it('counts photos, the busiest day and the most photographed place', () => {
    const { trip, castle, alfama, castleAgain } = buildTrip();
    trip.photos = [photo(castle.id, 1), photo(alfama.id, 2), photo(castleAgain.id, 3), photo(castle.id, 4)];
    const cards = byId(statCards({ trip, stats: STATS, routes: new Map() }));
    expect(cards.places!.detail).toBe('2 mit Fotos · 2 ohne');
    expect(cards.photos).toMatchObject({ value: '250', label: 'Fotos im Album', detail: 'Ø 125 pro Reisetag' });
    expect(cards['busiest-day']).toMatchObject({ value: '180', detail: 'Tag 1 · Fr., 1. Mai' });
    // Hidden photos were taken there all the same; the same place on two days is one place.
    expect(cards['top-place']).toMatchObject({ value: '3', label: 'Fotos am meistfotografierten Ort', detail: 'Castelo' });
  });

  it('leaves the photo cards out for an empty album', () => {
    const { trip } = buildTrip();
    const stats: TripStats = { ...STATS, photos: { total: 0, located: 0, byDate: [] } };
    expect(statCards({ trip, stats, routes: new Map() }).map((c) => c.id)).toEqual(['days', 'places']);
  });

  it('sums the legs of every day by mode, marking estimates, without the hidden stopover', () => {
    const { trip, day1, day2, castle, alfama, tram, castleAgain, doha } = buildTrip();
    const routes = new Map<string, RouteSegment[] | undefined>([
      [
        day1.id,
        [
          leg(castle.id, alfama.id),
          leg(alfama.id, tram.id, {
            mode: 'TRANSIT',
            durationSeconds: 1800,
            distanceMeters: 5000,
            polyline: null,
            estimated: true,
          }),
          // A leg for an order the plan no longer has is not counted.
          leg(castle.id, tram.id, { distanceMeters: 99_000 }),
        ],
      ],
      [day2.id, [leg(castleAgain.id, doha.id, { mode: 'DRIVE', durationSeconds: 99_999, distanceMeters: 6_000_000 })]],
    ]);
    const cards = byId(statCards({ trip, stats: undefined, routes }));
    expect(cards.distance).toEqual({
      id: 'distance',
      value: '5,8 km',
      label: 'Strecke zwischen den Orten',
      detail: 'davon 5 km geschätzt (Luftlinie)',
    });
    expect(cards['travel-time']).toEqual({
      id: 'travel-time',
      value: '40 Min.',
      label: 'unterwegs',
      breakdown: [
        { label: 'ÖPNV', value: 'ca. 30 Min.' },
        { label: 'Zu Fuß', value: '10 Min.' },
      ],
    });
  });

  it('waits for every day’s legs before it sums them', () => {
    const { trip, day1, castle, alfama } = buildTrip();
    const routes = new Map([[day1.id, [leg(castle.id, alfama.id)]]]);
    expect(statCards({ trip, stats: undefined, routes }).map((c) => c.id)).not.toContain('distance');
  });

  it('puts the expenses against the budget', () => {
    const { trip } = buildTrip();
    trip.budget = 1000;
    trip.expenses = [
      { id: 'e1', title: 'Essen', amount: 120.5, category: 'food', date: null, itemId: null, notes: '', createdAt: '' },
    ];
    trip.reservations = [
      {
        id: 'r1',
        type: 'lodging',
        title: 'Hotel',
        confirmationCode: '',
        startAt: null,
        endAt: null,
        place: null,
        details: {},
        cost: 129.5,
        notes: '',
        createdAt: '',
      },
    ];
    expect(spaces(byId(statCards({ trip, stats: undefined, routes: new Map() })).budget)).toEqual({
      id: 'budget',
      value: '250 €',
      label: 'Ausgaben',
      detail: '25 % von 1.000 € Budget',
    });
    trip.budget = 200;
    expect(spaces(byId(statCards({ trip, stats: undefined, routes: new Map() })).budget).detail).toBe('50 € über dem Budget');
  });
});

describe('heat caption', () => {
  it('says where the heat comes from and why photos are missing', () => {
    expect(heatCaption(STATS)).toBe('Heatmap aus 230 Fotos mit Standort');
    expect(heatCaption({ ...STATS, heatSource: 'places', photos: null, photosError: 'Immich ist nicht erreichbar' })).toBe(
      'Heatmap aus geplanten Orten – Immich ist nicht erreichbar',
    );
    expect(heatCaption({ heatSource: 'places', heat: [], photos: null, photosError: null })).toBe(
      'Noch keine Orte für die Heatmap',
    );
  });
});
