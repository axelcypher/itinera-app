import { decodePolyline, haversineMeters, type LatLng, type TransitPlan } from '@itinera/shared';
import { describe, expect, it } from 'vitest';
import { matchLines, planTransit, transitArea, TRANSIT_ATTRIBUTION } from '../src/transit';

// On the real network data (apps/server/src/transit/tokyo-network.json): ranges and name fragments,
// so a refreshed OpenStreetMap extract does not break them.

const SHIBUYA = { lat: 35.658, lng: 139.7016 };
const ASAKUSA = { lat: 35.7111, lng: 139.7976 };
const TOKYO = { lat: 35.6812, lng: 139.7671 };
const SHINJUKU = { lat: 35.6896, lng: 139.7006 };
const HANEDA_T3 = { lat: 35.544, lng: 139.7687 };
const KAMAKURA = { lat: 35.319, lng: 139.5503 };
const OSAKA = { lat: 34.7025, lng: 135.4959 };

const lineText = (ride: TransitPlan['rides'][number]) => `${ride.lineName} ${ride.lineNameEn ?? ''}`;

function expectSound(plan: TransitPlan, from: LatLng, to: LatLng) {
  expect(plan.network).toBe('tokyo');
  expect(plan.rides.length).toBeGreaterThan(0);
  const points = decodePolyline(plan.polyline);
  expect(haversineMeters(points[0]!, from)).toBeLessThan(20);
  expect(haversineMeters(points[points.length - 1]!, to)).toBeLessThan(20);
  expect(plan.distanceMeters).toBeGreaterThanOrEqual(haversineMeters(from, to) * 0.95);
  const rideMinutes = plan.rides.reduce((sum, ride) => sum + ride.minutes, 0);
  expect(plan.minutes).toBeGreaterThanOrEqual(rideMinutes - plan.rides.length);
  for (const ride of plan.rides) {
    expect(ride.stops).toBeGreaterThan(0);
    expect(ride.fromStation).not.toBe('');
    expect(decodePolyline(ride.polyline).length).toBeGreaterThanOrEqual(2);
    if (ride.color !== null) expect(ride.color).toMatch(/^#[0-9a-f]{6}$/);
  }
}

describe('planTransit', () => {
  it('rides the Ginza Line from Shibuya to Asakusa', () => {
    const plan = planTransit(SHIBUYA, ASAKUSA)!;
    expect(plan).not.toBeNull();
    expectSound(plan, SHIBUYA, ASAKUSA);
    expect(plan.minutes).toBeGreaterThanOrEqual(28);
    expect(plan.minutes).toBeLessThanOrEqual(45);
    expect(plan.rides.length).toBeLessThanOrEqual(2);
    expect(plan.rides.some((ride) => /Ginza|銀座/.test(lineText(ride)))).toBe(true);
  });

  it('goes from Tokyo Station to Shinjuku in a quarter to half an hour', () => {
    const plan = planTransit(TOKYO, SHINJUKU)!;
    expect(plan).not.toBeNull();
    expectSound(plan, TOKYO, SHINJUKU);
    expect(plan.minutes).toBeGreaterThanOrEqual(12);
    expect(plan.minutes).toBeLessThanOrEqual(32);
    expect(plan.rides.some((ride) => /Chuo|Chūō|中央|Marunouchi|丸ノ内/.test(lineText(ride)))).toBe(true);
  });

  it('changes trains from Haneda Airport to Shinjuku', () => {
    const plan = planTransit(HANEDA_T3, SHINJUKU)!;
    expect(plan).not.toBeNull();
    expectSound(plan, HANEDA_T3, SHINJUKU);
    expect(plan.rides.length).toBeGreaterThanOrEqual(2);
    expect(plan.minutes).toBeGreaterThanOrEqual(30);
    expect(plan.minutes).toBeLessThanOrEqual(75);
  });

  it('goes from Kamakura to Tokyo', () => {
    const plan = planTransit(KAMAKURA, TOKYO)!;
    expect(plan).not.toBeNull();
    expectSound(plan, KAMAKURA, TOKYO);
    expect(plan.minutes).toBeGreaterThanOrEqual(45);
    expect(plan.minutes).toBeLessThanOrEqual(100);
  });

  it('goes from Narita Airport into town', () => {
    const narita = { lat: 35.7647, lng: 140.3863 };
    const ueno = { lat: 35.7138, lng: 139.7773 };
    const plan = planTransit(narita, ueno)!;
    expect(plan).not.toBeNull();
    expectSound(plan, narita, ueno);
    expect(plan.minutes).toBeGreaterThanOrEqual(40);
    expect(plan.minutes).toBeLessThanOrEqual(110);
  });

  it('has no plan outside the network', () => {
    expect(planTransit(OSAKA, { lat: 34.6937, lng: 135.5023 })).toBeNull();
    expect(planTransit(OSAKA, TOKYO)).toBeNull();
  });

  it('has no plan where walking is faster', () => {
    expect(planTransit({ lat: 35.6895, lng: 139.6917 }, { lat: 35.6922, lng: 139.6917 })).toBeNull();
  });

  it('has no plan far from any station', () => {
    // Inside the area, but in the hills west of Hachiōji.
    expect(planTransit({ lat: 35.62, lng: 139.05 }, TOKYO)).toBeNull();
  });

  it('answers the same question with an equal, separate plan', () => {
    const first = planTransit(SHIBUYA, ASAKUSA)!;
    first.rides.length = 0;
    expect(planTransit(SHIBUYA, ASAKUSA)!.rides.length).toBeGreaterThan(0);
  });

  it('plans 200 random legs quickly', () => {
    let seed = 42;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const point = () => ({ lat: 35.5 + random() * 0.35, lng: 139.45 + random() * 0.5 });
    planTransit(SHIBUYA, TOKYO); // the network is read and built on first use
    const started = performance.now();
    let plans = 0;
    for (let i = 0; i < 200; i++) if (planTransit(point(), point())) plans++;
    const elapsed = performance.now() - started;
    expect(plans).toBeGreaterThan(100);
    expect(elapsed / 200).toBeLessThan(50);
  });
});

describe('matchLines', () => {
  it('finds the Yamanote Line along its stations', () => {
    const yamanote = [
      [35.6812, 139.7671], // Tokyo
      [35.6918, 139.7709], // Kanda
      [35.6984, 139.7731], // Akihabara
      [35.7075, 139.7748], // Okachimachi
      [35.7138, 139.7773], // Ueno
      [35.7215, 139.7781], // Uguisudani
      [35.7281, 139.7707], // Nippori
      [35.732, 139.7668], // Nishi-Nippori
      [35.7381, 139.7608], // Tabata
      [35.7365, 139.747], // Komagome
      [35.7334, 139.7392], // Sugamo
      [35.7318, 139.7286], // Ōtsuka
      [35.7295, 139.7109], // Ikebukuro
      [35.7212, 139.7066], // Mejiro
      [35.7128, 139.7038], // Takadanobaba
      [35.7012, 139.7], // Shin-Ōkubo
      [35.6896, 139.7006], // Shinjuku
      [35.6831, 139.702], // Yoyogi
      [35.6702, 139.7027], // Harajuku
      [35.658, 139.7016], // Shibuya
    ].map(([lat, lng]) => ({ lat: lat!, lng: lng! }));
    const matches = matchLines(yamanote);
    expect(matches.length).toBeGreaterThan(0);
    expect(`${matches[0]!.lineName} ${matches[0]!.lineNameEn ?? ''}`).toMatch(/Yamanote|山手/);
    expect(matches[0]!.meters).toBeGreaterThan(12_000);
  });

  it('finds nothing outside the network', () => {
    expect(matchLines([OSAKA, { lat: 34.7335, lng: 135.5003 }])).toEqual([]);
  });
});

describe('transitArea', () => {
  it('covers greater Tokyo only', () => {
    expect(transitArea(SHIBUYA)).toBe(true);
    expect(transitArea(KAMAKURA)).toBe(true);
    expect(transitArea({ lat: 35.7647, lng: 140.3863 })).toBe(true); // Narita Airport
    expect(transitArea({ lat: 35.7347, lng: 140.8267 })).toBe(false); // Chōshi, at the far end of Chiba
    expect(transitArea(OSAKA)).toBe(false);
    expect(TRANSIT_ATTRIBUTION).toContain('OpenStreetMap');
  });
});
