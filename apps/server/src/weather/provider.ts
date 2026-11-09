import { addDays, type DayWeather, type LatLng } from '@itinera/shared';

/** A day's values as the weather service gives them; where and from what source the caller knows. */
export type DailyWeather = Omit<DayWeather, 'lat' | 'lng' | 'source'>;

export interface WeatherProvider {
  /**
   * The daily values at a spot from `from` to `to` (both included), local days of the spot: from the
   * record ('archive') or, for the last days, which the record does not hold yet, the forecast service.
   * Days the service has no values for are left out.
   */
  daily(spot: LatLng, from: string, to: string, source: DayWeather['source']): Promise<DailyWeather[]>;
}

export class WeatherError extends Error {}

const TIMEOUT_MS = 10_000;
const DAILY = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_sum',
  'sunshine_duration',
  'wind_speed_10m_max',
];
const URLS: Record<DayWeather['source'], string> = {
  archive: 'https://archive-api.open-meteo.com/v1/archive',
  forecast: 'https://api.open-meteo.com/v1/forecast',
};

interface OpenMeteoDaily {
  time: string[];
  weather_code: (number | null)[];
  temperature_2m_max: (number | null)[];
  temperature_2m_min: (number | null)[];
  precipitation_sum: (number | null)[];
  sunshine_duration: (number | null)[];
  wind_speed_10m_max: (number | null)[];
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Open-Meteo, which needs no key: its historical record (ERA5, a few days behind) and, for the days
 * since, its forecast service, which also answers for the recent past.
 */
export class OpenMeteoWeather implements WeatherProvider {
  constructor(private readonly fetchFn: typeof fetch = fetch) {}

  async daily(spot: LatLng, from: string, to: string, source: DayWeather['source']): Promise<DailyWeather[]> {
    const query = new URLSearchParams({
      latitude: spot.lat.toFixed(4),
      longitude: spot.lng.toFixed(4),
      start_date: from,
      end_date: to,
      daily: DAILY.join(','),
      timezone: 'auto',
    });
    let response: Response;
    try {
      response = await this.fetchFn(`${URLS[source]}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new WeatherError('Der Wetterdienst ist gerade nicht erreichbar');
    }
    if (!response.ok) throw new WeatherError(`Der Wetterdienst hat die Anfrage abgelehnt (${response.status})`);
    const daily = ((await response.json()) as { daily?: OpenMeteoDaily }).daily;
    if (!daily) return [];
    return daily.time.flatMap((date, i) => {
      const code = daily.weather_code[i];
      const tempMax = daily.temperature_2m_max[i];
      const tempMin = daily.temperature_2m_min[i];
      // A day the record has no values for yet: left for a later attempt.
      if (code == null || tempMax == null || tempMin == null) return [];
      return [
        {
          date,
          code,
          tempMax: round1(tempMax),
          tempMin: round1(tempMin),
          precipitation: round1(daily.precipitation_sum[i] ?? 0),
          sunshineHours: round1((daily.sunshine_duration[i] ?? 0) / 3600),
          windMax: round1(daily.wind_speed_10m_max[i] ?? 0),
        },
      ];
    });
  }
}

/** Made-up but steady weather, for working without the network (with the offline places). */
export class MockWeather implements WeatherProvider {
  async daily(spot: LatLng, from: string, to: string): Promise<DailyWeather[]> {
    const days: DailyWeather[] = [];
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const n = Number(date.slice(8, 10));
      const warm = 30 - Math.abs(spot.lat) / 3;
      days.push({
        date,
        code: [0, 1, 3, 61, 2, 80, 0][n % 7]!,
        tempMax: round1(warm - (n % 5)),
        tempMin: round1(warm - 8 - (n % 3)),
        precipitation: [0, 0, 0, 6.5, 0, 2.1, 0][n % 7]!,
        sunshineHours: [11, 9, 3, 1, 8, 4, 12][n % 7]!,
        windMax: 10 + (n % 4) * 5,
      });
    }
    return days;
  }
}
