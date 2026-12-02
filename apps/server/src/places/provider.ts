import type { AutocompleteSuggestion, LatLng, PlaceDetails, PlacesProviderName, TravelMode } from '@itinera/shared';

export interface AutocompleteRequest {
  input: string;
  sessionToken?: string;
  bias?: LatLng;
  scope: 'all' | 'regions';
}

export interface TextSearchRequest {
  query: string;
  bias?: LatLng;
  limit?: number;
}

/**
 * 'snapshot' is the field set a stored item needs; 'full' adds hours, website, summary, …;
 * 'photos' is only the place's current photos (the cheapest lookup, to replace an expired photo name).
 */
export type DetailLevel = 'snapshot' | 'full' | 'photos';

export interface RouteResult {
  durationSeconds: number;
  distanceMeters: number;
  polyline: string | null;
}

/** Everything Itinera needs from a maps backend. Google in production, fixtures in tests and offline dev. */
export interface PlacesProvider {
  readonly name: PlacesProviderName;
  autocomplete(request: AutocompleteRequest): Promise<AutocompleteSuggestion[]>;
  details(placeId: string, sessionToken?: string, level?: DetailLevel): Promise<PlaceDetails | null>;
  textSearch(request: TextSearchRequest): Promise<PlaceDetails[]>;
  /** Resolves a photo resource name to a short-lived image URL that carries no API key. */
  photoUrl(photoName: string, maxWidth: number): Promise<string | null>;
  /** Null when the provider cannot route this leg; the caller falls back to an estimate. */
  route(origin: LatLng, destination: LatLng, mode: TravelMode): Promise<RouteResult | null>;
}

/** `message` is safe to show to users; `upstreamDetail` is Google's own text, for logs only. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly upstreamStatus?: number,
    readonly upstreamDetail?: string,
  ) {
    super(message);
  }
}
