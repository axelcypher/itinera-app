import { haversineMeters, type LatLng } from './geo';
import type { TravelMode } from './types';

// Travel legs the Routes API cannot time (no transit data in Japan, flights): a link to the leg in
// Google Maps, and the time read there entered by hand.

/** The longest travel time a leg can be given by hand: 99 h 59 min, i.e. "99:59". */
export const MAX_LEG_MINUTES = 5999;

/**
 * Beyond this straight-line distance a leg without a route is estimated as a flight, whatever its
 * mode: nobody walks or takes the bus from Doha to Tokyo.
 */
export const FLIGHT_ESTIMATE_METERS = 1_000_000;

/** Whether an estimated leg between these places is estimated as a flight (see FLIGHT_ESTIMATE_METERS). */
export const isFlightEstimate = (estimated: boolean, from: LatLng, to: LatLng) =>
  estimated && haversineMeters(from, to) > FLIGHT_ESTIMATE_METERS;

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

const CLOCK = /^(\d{1,2}):([0-5]\d)$/;
// German and English units, as typed or as Google Maps writes them ("2 hr 15 min", "45 mins").
const HOUR_UNIT = String.raw`(?:hours?|hrs?|h|std\.?|stunden?)`;
const MINUTE_UNIT = String.raw`(?:minutes?|minuten?|mins?\.?|m)`;
const DAY_UNIT = String.raw`(?:days?|tage?|d)`;
/** Between two parts: a space, or "und" / "and" ("2 Std. und 15 Min."). */
const AND = String.raw`\s*(?:(?:und|and)\s*)?`;
/**
 * Days, hours (whole or decimal: "2,5 h") and/or minutes, each with its unit, in this order; minutes
 * alone may go without.
 */
const SPELLED = new RegExp(
  String.raw`^(?:(\d{1,2})\s*${DAY_UNIT}${AND})?(?:(\d{1,2}(?:[.,]\d{1,2})?)\s*${HOUR_UNIT}${AND})?(?:(\d{1,4})\s*${MINUTE_UNIT}?)?$`,
);

/**
 * A travel time as typed: minutes ("135", "90 Minuten", "45 mins"), hours and minutes ("2:15",
 * "2 Std. 15 Min.", "2 Std. und 15 Min.", "2 hr 15 min"), decimal hours ("2,5 h") or with days
 * ("1 Tag 2 Std.", "1 day 2 hr"). Null when it is none of these or outside 1 minute to 99:59.
 */
export function parseLegMinutes(input: string): number | null {
  const value = input.trim().toLowerCase();
  let minutes: number | null = null;
  const clock = CLOCK.exec(value);
  const spelled = SPELLED.exec(value);
  if (clock) {
    minutes = Number(clock[1]) * 60 + Number(clock[2]);
  } else if (spelled && (spelled[1] || spelled[2] || spelled[3]) && !/(?:und|and)$/.test(value)) {
    const [, days, hours, rest] = spelled;
    // Minutes after hours are the rest of an hour, and only after whole hours ("2,5 h 10" means nothing).
    const valid = !hours || !rest || (!/[.,]/.test(hours) && Number(rest) < 60);
    const hourMinutes = Math.round(Number((hours ?? '0').replace(',', '.')) * 60);
    if (valid) minutes = Number(days ?? 0) * 24 * 60 + hourMinutes + Number(rest ?? 0);
  }
  return minutes !== null && minutes >= 1 && minutes <= MAX_LEG_MINUTES ? minutes : null;
}

/** Minutes as the input field shows them for editing: "2:15", "0:45". */
export function formatLegMinutes(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}
