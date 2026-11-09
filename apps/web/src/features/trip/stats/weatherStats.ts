import { RAINY_DAY_MM, type DayWeather } from '@itinera/shared';
import type { Day } from '../../../lib/sections';

export interface WeatherDay {
  day: Day;
  weather: DayWeather;
}

export interface WeatherStats {
  days: WeatherDay[];
  /** The day with the highest temperature, and the one with the lowest. */
  warmest: WeatherDay;
  coolest: WeatherDay;
  rainyDays: number;
  /** Totals over the days with weather. */
  precipitation: number;
  sunshineHours: number;
  /** The range all days' temperatures lie in, for drawing each day's span against the others. */
  low: number;
  high: number;
}

/** The trip's weather in numbers, over the days that have weather kept; null when none has. */
export function weatherStats(days: Day[], byDate: ReadonlyMap<string, DayWeather>): WeatherStats | null {
  const kept = days.flatMap((day) => {
    const weather = byDate.get(day.date);
    return weather ? [{ day, weather }] : [];
  });
  const [first] = kept;
  if (!first) return null;
  const pick = (better: (a: DayWeather, b: DayWeather) => boolean) =>
    kept.reduce((best, entry) => (better(entry.weather, best.weather) ? entry : best), first);
  const sum = (value: (w: DayWeather) => number) => kept.reduce((total, entry) => total + value(entry.weather), 0);
  return {
    days: kept,
    warmest: pick((a, b) => a.tempMax > b.tempMax),
    coolest: pick((a, b) => a.tempMin < b.tempMin),
    rainyDays: kept.filter((entry) => entry.weather.precipitation >= RAINY_DAY_MM).length,
    precipitation: sum((w) => w.precipitation),
    sunshineHours: sum((w) => w.sunshineHours),
    low: Math.min(...kept.map((entry) => entry.weather.tempMin)),
    high: Math.max(...kept.map((entry) => entry.weather.tempMax)),
  };
}
