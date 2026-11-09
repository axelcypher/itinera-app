import { haversineMeters, type LatLng } from './geo';
import { dayLodgings } from './lodging';
import { countsAsPlace, isDay, type Day } from './rules';
import type { Reservation, Section, TripDetail } from './types';
import { zonedDate } from './zones';

// The weather of a trip's days, kept in the app's own database once a day is over, so it stays when the
// weather service does not. One spot a day: where the day was spent.

/**
 * Where a day's values come from. 'archive': the measured record, final. 'forecast': the last days,
 * which the record does not hold yet; replaced by the record once it does.
 */
export type WeatherSource = 'archive' | 'forecast';

/** A day's weather as kept: the daily values of the weather service at the day's spot. */
export interface DayWeather {
  date: string;
  /** Where the values are for (see weatherSpot). */
  lat: number;
  lng: number;
  /** WMO weather code of the day (see weatherKind). */
  code: number;
  tempMax: number;
  tempMin: number;
  /** Rain, showers and snow, in millimetres. */
  precipitation: number;
  sunshineHours: number;
  /** Strongest wind, in km/h. */
  windMax: number;
  source: WeatherSource;
}

/** What the API answers for a trip's weather. */
export interface TripWeather {
  days: DayWeather[];
  /** Past days without weather yet (the service could not be reached, or the day is still being fetched). */
  missing: number;
  /** Why the last attempt to fetch failed; null when it did not. */
  error: string | null;
}

/**
 * Today where the trip is (its time zone; UTC without one), the same for the server and the browser, so
 * both count the same days as over. The planner's own `todayIn` falls back to the browser's zone instead,
 * which is what someone planning at home expects; the weather has to agree with the server.
 */
export const tripToday = (trip: Pick<TripDetail, 'timeZone'>, now = new Date()): string => zonedDate(now, trip.timeZone ?? 'UTC');

/** The trip's days that are over, whose weather is kept: those before today where the trip is. */
export function pastDays(trip: Pick<TripDetail, 'sections' | 'timeZone'>, now = new Date()): Day[] {
  const today = tripToday(trip, now);
  return trip.sections.filter(isDay).filter((day) => day.date < today);
}

/** A spot counts as the same for a day's weather within this distance (the service's grid is coarser). */
export const WEATHER_SPOT_METERS = 15_000;

/** Places of a day lie in the same area within this distance of the area's first place. */
const AREA_METERS = 25_000;

const centre = (points: LatLng[]): LatLng => ({
  lat: points.reduce((sum, p) => sum + p.lat, 0) / points.length,
  lng: points.reduce((sum, p) => sum + p.lng, 0) / points.length,
});

/**
 * Where a day's weather is taken: the area most of its places lie in (transit stations and places left
 * off the map do not count; a tie goes to the area the day ends in), at their middle. A day without
 * such places takes its lodging (of the night after, else the one before), else the destination.
 */
export function weatherSpot(
  trip: Pick<TripDetail, 'destination'> & { reservations: Reservation[] },
  day: Pick<Section, 'items' | 'date'>,
): LatLng {
  const places = day.items.filter((item) => countsAsPlace(item) && !item.hiddenOnMap).map((item) => item.place!);
  if (places.length > 0) {
    // Areas in the order the day reaches them; a place joins the first area near enough.
    const areas: LatLng[][] = [];
    for (const place of places) {
      const point = { lat: place.lat, lng: place.lng };
      const area = areas.find((a) => haversineMeters(a[0]!, point) <= AREA_METERS);
      if (area) area.push(point);
      else areas.push([point]);
    }
    // The area the day ends in wins a tie: it is where the day's last place lies.
    const last = places.at(-1)!;
    const ending = areas.find((a) => a.some((p) => p.lat === last.lat && p.lng === last.lng));
    const busiest = areas.reduce((best, area) =>
      area.length > best.length || (area.length === best.length && area === ending) ? area : best,
    );
    return centre(busiest);
  }
  const lodgings = day.date ? dayLodgings(trip.reservations, day.date) : null;
  const lodging = lodgings?.end?.place ?? lodgings?.start?.place;
  if (lodging) return { lat: lodging.lat, lng: lodging.lng };
  return { lat: trip.destination.lat, lng: trip.destination.lng };
}

/** What kind of weather a WMO code stands for, from clear sky to thunderstorm. */
export const WEATHER_KINDS = ['clear', 'partly', 'cloudy', 'fog', 'drizzle', 'rain', 'snow', 'showers', 'thunder'] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];

export const WEATHER_KIND_LABELS: Record<WeatherKind, string> = {
  clear: 'Klar',
  partly: 'Heiter',
  cloudy: 'Bewölkt',
  fog: 'Nebel',
  drizzle: 'Nieselregen',
  rain: 'Regen',
  snow: 'Schnee',
  showers: 'Schauer',
  thunder: 'Gewitter',
};

/** The kind of a WMO weather code (as Open-Meteo reports it); an unknown code counts as cloudy. */
export function weatherKind(code: number): WeatherKind {
  if (code === 0) return 'clear';
  if (code <= 2) return 'partly';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if (code >= 61 && code <= 67) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 80 && code <= 82) return 'showers';
  if (code >= 95) return 'thunder';
  return 'cloudy';
}

/** A day with at least this much precipitation counts as a rainy one. */
export const RAINY_DAY_MM = 1;
