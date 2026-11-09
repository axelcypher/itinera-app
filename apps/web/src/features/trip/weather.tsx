import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudRainWind,
  CloudSnow,
  CloudSun,
  Sun,
  type LucideIcon,
} from 'lucide-react';
import clsx from 'clsx';
import {
  pastDays,
  RAINY_DAY_MM,
  WEATHER_KIND_LABELS,
  weatherKind,
  type DayWeather,
  type TripDetail,
  type WeatherKind,
} from '@itinera/shared';
import { api } from '../../lib/api';
import { formatMm, formatTemp } from '../../lib/format';
import { keys } from '../../lib/queries';

const ICONS: Record<WeatherKind, LucideIcon> = {
  clear: Sun,
  partly: CloudSun,
  cloudy: Cloud,
  fog: CloudFog,
  drizzle: CloudDrizzle,
  rain: CloudRain,
  snow: CloudSnow,
  showers: CloudRainWind,
  thunder: CloudLightning,
};

/** As Open-Meteo's licence (CC BY 4.0) asks, wherever its values are shown in full. */
export const WEATHER_CREDIT = 'Wetterdaten: Open-Meteo.com (CC BY 4.0)';

/** "21° / 14°": a day's highest and lowest temperature. */
export const tempRange = (weather: DayWeather) => `${formatTemp(weather.tempMax)} / ${formatTemp(weather.tempMin)}`;

/** "Regen", or "Heiter (vorläufig)" for one of the last days, whose measured values are still to come. */
export const weatherWords = (weather: DayWeather) =>
  `${WEATHER_KIND_LABELS[weatherKind(weather.code)]}${weather.source === 'forecast' ? ' (vorläufig)' : ''}`;

/**
 * The weather kept for the trip's past days, by date. Asked for once the trip has begun; the server
 * fetches what it does not have yet, and keeps it.
 */
export function useTripWeather(trip: Pick<TripDetail, 'id' | 'startDate' | 'endDate' | 'timeZone' | 'sections'>) {
  const begun = pastDays(trip).length > 0;
  const query = useQuery({
    queryKey: keys.weather(trip.id, trip.startDate, trip.endDate),
    queryFn: () => api.tripWeather(trip.id),
    enabled: begun,
    staleTime: 5 * 60 * 1000,
  });
  const byDate = useMemo(() => new Map((query.data?.days ?? []).map((day) => [day.date, day])), [query.data]);
  return { ...query, begun, byDate };
}

export function WeatherIcon({ code, className }: { code: number; className?: string }) {
  const Icon = ICONS[weatherKind(code)];
  return <Icon className={className} aria-hidden />;
}

/** "Regen · 21° / 14° · 6,5 mm": a day's weather in words, for a title or a screen reader. */
export function weatherSummary(weather: DayWeather): string {
  return [weatherWords(weather), tempRange(weather), weather.precipitation >= RAINY_DAY_MM && formatMm(weather.precipitation)]
    .filter(Boolean)
    .join(' · ');
}

/** A day's weather in a line of its heading: its icon, the highest and lowest temperature, rain worth naming. */
export function DayWeatherChip({ weather, className }: { weather: DayWeather | undefined; className?: string }) {
  if (!weather) return null;
  const summary = weatherSummary(weather);
  return (
    <span
      className={clsx('inline-flex items-center gap-1 text-xs font-semibold text-ink-muted', className)}
      title={`${summary} · ${WEATHER_CREDIT}`}
      aria-label={`Wetter: ${summary}`}
      role="img"
    >
      <WeatherIcon code={weather.code} className="h-3.5 w-3.5" />
      <span aria-hidden>
        {tempRange(weather)}
        {weather.precipitation >= RAINY_DAY_MM && ` · ${formatMm(weather.precipitation)}`}
      </span>
    </span>
  );
}
