import { haversineMeters, type LatLng, type TravelMode } from '@itinera/shared';
import type { RouteResult } from './provider';

// Typical door-to-door speeds; the detour factor turns straight-line distance into street distance.
const SPEED_KMH: Record<TravelMode, number> = { DRIVE: 35, WALK: 4.8, BICYCLE: 15, TRANSIT: 20 };
const DETOUR_FACTOR = 1.3;

/**
 * Beyond this straight-line distance an unroutable leg is taken to be a flight, whatever its mode:
 * nobody walks or rides the bus from Doha to Tokyo (10,800 km, which at transit speed came out as
 * 22 days). Matches the distance up to which a car route stands in for transit.
 */
export const FLIGHT_ESTIMATE_METERS = 1_000_000;
/** Average block speed of a jet including taxiing, climb and descent (cruise is about 900 km/h). */
const FLIGHT_SPEED_KMH = 800;
/** Check-in, security, boarding and getting off again: on top of the time in the air. */
const FLIGHT_OVERHEAD_SECONDS = 2 * 3600;

export function estimateRoute(origin: LatLng, destination: LatLng, mode: TravelMode): RouteResult {
  const straight = haversineMeters(origin, destination);
  if (straight > FLIGHT_ESTIMATE_METERS) {
    // Planes fly close to the great circle, so no detour.
    const distanceMeters = Math.round(straight);
    const durationSeconds = Math.round((straight / 1000 / FLIGHT_SPEED_KMH) * 3600) + FLIGHT_OVERHEAD_SECONDS;
    return { distanceMeters, durationSeconds, polyline: null };
  }
  const distanceMeters = Math.round(straight * DETOUR_FACTOR);
  const durationSeconds = Math.round((distanceMeters / 1000 / SPEED_KMH[mode]) * 3600);
  return { distanceMeters, durationSeconds, polyline: null };
}
