import {
  addDays,
  zonedDate,
  zonedToUtc,
  type AutocompleteSuggestion,
  type LatLng,
  type PlaceDetails,
  type TravelMode,
} from '@itinera/shared';
import { timeZoneAt } from '../trips/timezone';
import {
  ProviderError,
  type AutocompleteRequest,
  type DetailLevel,
  type PlacesProvider,
  type RouteResult,
  type TextSearchRequest,
} from './provider';

const PLACES_URL = 'https://places.googleapis.com/v1';
const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const TIMEOUT_MS = 8000;
const BIAS_RADIUS_M = 50_000;

// Field masks decide the billing SKU. Writes (adding a place, a destination, a lodging) only need
// what a card and the map show; the full set with hours, website and summary is fetched when a card is
// expanded. Google's ratings and price level are never asked for: they would lift every lookup into the
// Enterprise tier, and Itinera's stars are the user's own (given after the visit).
const SNAPSHOT_FIELDS = [
  'id',
  'displayName',
  'formattedAddress',
  'location',
  'photos',
  'primaryTypeDisplayName',
  'googleMapsUri',
];
const FULL_FIELDS = [
  ...SNAPSHOT_FIELDS,
  'websiteUri',
  'internationalPhoneNumber',
  'regularOpeningHours.weekdayDescriptions',
  'editorialSummary',
  'types',
];
const SEARCH_FIELDS = [...SNAPSHOT_FIELDS, 'types'].map((f) => `places.${f}`);
/**
 * Only to replace an expired photo name: no Enterprise field (rating, hours, website …), so the
 * lookup is billed at the Pro rate with its larger free allowance. The location keeps the result a
 * valid place.
 */
const PHOTO_FIELDS = ['id', 'location', 'photos'];
const DETAIL_FIELDS: Record<DetailLevel, string[]> = { full: FULL_FIELDS, snapshot: SNAPSHOT_FIELDS, photos: PHOTO_FIELDS };

/** Fixed messages for the client; Google's own error text can name projects and console links, so it is only logged. */
function upstreamMessage(status: number): string {
  if (status === 401 || status === 403) return 'Google hat die Anfrage abgelehnt – API-Schlüssel und freigeschaltete APIs prüfen';
  if (status === 429) return 'Google-Kontingent erschöpft, bitte später erneut versuchen';
  if (status === 400) return 'Google konnte die Anfrage nicht verarbeiten';
  return 'Google ist gerade nicht erreichbar';
}

const PRICE_LEVELS: Record<string, number> = {
  PRICE_LEVEL_FREE: 0,
  PRICE_LEVEL_INEXPENSIVE: 1,
  PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3,
  PRICE_LEVEL_VERY_EXPENSIVE: 4,
};

interface GooglePlace {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  rating?: number;
  userRatingCount?: number;
  photos?: { name: string; authorAttributions?: { displayName?: string; uri?: string }[] }[];
  websiteUri?: string;
  internationalPhoneNumber?: string;
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  editorialSummary?: { text?: string };
  types?: string[];
  primaryTypeDisplayName?: { text: string };
  googleMapsUri?: string;
  priceLevel?: string;
}

export function mapGooglePlace(place: GooglePlace): PlaceDetails | null {
  if (!place.location) return null;
  const photos = (place.photos ?? []).slice(0, 10).map((photo) => ({
    name: photo.name,
    attributions: (photo.authorAttributions ?? []).map((a) => ({ name: a.displayName ?? 'Google', uri: a.uri ?? null })),
  }));
  return {
    placeId: place.id,
    name: place.displayName?.text ?? 'Unbenannter Ort',
    address: place.formattedAddress ?? null,
    lat: place.location.latitude,
    lng: place.location.longitude,
    rating: place.rating ?? null,
    ratingCount: place.userRatingCount ?? null,
    photoName: photos[0]?.name ?? null,
    category: place.primaryTypeDisplayName?.text ?? null,
    googleMapsUri: place.googleMapsUri ?? null,
    website: place.websiteUri ?? null,
    phone: place.internationalPhoneNumber ?? null,
    openingHours: place.regularOpeningHours?.weekdayDescriptions ?? [],
    summary: place.editorialSummary?.text ?? null,
    photos,
    priceLevel: place.priceLevel ? (PRICE_LEVELS[place.priceLevel] ?? null) : null,
    types: place.types ?? [],
  };
}

const circle = (center: LatLng) => ({
  circle: { center: { latitude: center.lat, longitude: center.lng }, radius: BIAS_RADIUS_M },
});

/** Local time at the origin a transit leg is asked for. */
const TRANSIT_DEPARTURE = '10:00';

/**
 * Transit is asked for the next 10:00 at the origin instead of for "now": a plan is looked at in the
 * evening as well, and many legs have no connection at night. Google accepts departure times up to
 * 100 days ahead. Null where the origin's zone is unknown; Google then departs now.
 */
export function transitDepartureTime(origin: LatLng, now = new Date()): string | null {
  const zone = timeZoneAt(origin.lat, origin.lng);
  if (!zone) return null;
  const today = zonedDate(now, zone);
  for (const date of [today, addDays(today, 1)]) {
    const departure = zonedToUtc(date, TRANSIT_DEPARTURE, zone);
    if (departure > now) return departure.toISOString();
  }
  return null;
}

type FetchFn = typeof fetch;

export class GooglePlacesProvider implements PlacesProvider {
  readonly name = 'google' as const;

  constructor(
    private readonly apiKey: string,
    private readonly language: string,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  private async request<T>(url: string, init: { method?: string; fieldMask?: string; body?: unknown }): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: init.method ?? 'GET',
        headers: {
          'X-Goog-Api-Key': this.apiKey,
          ...(init.fieldMask ? { 'X-Goog-FieldMask': init.fieldMask } : {}),
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new ProviderError('Google ist gerade nicht erreichbar', undefined, (error as Error).message);
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new ProviderError(upstreamMessage(response.status), response.status, body?.error?.message);
    }
    return (await response.json()) as T;
  }

  async autocomplete(req: AutocompleteRequest): Promise<AutocompleteSuggestion[]> {
    const data = await this.request<{
      suggestions?: {
        placePrediction?: {
          placeId: string;
          text?: { text: string };
          structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } };
          types?: string[];
        };
      }[];
    }>(`${PLACES_URL}/places:autocomplete`, {
      method: 'POST',
      body: {
        input: req.input,
        languageCode: this.language,
        ...(req.sessionToken ? { sessionToken: req.sessionToken } : {}),
        ...(req.bias ? { locationBias: circle(req.bias) } : {}),
        ...(req.scope === 'regions' ? { includedPrimaryTypes: ['(regions)'] } : {}),
      },
    });
    return (data.suggestions ?? []).flatMap((s) => {
      const p = s.placePrediction;
      if (!p) return [];
      return [
        {
          placeId: p.placeId,
          primaryText: p.structuredFormat?.mainText?.text ?? p.text?.text ?? '',
          secondaryText: p.structuredFormat?.secondaryText?.text ?? '',
          types: p.types ?? [],
        },
      ];
    });
  }

  async details(placeId: string, sessionToken?: string, level: DetailLevel = 'full'): Promise<PlaceDetails | null> {
    const params = new URLSearchParams({ languageCode: this.language });
    if (sessionToken) params.set('sessionToken', sessionToken);
    try {
      const place = await this.request<GooglePlace>(`${PLACES_URL}/places/${encodeURIComponent(placeId)}?${params}`, {
        fieldMask: DETAIL_FIELDS[level].join(','),
      });
      return mapGooglePlace(place);
    } catch (error) {
      // Only a real 404 means "no such place"; a 400 is usually a key or request problem and must surface.
      if (error instanceof ProviderError && error.upstreamStatus === 404) return null;
      throw error;
    }
  }

  async textSearch(req: TextSearchRequest): Promise<PlaceDetails[]> {
    const data = await this.request<{ places?: GooglePlace[] }>(`${PLACES_URL}/places:searchText`, {
      method: 'POST',
      fieldMask: SEARCH_FIELDS.join(','),
      body: {
        textQuery: req.query,
        languageCode: this.language,
        pageSize: req.limit ?? 12,
        ...(req.bias ? { locationBias: circle(req.bias) } : {}),
      },
    });
    return (data.places ?? []).flatMap((p) => mapGooglePlace(p) ?? []);
  }

  async photoUrl(photoName: string, maxWidth: number): Promise<string | null> {
    const params = new URLSearchParams({ maxWidthPx: String(maxWidth), skipHttpRedirect: 'true' });
    try {
      const data = await this.request<{ photoUri?: string }>(`${PLACES_URL}/${photoName}/media?${params}`, {});
      return data.photoUri ?? null;
    } catch (error) {
      // Photo names expire (Google says not to store them); the caller refreshes them via the place.
      if (error instanceof ProviderError && (error.upstreamStatus === 404 || error.upstreamStatus === 400)) return null;
      throw error;
    }
  }

  async route(origin: LatLng, destination: LatLng, mode: TravelMode): Promise<RouteResult | null> {
    const waypoint = (p: LatLng) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
    const departureTime = mode === 'TRANSIT' ? transitDepartureTime(origin) : null;
    const data = await this.request<{
      routes?: { duration?: string; distanceMeters?: number; polyline?: { encodedPolyline?: string } }[];
    }>(ROUTES_URL, {
      method: 'POST',
      fieldMask: 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline',
      body: {
        origin: waypoint(origin),
        destination: waypoint(destination),
        travelMode: mode,
        // Traffic-aware routing costs more and changes by the minute; a plan needs typical times.
        ...(mode === 'DRIVE' ? { routingPreference: 'TRAFFIC_UNAWARE' } : {}),
        ...(departureTime ? { departureTime } : {}),
        languageCode: this.language,
        units: 'METRIC',
      },
    });
    const route = data.routes?.[0];
    if (!route?.duration) return null;
    return {
      durationSeconds: Number.parseInt(route.duration, 10) || 0,
      distanceMeters: route.distanceMeters ?? 0,
      polyline: route.polyline?.encodedPolyline ?? null,
    };
  }
}
