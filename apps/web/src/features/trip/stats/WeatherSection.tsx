import { useMemo } from 'react';
import { WEATHER_KIND_LABELS, weatherKind, type TripDetail } from '@itinera/shared';
import { formatDayShort } from '../../../lib/format';
import { dayIndex, isDay, todayIn, type Day } from '../../../lib/sections';
import { formatHours, formatMm, formatTemp, useTripWeather, WEATHER_CREDIT, WeatherIcon } from '../weather';
import { Block, StatsSection, Tile } from './parts';
import { weatherStats, type WeatherStats } from './weatherStats';

function Empty({ children }: { children: string }) {
  return (
    <p className="mt-4 rounded-xl border border-dashed border-gray-200 p-6 text-center text-sm text-ink-muted">{children}</p>
  );
}

/** A day's span from its lowest to its highest temperature, against the range of all days. */
function TempSpan({ min, max, stats }: { min: number; max: number; stats: WeatherStats }) {
  const range = Math.max(stats.high - stats.low, 1);
  const left = ((min - stats.low) / range) * 100;
  const width = Math.max(((max - min) / range) * 100, 2);
  return (
    <span className="relative block h-2 rounded-full bg-gray-100" aria-hidden>
      <span
        className="absolute inset-y-0 rounded-full bg-gradient-to-r from-sky-400 to-amber-400"
        style={{ left: `${left}%`, width: `${width}%` }}
      />
    </span>
  );
}

/**
 * How the weather was on the trip's days, from what the app keeps of it (fetched once a day is over):
 * the warmest and coolest day, rain and sunshine, and each day with its weather and temperature span.
 */
export function WeatherSection({ trip }: { trip: TripDetail }) {
  const weather = useTripWeather(trip);
  const days = useMemo(() => trip.sections.filter(isDay), [trip.sections]);
  const stats = weatherStats(days, weather.byDate);
  const past = days.filter((d) => d.date < todayIn(trip.timeZone)).length;
  const { missing = 0, error = null } = weather.data ?? {};
  const label = (day: Day) => `Tag ${dayIndex(trip, day) + 1} · ${formatDayShort(day.date)}`;
  const note = [
    WEATHER_CREDIT,
    missing > 0 &&
      `${missing === 1 ? '1 vergangener Tag' : `${missing} vergangene Tage`} noch ohne Wetter${error ? ` (${error})` : ''}`,
    stats?.days.some((d) => d.weather.source === 'forecast') && 'vorläufig: die letzten Tage, bis die Messwerte vorliegen',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <StatsSection id="stats-weather" title="Wetter">
      {!weather.begun ? (
        <Empty>Das Wetter jedes Reisetags wird gesichert, sobald er vorbei ist.</Empty>
      ) : weather.isPending ? (
        <p className="mt-4 text-sm text-ink-muted" role="status">
          Wetter wird geladen …
        </p>
      ) : !stats ? (
        <Empty>{error ? `Noch kein Wetter gesichert: ${error}` : 'Noch kein Wetter gesichert.'}</Empty>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Tile label="Wärmster Tag" value={formatTemp(stats.warmest.weather.tempMax)} detail={label(stats.warmest.day)} />
            <Tile label="Kühlster Tag" value={formatTemp(stats.coolest.weather.tempMin)} detail={label(stats.coolest.day)} />
            <Tile label="Regentage" value={String(stats.rainyDays)} detail={`von ${stats.days.length} mit Wetter`} />
            <Tile label="Niederschlag" value={formatMm(stats.precipitation)} />
            <Tile
              label="Sonne"
              value={formatHours(stats.sunshineHours)}
              detail={`Ø ${formatHours(stats.sunshineHours / stats.days.length)} am Tag`}
            />
            <Tile label="Gesichert" value={`${stats.days.length} von ${past}`} detail="vergangenen Tagen" />
          </div>
          <Block title="Je Tag" note={note}>
            <ul className="space-y-1.5" aria-label="Wetter je Tag">
              {stats.days.map(({ day, weather: w }) => (
                <li
                  key={day.id}
                  className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_auto] items-center gap-3 text-sm sm:grid-cols-[minmax(0,8rem)_minmax(0,9rem)_minmax(0,1fr)_auto]"
                >
                  <span className="truncate font-semibold">{label(day)}</span>
                  <span className="hidden min-w-0 items-center gap-1.5 text-ink-muted sm:flex">
                    <WeatherIcon code={w.code} className="h-4 w-4 shrink-0" />
                    <span className="truncate">
                      {WEATHER_KIND_LABELS[weatherKind(w.code)]}
                      {w.source === 'forecast' && ' (vorläufig)'}
                    </span>
                  </span>
                  <TempSpan min={w.tempMin} max={w.tempMax} stats={stats} />
                  <span className="whitespace-nowrap text-right tabular-nums text-ink-muted">
                    <span className="font-semibold text-ink">
                      {formatTemp(w.tempMax)} / {formatTemp(w.tempMin)}
                    </span>
                    {` · ${formatMm(w.precipitation)} · ${formatHours(w.sunshineHours)} Sonne`}
                  </span>
                </li>
              ))}
            </ul>
          </Block>
        </>
      )}
    </StatsSection>
  );
}
