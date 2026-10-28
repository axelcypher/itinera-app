import tzlookup from '@photostructure/tz-lookup';
import { canonicalTimeZone, type PlaceSnapshot } from '@itinera/shared';

/**
 * The IANA time zone at a point (offline lookup), under the name this runtime uses for it; null
 * for coordinates it cannot place or a zone the runtime's ICU data does not know.
 */
export function timeZoneAt(lat: number, lng: number): string | null {
  try {
    return canonicalTimeZone(tzlookup(lat, lng));
  } catch {
    return null;
  }
}

/**
 * The zone a trip's local times at a place are in: the place's own, or the trip's where it cannot be
 * looked up. A trip without a zone means its times are meant as written (floating), wherever they are.
 */
export function planZoneAt(trip: { timeZone: string | null }, place: PlaceSnapshot | null): string | null {
  if (!trip.timeZone) return null;
  return (place && timeZoneAt(place.lat, place.lng)) ?? trip.timeZone;
}
