import { haversineMeters, type LatLng, type TravelMode } from '@itinera/shared';
import type { RouteResult } from './provider';

// Typical door-to-door speeds; the detour factor turns straight-line distance into street distance.
const SPEED_KMH: Record<TravelMode, number> = { DRIVE: 35, WALK: 4.8, BICYCLE: 15, TRANSIT: 20 };
const DETOUR_FACTOR = 1.3;

export function estimateRoute(origin: LatLng, destination: LatLng, mode: TravelMode): RouteResult {
  const distanceMeters = Math.round(haversineMeters(origin, destination) * DETOUR_FACTOR);
  const durationSeconds = Math.round((distanceMeters / 1000 / SPEED_KMH[mode]) * 3600);
  return { distanceMeters, durationSeconds, polyline: null };
}
