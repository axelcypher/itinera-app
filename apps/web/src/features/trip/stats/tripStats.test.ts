import { describe, expect, it } from 'vitest';
import {
  tripStages,
  type Expense,
  type ItemPhoto,
  type PlaceSnapshot,
  type Reservation,
  type RouteSegment,
  type SectionRoute,
  type TripStats,
} from '@itinera/shared';
import { item, place, section, trip as makeTrip } from '../../../test/fixtures';
import { heatCaption, statCards, tripHeat, type StatCard } from './tripStats';

function buildTrip() {
  const day1 = section({ type: 'day', date: '2026-05-01', title: '' });
  const day2 = section({ type: 'day', date: '2026-05-02', title: '' });
  const castle = item(day1.id, { place: place('Castelo', 38.714, -9.134) });
  const alfama = item(day1.id, { place: place('Alfama', 38.712, -9.13) });
  const note = item(day1.id, { type: 'note', place: null, text: 'Pause' });
  const tram = item(day1.id, { place: place('Tram 28', 38.711, -9.14) });
  const funchal = item(day1.id, { place: place('Funchal', 32.65, -16.91) });
  // The same place on the next day counts once; a stopover hidden on the map keeps its legs off the sums.
  const castleAgain = item(day2.id, { place: place('Castelo', 38.714, -9.134) });
  const doha = item(day2.id, { place: place('Doha', 25.27, 51.6), hiddenOnMap: true });
  day1.items = [castle, alfama, note, tram, funchal];
  day2.items = [castleAgain, doha];
  const list = section({ type: 'list' });
  list.items = [item(list.id, { place: place('Sintra', 38.8, -9.39) })];
  return { trip: makeTrip({ sections: [list, day1, day2] }), day1, day2, castle, alfama, tram, funchal, castleAgain, doha };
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
  manual: false,
  track: null,
  transit: null,
  lineChoice: null,
  ...overrides,
});

const route = (segments: RouteSegment[], lodgingLegs: Partial<Pick<SectionRoute, 'start' | 'end'>> = {}): SectionRoute => ({
  sectionId: '',
  mode: 'WALK',
  segments,
  start: null,
  end: null,
  ...lodgingLegs,
});

const lodging = (id: string, startAt: string, endAt: string, at: PlaceSnapshot): Reservation => ({
  id,
  type: 'lodging',
  title: '',
  confirmationCode: '',
  startAt,
  endAt,
  place: at,
  details: {},
  cost: null,
  costSplit: null,
  notes: '',
  createdAt: '',
});

const photo = (itemId: string, n: number): ItemPhoto => ({
  id: `p${n}`,
  itemId,
  assetId: `a${n}`,
  takenAt: '2026-05-01T10:00',
  hidden: n === 3,
});

const STATS: TripStats = {
  photos: {
    heat: [{ lat: 38.714, lng: -9.134, date: '2026-05-01', weight: 3 }],
    // 10 undated photos and the day of the flight out, before the trip.
    total: 540,
    located: 230,
    byDate: [
      { date: '2026-04-30', count: 300 },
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
    expect(cards.map((c) => c.id)).toEqual(['days', 'places', 'highlights']);
    expect(byId(cards).days).toMatchObject({ value: '2', label: 'Reisetage', detail: '1.–2. Mai 2026' });
    // Castelo twice is one place; the list's ideas are not planned; the hidden stopover still is.
    expect(byId(cards).places).toEqual({ id: 'places', value: '5', label: 'geplante Orte' });
    // The highlights are a figure of their own, also at none.
    expect(byId(cards).highlights).toEqual({
      id: 'highlights',
      value: '0',
      label: 'Highlights',
      detail: 'Im Menü eines Ortes als Highlight markieren',
    });
  });

  it('leaves transit stations out of the planned places and the most photographed one, and names the highlights', () => {
    const { trip, day1, castle, tram } = buildTrip();
    day1.items = day1.items.map((i) =>
      i.id === tram.id
        ? { ...i, placeKind: 'transit' as const }
        : i.id === castle.id
          ? { ...i, placeKind: 'highlight' as const }
          : i,
    );
    trip.photos = [photo(tram.id, 1), photo(tram.id, 2), photo(castle.id, 3)];
    const cards = byId(statCards({ trip, stats: STATS, routes: new Map() }));
    expect(cards.places).toEqual({ id: 'places', value: '4', label: 'geplante Orte', detail: '1 mit Fotos · 3 ohne' });
    // Castelo twice is one highlight.
    expect(cards.highlights).toEqual({ id: 'highlights', value: '1', label: 'Highlight', detail: 'Castelo' });
    // The tram stop has more photos, but was only passed through.
    expect(cards['top-place']).toMatchObject({ value: '1', detail: 'Castelo' });
  });

  it('counts photos, the busiest day and the most photographed place; the averages only for the trip’s days', () => {
    const { trip, castle, alfama, castleAgain } = buildTrip();
    trip.photos = [photo(castle.id, 1), photo(alfama.id, 2), photo(castleAgain.id, 3), photo(castle.id, 4)];
    const cards = byId(statCards({ trip, stats: STATS, routes: new Map() }));
    expect(cards.places!.detail).toBe('2 mit Fotos · 3 ohne');
    expect(cards.photos).toMatchObject({ value: '540', label: 'Fotos im Album', detail: 'Ø 115 pro Reisetag' });
    expect(cards['busiest-day']).toMatchObject({ value: '180', detail: 'Tag 1 · Fr., 1. Mai' });
    // Hidden photos were taken there all the same; the same place on two days is one place.
    expect(cards['top-place']).toMatchObject({ value: '3', label: 'Fotos am meistfotografierten Ort', detail: 'Castelo' });
  });

  it('leaves the photo cards out for an empty album', () => {
    const { trip } = buildTrip();
    const stats: TripStats = { ...STATS, photos: { heat: [], total: 0, located: 0, byDate: [] } };
    expect(statCards({ trip, stats, routes: new Map() }).map((c) => c.id)).toEqual(['days', 'places', 'highlights']);
  });

  const dayLegs = (ids: ReturnType<typeof buildTrip>, last: Partial<RouteSegment>) =>
    new Map<string, SectionRoute | undefined>([
      [
        ids.day1.id,
        route([
          leg(ids.castle.id, ids.alfama.id),
          // Google found no transit connection: the car route stands in.
          leg(ids.alfama.id, ids.tram.id, { mode: 'TRANSIT', durationSeconds: 900, distanceMeters: 4000, fallbackMode: 'DRIVE' }),
          // Walking to Madeira: a straight-line estimate.
          leg(ids.tram.id, ids.funchal.id, {
            durationSeconds: 720_000,
            distanceMeters: 960_000,
            polyline: null,
            estimated: true,
            ...last,
          }),
          // A leg for an order the plan no longer has is not counted.
          leg(ids.castle.id, ids.tram.id, { distanceMeters: 99_000 }),
        ]),
      ],
      [
        ids.day2.id,
        route([leg(ids.castleAgain.id, ids.doha.id, { mode: 'DRIVE', durationSeconds: 99_999, distanceMeters: 6_000_000 })]),
      ],
    ]);

  it('sums the routed legs of every day by mode, without estimates or the hidden stopover', () => {
    const ids = buildTrip();
    const cards = byId(statCards({ trip: ids.trip, stats: undefined, routes: dayLegs(ids, {}) }));
    expect(cards.distance).toEqual({
      id: 'distance',
      value: 'ca. 4,8 km',
      label: 'Entfernung zwischen den Orten',
      detail: '1 Strecke ohne Route nicht mitgezählt',
    });
    expect(cards['travel-time']).toEqual({
      id: 'travel-time',
      value: 'ca. 25 Min.',
      label: 'unterwegs',
      detail: '1 Strecke ohne Route nicht mitgezählt',
      breakdown: [
        { label: 'ÖPNV', value: 'ca. 15 Min.' },
        { label: 'Zu Fuß', value: '10 Min.' },
      ],
    });
  });

  it('counts a duration entered by hand as it is, but not its estimated distance', () => {
    const ids = buildTrip();
    const routes = dayLegs(ids, { durationSeconds: 3600, manual: true } as Partial<RouteSegment>);
    const cards = byId(statCards({ trip: ids.trip, stats: undefined, routes }));
    expect(cards.distance).toMatchObject({ value: 'ca. 4,8 km', detail: '1 Strecke ohne Route nicht mitgezählt' });
    expect(cards['travel-time']).toEqual({
      id: 'travel-time',
      value: 'ca. 1 Std. 25 Min.',
      label: 'unterwegs',
      detail: undefined,
      breakdown: [
        { label: 'Zu Fuß', value: '1 Std. 10 Min.' },
        { label: 'ÖPNV', value: 'ca. 15 Min.' },
      ],
    });
  });

  it('says that legs were left out when none of them has a route', () => {
    const { trip, day1, day2, castle, alfama } = buildTrip();
    day1.items = day1.items.slice(0, 2);
    day2.items = [];
    const routes = new Map([[day1.id, route([leg(castle.id, alfama.id, { estimated: true, polyline: null })])]]);
    const cards = byId(statCards({ trip, stats: undefined, routes }));
    const note = '1 Strecke ohne Route nicht mitgezählt';
    expect(cards.distance).toMatchObject({ value: '–', detail: note });
    expect(cards['travel-time']).toMatchObject({ value: '–', detail: note, breakdown: [] });
  });

  it('shows no travel cards for days without two places', () => {
    const { trip, day1, day2 } = buildTrip();
    day1.items = day1.items.slice(0, 1);
    day2.items = [];
    expect(statCards({ trip, stats: undefined, routes: new Map() }).map((c) => c.id)).toEqual(['days', 'places', 'highlights']);
  });

  it('waits for every day’s legs before it sums them', () => {
    const { trip, day1, castle, alfama } = buildTrip();
    const routes = new Map([[day1.id, route([leg(castle.id, alfama.id)])]]);
    expect(statCards({ trip, stats: undefined, routes }).map((c) => c.id)).not.toContain('distance');
  });

  it('counts a stage’s days only: its places, its legs with those to and from the lodging, its photos', () => {
    const { trip, day1, day2, castle, alfama, castleAgain } = buildTrip();
    day1.items = [castle, alfama];
    day2.items = [castleAgain, item(day2.id, { place: place('Belém', 38.69, -9.21) })];
    const [, belem] = day2.items;
    day2.stageTitle = 'Belém';
    trip.reservations = [lodging('hotel', '2026-04-30T15:00', '2026-05-03T11:00', place('Hotel', 38.7105, -9.1376))];
    // The first day's legs would be waited for if they counted: they are not there, and need not be.
    const routes = new Map([
      [
        day2.id,
        route([leg(castleAgain.id, belem!.id, { distanceMeters: 7000, durationSeconds: 1200, mode: 'DRIVE' })], {
          start: { ...leg('', ''), from: { type: 'lodging', id: 'hotel' }, to: { type: 'place', id: castleAgain.id } },
          end: {
            ...leg('', ''),
            from: { type: 'place', id: belem!.id },
            to: { type: 'lodging', id: 'hotel' },
            distanceMeters: 7200,
          },
        }),
      ],
    ]);
    trip.photos = [photo(castle.id, 1), photo(belem!.id, 2)];
    const [stage] = tripStages(trip.sections);
    const cards = byId(statCards({ trip, stats: STATS, routes, stage }));
    expect(cards.days).toMatchObject({ value: '1', label: 'Reisetag', detail: 'Etappe Belém · 2. Mai 2026' });
    expect(cards.places).toMatchObject({ value: '2', detail: '1 mit Fotos · 1 ohne' });
    expect(cards.distance).toMatchObject({ value: '15 km' });
    expect(cards['travel-time']).toMatchObject({ value: '40 Min.' });
    // The photos taken on its days, not the album's.
    expect(cards.photos).toMatchObject({ value: '50', label: 'Fotos in dieser Etappe', detail: 'Ø 50 pro Reisetag' });
    expect(cards['busiest-day']).toMatchObject({ value: '50', detail: 'Tag 2 · Sa., 2. Mai' });
    expect(cards['top-place']).toMatchObject({ detail: 'Belém' });
  });

  it('counts a stage’s expenses by their date and a lodging per night, without the budget, saying how', () => {
    const { trip, day2 } = buildTrip();
    day2.stageTitle = 'Belém';
    trip.budget = 1000;
    const expense = (id: string, amount: number, date: string | null): Expense => ({
      id,
      title: id,
      amount,
      category: 'other',
      date,
      itemId: null,
      split: null,
      notes: '',
      createdAt: '',
    });
    trip.expenses = [expense('Fado', 40, '2026-05-02'), expense('Tram', 3, '2026-05-01')];
    // Two nights (1 and 2 May) at 100 € each: the stage's one night counts.
    trip.reservations = [{ ...lodging('hotel', '2026-05-01T15:00', '2026-05-03T11:00', place('Hotel')), cost: 200 }];
    const [stage] = tripStages(trip.sections);
    const budget = () => spaces(byId(statCards({ trip, stats: undefined, routes: new Map(), stage })).budget);
    expect(budget()).toEqual({
      id: 'budget',
      value: '140 €',
      label: 'Ausgaben in dieser Etappe',
      detail: 'nach Datum, Unterkünfte je Nacht',
    });
    // Undated, and dated before the trip (a deposit in April): said so.
    trip.expenses.push(expense('SIM', 10, null), expense('Anzahlung', 50, '2026-04-02'));
    expect(budget()).toMatchObject({
      value: '140 €',
      detail: 'nach Datum, Unterkünfte je Nacht · nicht mitgezählt: 1 ohne Datum, 1 außerhalb der Reise datiert',
    });
  });

  it('splits a lodging’s cost to the cent over its nights, and names nights outside the trip', () => {
    const { trip, day1, day2 } = buildTrip();
    day1.stageTitle = 'Alfama';
    day2.stageTitle = 'Belém';
    // Three nights for 100 €, the first one (30 April) before the trip.
    trip.reservations = [{ ...lodging('hotel', '2026-04-30T15:00', '2026-05-03T11:00', place('Hotel')), cost: 100 }];
    const [alfama, belem] = tripStages(trip.sections);
    const budget = (stage: typeof alfama) => spaces(byId(statCards({ trip, stats: undefined, routes: new Map(), stage })).budget);
    const note = 'nach Datum, Unterkünfte je Nacht · nicht mitgezählt: 1 außerhalb der Reise datiert';
    expect(budget(alfama)).toMatchObject({ value: '33,33 €', detail: note });
    // The remaining cent goes to the last night: with the night before the trip, the shares add up to 100 €.
    expect(budget(belem)).toMatchObject({ value: '33,34 €', detail: note });
  });

  it('counts the legs to and from the lodgings, but not one to a hidden place, and waits for them too', () => {
    const { trip, day1, day2, castle, alfama, castleAgain, doha } = buildTrip();
    day1.items = [castle, alfama];
    trip.reservations = [lodging('hotel', '2026-04-30T15:00', '2026-05-03T11:00', place('Hotel', 38.7105, -9.1376))];
    const fromHotel = { from: { type: 'lodging' as const, id: 'hotel' }, to: { type: 'place' as const, id: castle.id } };
    const toHotel = { from: { type: 'place' as const, id: alfama.id }, to: { type: 'lodging' as const, id: 'hotel' } };
    const routes = new Map([
      [
        day1.id,
        route([leg(castle.id, alfama.id)], {
          start: { ...leg('', ''), ...fromHotel, durationSeconds: 300, distanceMeters: 400, mode: 'TRANSIT' },
          end: { ...leg('', ''), ...toHotel },
        }),
      ],
    ]);
    // A single place on the second day still has legs from and to the hotel: nothing is summed until they are there.
    day2.items = [castleAgain];
    expect(byId(statCards({ trip, stats: undefined, routes })).distance).toBeUndefined();

    // From Doha, hidden on the map, back to the hotel is left out like any leg to it.
    day2.items = [castleAgain, doha];
    routes.set(
      day2.id,
      route([leg(castleAgain.id, doha.id, { distanceMeters: 6e6 })], {
        start: {
          ...leg('', ''),
          from: { type: 'lodging', id: 'hotel' },
          to: { type: 'place', id: castleAgain.id },
          distanceMeters: 1000,
        },
        end: { ...leg('', ''), from: { type: 'place', id: doha.id }, to: { type: 'lodging', id: 'hotel' }, distanceMeters: 9e6 },
      }),
    );
    const cards = byId(statCards({ trip, stats: undefined, routes }));
    expect(cards.distance).toMatchObject({ value: '3 km' });
    expect(cards['travel-time']).toMatchObject({
      value: '35 Min.',
      breakdown: [
        { label: 'Zu Fuß', value: '30 Min.' },
        { label: 'ÖPNV', value: '5 Min.' },
      ],
    });
  });

  it('puts the expenses against the budget', () => {
    const { trip } = buildTrip();
    trip.budget = 1000;
    trip.expenses = [
      {
        id: 'e1',
        title: 'Essen',
        amount: 120.5,
        category: 'food',
        date: null,
        itemId: null,
        split: null,
        notes: '',
        createdAt: '',
      },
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
        costSplit: null,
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

describe('heat', () => {
  it('comes from the located photos, else from the days’ places', () => {
    const { trip } = buildTrip();
    expect(tripHeat(trip.sections, STATS)).toEqual({ source: 'photos', cells: STATS.photos!.heat });
    const places = tripHeat(trip.sections, { photos: { ...STATS.photos!, heat: [] }, photosError: null });
    expect(places.source).toBe('places');
    // Castelo on both days, Alfama, Tram 28 and Funchal; not Sintra from the list, not the hidden stopover.
    expect(places.cells).toHaveLength(5);
    expect(tripHeat(trip.sections, undefined).source).toBe('places');
  });

  it('says what it shows, for all days or the one on the map, and why photos or the heatmap are missing', () => {
    const base = { source: 'photos' as const, dayFiltered: false, photosError: null, failed: false };
    const points = [{ weight: 200 }, { weight: 30 }];
    expect(heatCaption({ ...base, points })).toBe('Heatmap aus 230 Fotos mit Standort');
    expect(heatCaption({ ...base, points: [{ weight: 12 }], dayFiltered: true })).toBe(
      'Heatmap aus 12 Fotos mit Standort an diesem Tag',
    );
    expect(heatCaption({ ...base, points: [], dayFiltered: true })).toBe('Keine Fotos mit Standort an diesem Tag');
    expect(heatCaption({ ...base, source: 'places', points, photosError: 'Immich ist nicht erreichbar' })).toBe(
      'Heatmap aus geplanten Orten – Immich ist nicht erreichbar',
    );
    expect(heatCaption({ ...base, source: 'places', points: [] })).toBe('Noch keine Orte für die Heatmap');
    expect(heatCaption({ ...base, source: 'places', points: [], dayFiltered: true })).toBe('Keine geplanten Orte an diesem Tag');
    expect(heatCaption({ ...base, points, failed: true })).toBe('Die Heatmap konnte nicht geladen werden');
  });
});
