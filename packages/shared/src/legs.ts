import type { LatLng } from './geo';
import type { TravelMode } from './types';

// Travel legs the Routes API cannot time (no transit data in Japan, flights): a link to the leg in
// Google Maps, and the time read there entered by hand.

/** The longest travel time a leg can be given by hand: 99 h 59 min, i.e. "99:59". */
export const MAX_LEG_MINUTES = 5999;

/** Google Maps' names of the travel modes (the `travelmode` of its directions links). */
export const GOOGLE_TRAVEL_MODES: Record<TravelMode, string> = {
  DRIVE: 'driving',
  WALK: 'walking',
  BICYCLE: 'bicycling',
  TRANSIT: 'transit',
};

type LegEnd = LatLng & { placeId?: string | null };

/**
 * Google Maps directions for exactly one leg (Maps URLs, api=1): the coordinates always, the place
 * ids where known, so Maps shows the place's name instead of a dropped pin.
 */
export function googleDirectionsUrl(from: LegEnd, to: LegEnd, mode: TravelMode): string {
  const params = new URLSearchParams({ api: '1', origin: `${from.lat},${from.lng}` });
  if (from.placeId) params.set('origin_place_id', from.placeId);
  params.set('destination', `${to.lat},${to.lng}`);
  if (to.placeId) params.set('destination_place_id', to.placeId);
  params.set('travelmode', GOOGLE_TRAVEL_MODES[mode]);
  return `https://www.google.com/maps/dir/?${params}`;
}

const HOURS_MINUTES = /^(\d{1,2}):([0-5]\d)$/;
/** "2h", "2 h 15", "2h15m", "2 Std. 15 Min." */
const SPELLED = /^(\d{1,2})\s*(?:h|std\.?)\s*(?:(\d{1,2})\s*(?:m|min\.?)?)?$/;
const MINUTES = /^(\d{1,4})\s*(?:m|min\.?)?$/;

/**
 * A travel time as typed: minutes ("135"), hours and minutes ("2:15"), or spelled out ("2 h 15 min").
 * Null when it is none of these or outside 1 minute to 99:59.
 */
export function parseLegMinutes(input: string): number | null {
  const value = input.trim().toLowerCase();
  let minutes: number | null = null;
  const clock = HOURS_MINUTES.exec(value) ?? SPELLED.exec(value);
  if (clock) {
    const rest = Number(clock[2] ?? 0);
    if (rest < 60) minutes = Number(clock[1]) * 60 + rest;
  } else {
    const plain = MINUTES.exec(value);
    if (plain) minutes = Number(plain[1]);
  }
  return minutes !== null && minutes >= 1 && minutes <= MAX_LEG_MINUTES ? minutes : null;
}

/** Minutes as the input field shows them for editing: "2:15", "0:45". */
export function formatLegMinutes(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}
