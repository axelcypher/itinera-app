import { decodePolyline, haversineMeters, type LatLng, type TransitPlan } from '@itinera/shared';
import { describe, expect, it } from 'vitest';
import { linesNear, matchLines, planTransit, transitArea, transitLine, TRANSIT_ATTRIBUTION } from '../src/transit';

// On the real network data (apps/server/src/transit/japan-network.json): ranges and name fragments,
// so a refreshed OpenStreetMap extract does not break them.

const SHIBUYA = { lat: 35.658, lng: 139.7016 };
const ASAKUSA = { lat: 35.7111, lng: 139.7976 };
const TOKYO = { lat: 35.6812, lng: 139.7671 };
const SHINJUKU = { lat: 35.6896, lng: 139.7006 };
const HANEDA_T3 = { lat: 35.544, lng: 139.7687 };
const KAMAKURA = { lat: 35.319, lng: 139.5503 };
const OSAKA = { lat: 34.7025, lng: 135.4959 };
const KYOTO = { lat: 34.9858, lng: 135.7588 };
const SHIN_OSAKA = { lat: 34.7334, lng: 135.5002 };
const NAMBA = { lat: 34.6646, lng: 135.5011 };
const UMEDA = { lat: 34.7025, lng: 135.4983 };
const KANSAI_AIRPORT = { lat: 34.4326, lng: 135.2441 };
const SENDAI = { lat: 38.2601, lng: 140.8821 };
const SAPPORO = { lat: 43.0686, lng: 141.3508 };
const KENROKUEN = { lat: 36.5621, lng: 136.6626 };
const SHIN_HAKODATE = { lat: 41.9049, lng: 140.6488 };
const KAGOSHIMA = { lat: 31.5838, lng: 130.5414 };
const shinkansen = (text: string) => /Shinkansen|新幹線/.test(text);

const lineText = (ride: TransitPlan['rides'][number]) => `${ride.lineName} ${ride.lineNameEn ?? ''}`;

function expectSound(plan: TransitPlan, from: LatLng, to: LatLng) {
  expect(plan.network).toBe('japan');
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

  it('takes the Shinkansen from Tokyo to Kyoto', () => {
    const plan = planTransit(TOKYO, KYOTO)!;
    expect(plan).not.toBeNull();
    expectSound(plan, TOKYO, KYOTO);
    expect(plan.rides.some((ride) => /新幹線|Shinkansen/.test(lineText(ride)))).toBe(true);
    expect(plan.minutes).toBeGreaterThanOrEqual(125);
    expect(plan.minutes).toBeLessThanOrEqual(185);
  });

  it('rides the Nozomi from Tokyo to Shin-Osaka in about two and a half hours', () => {
    const plan = planTransit(TOKYO, SHIN_OSAKA)!;
    expect(plan).not.toBeNull();
    const shinkansen = plan.rides.find((ride) => /新幹線|Shinkansen/.test(lineText(ride)))!;
    expect(shinkansen.minutes).toBeGreaterThanOrEqual(135);
    expect(shinkansen.minutes).toBeLessThanOrEqual(165);
  });

  it('goes north on the Tōhoku Shinkansen to Sendai', () => {
    const plan = planTransit(TOKYO, SENDAI)!;
    expect(plan).not.toBeNull();
    expectSound(plan, TOKYO, SENDAI);
    expect(plan.minutes).toBeGreaterThanOrEqual(80);
    expect(plan.minutes).toBeLessThanOrEqual(140);
  });

  it('goes from Kyoto to Osaka in half an hour or so', () => {
    const plan = planTransit(KYOTO, OSAKA)!;
    expect(plan).not.toBeNull();
    expectSound(plan, KYOTO, OSAKA);
    expect(plan.minutes).toBeGreaterThanOrEqual(25);
    expect(plan.minutes).toBeLessThanOrEqual(55);
  });

  it('rides the Midōsuji Line from Namba to Umeda', () => {
    const plan = planTransit(NAMBA, UMEDA)!;
    expect(plan).not.toBeNull();
    expectSound(plan, NAMBA, UMEDA);
    expect(plan.rides.some((ride) => /御堂筋|Midosuji|Midōsuji/.test(lineText(ride)))).toBe(true);
    expect(plan.minutes).toBeLessThanOrEqual(25);
  });

  it('goes from Kansai Airport into Osaka', () => {
    const plan = planTransit(KANSAI_AIRPORT, NAMBA)!;
    expect(plan).not.toBeNull();
    expectSound(plan, KANSAI_AIRPORT, NAMBA);
    expect(plan.minutes).toBeGreaterThanOrEqual(35);
    expect(plan.minutes).toBeLessThanOrEqual(80);
  });

  it('rides the Ōedo Line at subway speed', () => {
    // Its route "Oedo Line (Hikarigaoka → Tochōmae)" once read as a Shinkansen ひかり: 8 min more to
    // board and 2 min more per stop.
    const tochomae = { lat: 35.6906, lng: 139.6922 };
    const roppongi = { lat: 35.6628, lng: 139.7314 };
    const plan = planTransit(tochomae, roppongi)!;
    expect(plan).not.toBeNull();
    const oedo = plan.rides.find((ride) => /大江戸|Ōedo|Oedo/.test(lineText(ride)));
    expect(oedo).toBeDefined();
    expect(oedo!.minutes).toBeLessThanOrEqual(16);
    expect(plan.minutes).toBeLessThanOrEqual(30);
  });

  it('reaches a place beyond walking distance of a Shinkansen station by local transport, estimated', () => {
    const plan = planTransit(TOKYO, KENROKUEN)!;
    expect(plan).not.toBeNull();
    expect(plan.rides.some((ride) => shinkansen(`${ride.lineName} ${ride.lineNameEn}`))).toBe(true);
    // Kenroku-en lies about 2 km from Kanazawa station: by bus or taxi, not on foot.
    expect(plan.localMeters).toBeGreaterThan(1500);
    expect(plan.localMeters).toBeLessThan(4000);
  });

  it('takes no longer from a little further away: walking near, bus or taxi beyond', () => {
    // East of Kanazawa station, 1.4 and 1.6 km out.
    const station = { lat: 36.578, lng: 136.6476 };
    const at = (meters: number) => ({
      lat: station.lat,
      lng: station.lng + meters / (111_320 * Math.cos((station.lat * Math.PI) / 180)),
    });
    const near = planTransit(TOKYO, at(1400))!;
    const far = planTransit(TOKYO, at(1600))!;
    expect(far.minutes).toBeGreaterThanOrEqual(near.minutes);
    expect(far.minutes - near.minutes).toBeLessThanOrEqual(2);
    // Beyond a few hundred metres the bus or taxi is faster; right by the station one walks.
    expect(near.localMeters).toBeGreaterThan(0);
    expect(planTransit(TOKYO, at(250))!.localMeters).toBe(0);
  });

  it('crosses Japan by Shinkansen, beyond the 1000 km of a flight estimate', () => {
    const plan = planTransit(SHIN_HAKODATE, KAGOSHIMA)!;
    expect(plan).not.toBeNull();
    expect(haversineMeters(SHIN_HAKODATE, KAGOSHIMA)).toBeGreaterThan(1_000_000);
    expect(plan.minutes).toBeGreaterThan(9 * 60);
    expect(plan.minutes).toBeLessThan(16 * 60);
  });

  it('has no plan outside the network', () => {
    // Sapporo: no Shinkansen yet, no network.
    expect(planTransit(SAPPORO, { lat: 43.0621, lng: 141.3544 })).toBeNull();
    expect(planTransit(SAPPORO, TOKYO)).toBeNull();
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
    // Within Tokyo, within Kansai, and between the two.
    const tokyo = () => ({ lat: 35.5 + random() * 0.35, lng: 139.45 + random() * 0.5 });
    const kansai = () => ({ lat: 34.6 + random() * 0.4, lng: 135.4 + random() * 0.4 });
    const point = (i: number) => (i % 3 === 0 ? tokyo() : i % 3 === 1 ? kansai() : random() < 0.5 ? tokyo() : kansai());
    planTransit(SHIBUYA, TOKYO); // the network is read and built on first use
    const started = performance.now();
    let plans = 0;
    for (let i = 0; i < 200; i++) if (planTransit(point(i), point(i))) plans++;
    const elapsed = performance.now() - started;
    expect(plans).toBeGreaterThan(50);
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

  it('follows a recorded Shinkansen ride all the way, at Shinkansen speed only', () => {
    const ride = planTransit(TOKYO, KYOTO)!.rides.find((r) => shinkansen(`${r.lineName} ${r.lineNameEn}`))!;
    const points = decodePolyline(ride.polyline);
    const fast = matchLines(points, 220);
    expect(fast[0]!.lineId).toBe(ride.lineId);
    expect(fast[0]!.meters).toBeGreaterThan(300_000);
    // As slow as a local train: outside Tokyo and Kansai no line but the Shinkansen is known, so
    // nothing there is matched (only the stretches inside the two areas may be).
    const slow = matchLines(points, 60);
    const slowMeters = slow.reduce((sum, line) => sum + line.meters, 0);
    expect(slowMeters).toBeLessThan(150_000);
  });

  it('finds nothing outside the network', () => {
    expect(matchLines([SAPPORO, { lat: 43.0621, lng: 141.3544 }])).toEqual([]);
  });
});

describe('transitArea', () => {
  it('covers greater Tokyo, Kansai and the Shinkansen stations', () => {
    expect(transitArea(SHIBUYA)).toBe(true);
    expect(transitArea(KAMAKURA)).toBe(true);
    expect(transitArea({ lat: 35.7647, lng: 140.3863 })).toBe(true); // Narita Airport
    expect(transitArea({ lat: 35.7347, lng: 140.8267 })).toBe(false); // Chōshi, at the far end of Chiba
    expect(transitArea(OSAKA)).toBe(true);
    expect(transitArea(KANSAI_AIRPORT)).toBe(true);
    expect(transitArea(SENDAI)).toBe(true); // a Shinkansen station
    expect(transitArea({ lat: 38.32, lng: 140.88 })).toBe(false); // 7 km north of it
    expect(transitArea(SAPPORO)).toBe(false);
    expect(TRANSIT_ATTRIBUTION).toContain('OpenStreetMap');
  });
});

describe('linesNear', () => {
  it('names the lines stopping near a point', () => {
    const lines = [...linesNear(NAMBA, 500)].map((id) => transitLine(id)!);
    expect(lines.some((line) => line.ref === 'M' && /Midosuji|Midōsuji|御堂筋/.test(`${line.name} ${line.nameEn}`))).toBe(true);
    expect(lines.every((line) => !/Tokyo|東京/.test(`${line.operator}`))).toBe(true);
  });
});
