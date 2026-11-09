import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, type TripWeather } from '@itinera/shared';
import { TripStore } from '../src/trips/store';
import { OpenMeteoWeather, WeatherError, type DailyWeather, type WeatherProvider } from '../src/weather/provider';
import { WeatherService } from '../src/weather/service';
import { Client, createTestApp, type TestApp } from './helpers';

/** Answers every day asked for, warmer the farther south, and records each request. */
function fakeWeather() {
  const calls: { lat: number; from: string; to: string; source: string }[] = [];
  let failing = false;
  const provider: WeatherProvider = {
    async daily(spot, from, to, source) {
      calls.push({ lat: Math.round(spot.lat * 10) / 10, from, to, source });
      if (failing) throw new WeatherError('Der Wetterdienst ist gerade nicht erreichbar');
      const days: DailyWeather[] = [];
      for (let date = from; date <= to; date = addDays(date, 1)) {
        days.push({
          date,
          code: 1,
          tempMax: 50 - spot.lat,
          tempMin: 40 - spot.lat,
          precipitation: 0.4,
          sunshineHours: 9.5,
          windMax: 12,
        });
      }
      return days;
    },
  };
  return { provider, calls, fail: (value: boolean) => (failing = value) };
}

const silent = { warn: vi.fn() } as never;

describe('weather of past trip days', () => {
  let t: TestApp;
  let client: Client;
  let weather: ReturnType<typeof fakeWeather>;
  beforeEach(async () => {
    weather = fakeWeather();
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' }, undefined, undefined, { weather: weather.provider });
    client = await new Client(t.app).register();
  });
  afterEach(() => t.close());

  const get = async (tripId: string) => {
    const response = await client.get(`/api/trips/${tripId}/weather`);
    expect(response.statusCode).toBe(200);
    return response.json() as TripWeather;
  };
  const service = (provider: WeatherProvider | null = weather.provider) =>
    new WeatherService(t.db, new TripStore(t.db), provider, silent);

  it('fetches the days once, keeps them, and fetches a day again only when its spot moves', async () => {
    // 1 to 3 May 2026, long over: all three days from the record, at the destination (no places yet).
    const trip = await client.createTrip();
    const first = await get(trip.id);
    expect(first.days.map((d) => d.date)).toEqual(['2026-05-01', '2026-05-02', '2026-05-03']);
    expect(first.days[0]).toMatchObject({ code: 1, precipitation: 0.4, sunshineHours: 9.5, source: 'archive' });
    expect(first).toMatchObject({ missing: 0, error: null });
    expect(weather.calls).toEqual([{ lat: 38.7, from: '2026-05-01', to: '2026-05-03', source: 'archive' }]);

    // Kept: a second look asks nobody.
    await get(trip.id);
    expect(weather.calls).toHaveLength(1);

    // The second day moves to Porto (some 275 km north): only that day is fetched again.
    const day2 = trip.sections.filter((s) => s.type === 'day')[1]!;
    await client.post(`/api/trips/${trip.id}/sections/${day2.id}/items`, { type: 'place', placeId: 'mock_porto_city' });
    const moved = await get(trip.id);
    expect(weather.calls).toHaveLength(2);
    expect(weather.calls[1]).toMatchObject({ from: '2026-05-02', to: '2026-05-02', source: 'archive' });
    expect(moved.days[1]!.lat).toBeGreaterThan(41);
    expect(moved.days[1]!.tempMax).toBeLessThan(moved.days[0]!.tempMax);
  });

  it('says why days are missing when the service fails, and fills them on the next look', async () => {
    const trip = await client.createTrip();
    weather.fail(true);
    expect(await get(trip.id)).toMatchObject({ days: [], missing: 3, error: 'Der Wetterdienst ist gerade nicht erreichbar' });
    weather.fail(false);
    expect(await get(trip.id)).toMatchObject({ missing: 0, error: null });
  });

  it('shows only the trip’s own dates, drops the others with housekeeping, and stays private', async () => {
    const trip = await client.createTrip();
    await get(trip.id);
    await client.patch(`/api/trips/${trip.id}`, { startDate: '2026-05-02', endDate: '2026-05-04' });
    expect((await get(trip.id)).days.map((d) => d.date)).toEqual(['2026-05-02', '2026-05-03', '2026-05-04']);
    // Also without a weather service: housekeeping tidies what is kept.
    await service(null).fillAll();
    expect(t.db.prepare('SELECT date FROM day_weather ORDER BY date').all()).toEqual([
      { date: '2026-05-02' },
      { date: '2026-05-03' },
      { date: '2026-05-04' },
    ]);

    const other = await new Client(t.app).register('andere@example.com');
    expect((await other.get(`/api/trips/${trip.id}/weather`)).statusCode).toBe(404);
  });

  it('takes the last days from the forecast for now, and the record once it has them', async () => {
    const created = await client.createTrip();
    const trip = new TripStore(t.db).getTripDetail(created.id);
    const weatherService = service();
    // Two days after the trip the record does not have it yet.
    await weatherService.forTrip(trip, new Date('2026-05-05T12:00:00Z'));
    expect(weather.calls).toEqual([{ lat: 38.7, from: '2026-05-01', to: '2026-05-03', source: 'forecast' }]);
    expect(weatherService.pending(trip, new Date('2026-05-06T12:00:00Z'))).toEqual([]);
    // Later the measured values replace the provisional ones.
    const later = await weatherService.forTrip(trip, new Date('2026-05-20T12:00:00Z'));
    expect(weather.calls.at(-1)).toMatchObject({ source: 'archive' });
    expect(later.days.every((d) => d.source === 'archive')).toBe(true);
  });

  it('fetches nothing for today and the days to come', async () => {
    const created = await client.createTrip();
    const trip = new TripStore(t.db).getTripDetail(created.id);
    expect(
      service()
        .pending(trip, new Date('2026-05-02T12:00:00Z'))
        .map((w) => w.date),
    ).toEqual(['2026-05-01']);
  });

  it('answers without a weather service from what is kept', async () => {
    const trip = await client.createTrip();
    await get(trip.id);
    const kept = await service(null).forTrip(new TripStore(t.db).getTripDetail(trip.id));
    expect(kept).toMatchObject({ missing: 0, error: 'Kein Wetterdienst eingerichtet' });
    expect(kept.days).toHaveLength(3);
  });

  it('fills every trip that has begun with housekeeping', async () => {
    const trip = await client.createTrip();
    await service().fillAll();
    expect(weather.calls).toHaveLength(1);
    expect((await service(null).forTrip(new TripStore(t.db).getTripDetail(trip.id))).days).toHaveLength(3);
  });
});

describe('Open-Meteo', () => {
  it('asks the record or the forecast service and reads the daily values', async () => {
    const fetchFn = vi.fn(async (_url: string) =>
      Response.json({
        daily: {
          time: ['2026-05-01', '2026-05-02'],
          weather_code: [61, null],
          temperature_2m_max: [21.37, null],
          temperature_2m_min: [14.04, null],
          precipitation_sum: [5.25, null],
          sunshine_duration: [13500, null],
          wind_speed_10m_max: [22.1, null],
        },
      }),
    );
    const provider = new OpenMeteoWeather(fetchFn as unknown as typeof fetch);
    const days = await provider.daily({ lat: 38.7223, lng: -9.1393 }, '2026-05-01', '2026-05-02', 'archive');
    // A day without values is left for later.
    expect(days).toEqual([
      { date: '2026-05-01', code: 61, tempMax: 21.4, tempMin: 14, precipitation: 5.3, sunshineHours: 3.8, windMax: 22.1 },
    ]);
    const url = new URL(fetchFn.mock.calls[0]![0]);
    expect(url.host).toBe('archive-api.open-meteo.com');
    expect(url.searchParams.get('start_date')).toBe('2026-05-01');
    expect(url.searchParams.get('daily')).toContain('sunshine_duration');

    await provider.daily({ lat: 38.7, lng: -9.1 }, '2026-11-05', '2026-11-08', 'forecast');
    expect(new URL(fetchFn.mock.calls[1]![0]).host).toBe('api.open-meteo.com');
  });

  it('says so when the service cannot be reached or refuses', async () => {
    const down = new OpenMeteoWeather((async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    await expect(down.daily({ lat: 0, lng: 0 }, '2026-05-01', '2026-05-01', 'archive')).rejects.toThrow('nicht erreichbar');
    const refusing = new OpenMeteoWeather((async () => new Response('{}', { status: 429 })) as unknown as typeof fetch);
    await expect(refusing.daily({ lat: 0, lng: 0 }, '2026-05-01', '2026-05-01', 'archive')).rejects.toThrow('(429)');
  });
});
