import type {
  TripActivity,
  CreateTrackInput,
  DayMetricsInput,
  ImportPayload,
  ImportSource,
  LatLng,
  LegLinesInput,
  TransitLine,
  TransitPlan,
  ApiErrorBody,
  ApiToken,
  AppConfig,
  AutocompleteSuggestion,
  CalendarFeedResult,
  CreateApiTokenInput,
  CreatedApiToken,
  CreateExpenseInput,
  CreateItemInput,
  CreateReservationInput,
  CreateSavedPlaceInput,
  CreateSectionInput,
  CreateTripInput,
  HidePhotosInput,
  PhotoAlbum,
  PhotoAsset,
  PlaceDetails,
  PlaceSnapshot,
  PublicTrip,
  RecommendationCategory,
  ReorderItemsInput,
  SavedPlace,
  SavePhotosInput,
  SectionRoute,
  SetCoverInput,
  ShareLinkResult,
  TravelMode,
  TripCover,
  TripDetail,
  TripMutationResult,
  TripStats,
  TripWeather,
  TripSummary,
  UpdateExpenseInput,
  UpdateItemInput,
  UpdateReservationInput,
  UpdateSectionInput,
  UpdateTripInput,
  User,
} from '@itinera/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;
/** Called when any request finds the session gone, so the app can send the user to the login page. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

async function request<T>(path: string, { method = 'GET', body, signal }: RequestOptions = {}): Promise<T> {
  const isForm = body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    signal,
    headers: {
      // The server rejects state-changing requests without this header (CSRF protection).
      'X-Requested-With': 'itinera',
      ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const data = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) throw failure(response, path, data);
  return data as T;
}

function failure(response: Response, path: string, data: unknown): ApiError {
  const error = (data ?? {}) as Partial<ApiErrorBody>;
  if (response.status === 401 && !path.startsWith('/auth/')) onUnauthorized?.();
  return new ApiError(response.status, error.error ?? 'error', error.message ?? `Fehler ${response.status}`);
}

/** The file name a download response suggests (RFC 6266, the UTF-8 form preferred). */
export function attachmentName(header: string | null): string | null {
  if (!header) return null;
  const extended = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (extended) {
    try {
      return decodeURIComponent(extended[1]!.trim());
    } catch {
      // Malformed: fall back to the plain form.
    }
  }
  return /filename="([^"]*)"/i.exec(header)?.[1] ?? null;
}

/** Fetches a file, so a failure can be reported instead of ending up as a broken download. */
async function file(path: string): Promise<{ blob: Blob; name: string | null }> {
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', headers: { 'X-Requested-With': 'itinera' } });
  if (!response.ok) throw failure(response, path, await response.json().catch(() => null));
  return { blob: await response.blob(), name: attachmentName(response.headers.get('Content-Disposition')) };
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.name !== 'AbortError') return 'Keine Verbindung zum Server';
  return 'Unbekannter Fehler';
}

/** The lodgings a day starts and ends at (reservation ids), and the modes and times of the legs there, as shown. */
export interface RouteLodgings {
  start: string | null;
  end: string | null;
  startMode: TravelMode | null;
  startMinutes: number | null;
  endMode: TravelMode | null;
  endMinutes: number | null;
}

const query = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) search.set(key, String(value));
  return search.toString();
};

export const photoUrl = (photoName: string, width = 400) => `/api/places/photo?${query({ name: photoName, w: width })}`;
/** A photo of the Immich library through the server, which holds the API key. */
export const libraryPhotoUrl = (assetId: string, size: 'thumbnail' | 'preview' = 'thumbnail') =>
  `/api/photos/assets/${assetId}/thumbnail?${query({ size })}`;
/** The media of a public link, through its own proxies (they serve only the shared trip). */
export const publicUrls = (token: string) => {
  const base = `/api/public/${encodeURIComponent(token)}`;
  const placePhoto = (photoName: string, width: number) => `${base}/place-photo?${query({ name: photoName, w: width })}`;
  return {
    photo: (photoId: string, size: 'thumbnail' | 'preview') => `${base}/photos/${encodeURIComponent(photoId)}?${query({ size })}`,
    placePhoto,
    cover: (cover: TripCover, width: number) =>
      cover.kind === 'google' ? placePhoto(cover.photoName, width) : `${base}/cover?${query({ v: cover.version })}`,
  };
};
/** The trip's cover: a Google photo through the places proxy, an own one (upload or Immich) through the trip. */
export const coverUrl = (tripId: string, cover: TripCover, width: number) =>
  cover.kind === 'google' ? photoUrl(cover.photoName, width) : `/api/trips/${tripId}/cover?${query({ v: cover.version })}`;
export const attachmentUrl = (tripId: string, attachmentId: string) => `/api/trips/${tripId}/attachments/${attachmentId}`;

export type ExportFormat = 'ics' | 'kml' | 'json';

export const api = {
  config: () => request<AppConfig>('/config'),
  me: () => request<{ user: User }>('/auth/me').then((r) => r.user),
  login: (email: string, password: string) =>
    request<{ user: User }>('/auth/login', { method: 'POST', body: { email, password } }).then((r) => r.user),
  register: (email: string, name: string, password: string, setupToken?: string) =>
    request<{ user: User }>('/auth/register', { method: 'POST', body: { email, name, password, setupToken } }).then(
      (r) => r.user,
    ),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  /** Starts linking the signed-in account to the OIDC provider: the provider's page to open. */
  oidcLink: (returnTo: string) =>
    request<{ url: string }>('/auth/oidc/link', { method: 'POST', body: { returnTo } }).then((r) => r.url),
  /** Refused (409) when the account would be left without a way in. */
  oidcUnlink: () => request<void>('/auth/oidc/link', { method: 'DELETE' }),

  apiTokens: () => request<ApiToken[]>('/tokens'),
  createApiToken: (input: CreateApiTokenInput) => request<CreatedApiToken>('/tokens', { method: 'POST', body: input }),
  deleteApiToken: (id: string) => request<void>(`/tokens/${id}`, { method: 'DELETE' }),

  autocomplete: (
    params: { q: string; session?: string; lat?: number; lng?: number; scope?: 'all' | 'regions' },
    signal?: AbortSignal,
  ) => request<AutocompleteSuggestion[]>(`/places/autocomplete?${query(params)}`, { signal }),
  placeDetails: (placeId: string) => request<PlaceDetails>(`/places/${encodeURIComponent(placeId)}`),

  trips: () => request<TripSummary[]>('/trips'),
  trip: (id: string) => request<TripDetail>(`/trips/${id}`),
  createTrip: (input: CreateTripInput) => request<TripMutationResult>('/trips', { method: 'POST', body: input }),
  updateTrip: (id: string, patch: UpdateTripInput) =>
    request<TripMutationResult>(`/trips/${id}`, { method: 'PATCH', body: patch }),
  deleteTrip: (id: string) => request<void>(`/trips/${id}`, { method: 'DELETE' }),
  exportFile: (id: string, format: ExportFormat) => file(`/trips/${id}/export/${format}`),
  createCalendarFeed: (id: string) => request<CalendarFeedResult>(`/trips/${id}/calendar-feed`, { method: 'POST' }),
  deleteCalendarFeed: (id: string) => request<TripMutationResult>(`/trips/${id}/calendar-feed`, { method: 'DELETE' }),
  recommendations: (id: string, category: RecommendationCategory) =>
    request<PlaceSnapshot[]>(`/trips/${id}/recommendations?${query({ category })}`),
  tripStats: (id: string) => request<TripStats>(`/trips/${id}/stats`),
  tripWeather: (id: string) => request<TripWeather>(`/trips/${id}/weather`),

  createSection: (tripId: string, input: CreateSectionInput) =>
    request<TripMutationResult>(`/trips/${tripId}/sections`, { method: 'POST', body: input }),
  updateSection: (tripId: string, sectionId: string, patch: UpdateSectionInput) =>
    request<TripMutationResult>(`/trips/${tripId}/sections/${sectionId}`, { method: 'PATCH', body: patch }),
  deleteSection: (tripId: string, sectionId: string) =>
    request<TripMutationResult>(`/trips/${tripId}/sections/${sectionId}`, { method: 'DELETE' }),
  /** `fixStart` left out: the first place stays first unless the day starts at a lodging. */
  optimizeSection: (tripId: string, sectionId: string, options: { fixStart?: boolean; fixEnd: boolean }) =>
    request<TripMutationResult>(`/trips/${tripId}/sections/${sectionId}/optimize`, { method: 'POST', body: options }),
  /**
   * Legs for the places in exactly this order and the lodgings as given (the client's current view,
   * which may be ahead of the server); null: no such lodging, or the day's mode, or the route's time.
   */
  sectionRoute: (
    tripId: string,
    sectionId: string,
    placeItemIds: string[],
    legModes: (TravelMode | null)[],
    legMinutes: (number | null)[],
    lodgings: RouteLodgings,
  ) =>
    request<SectionRoute>(
      `/trips/${tripId}/sections/${sectionId}/route?${query({
        items: placeItemIds.join(','),
        // Per place; a day without places has none (an empty list would read as one '').
        modes: placeItemIds.length ? legModes.map((m) => m ?? '').join(',') : undefined,
        minutes: placeItemIds.length ? legMinutes.map((m) => m ?? '').join(',') : undefined,
        startLodging: lodgings.start ?? '',
        endLodging: lodgings.end ?? '',
        startMode: lodgings.startMode ?? '',
        startMinutes: lodgings.startMinutes ?? '',
        endMode: lodgings.endMode ?? '',
        endMinutes: lodgings.endMinutes ?? '',
      })}`,
    ),

  createItem: (tripId: string, sectionId: string, input: CreateItemInput) =>
    request<TripMutationResult>(`/trips/${tripId}/sections/${sectionId}/items`, { method: 'POST', body: input }),
  updateItem: (tripId: string, itemId: string, patch: UpdateItemInput) =>
    request<TripMutationResult>(`/trips/${tripId}/items/${itemId}`, { method: 'PATCH', body: patch }),
  deleteItem: (tripId: string, itemId: string) =>
    request<TripMutationResult>(`/trips/${tripId}/items/${itemId}`, { method: 'DELETE' }),
  restoreItem: (tripId: string, itemId: string) =>
    request<TripMutationResult>(`/trips/${tripId}/items/${itemId}/restore`, { method: 'POST' }),
  reorderItems: (tripId: string, input: ReorderItemsInput) =>
    request<TripMutationResult>(`/trips/${tripId}/items/order`, { method: 'PUT', body: input }),

  createReservation: (tripId: string, input: CreateReservationInput) =>
    request<TripMutationResult>(`/trips/${tripId}/reservations`, { method: 'POST', body: input }),
  updateReservation: (tripId: string, id: string, patch: UpdateReservationInput) =>
    request<TripMutationResult>(`/trips/${tripId}/reservations/${id}`, { method: 'PATCH', body: patch }),
  deleteReservation: (tripId: string, id: string) =>
    request<TripMutationResult>(`/trips/${tripId}/reservations/${id}`, { method: 'DELETE' }),

  createExpense: (tripId: string, input: CreateExpenseInput) =>
    request<TripMutationResult>(`/trips/${tripId}/expenses`, { method: 'POST', body: input }),
  updateExpense: (tripId: string, id: string, patch: UpdateExpenseInput) =>
    request<TripMutationResult>(`/trips/${tripId}/expenses/${id}`, { method: 'PATCH', body: patch }),
  deleteExpense: (tripId: string, id: string) =>
    request<TripMutationResult>(`/trips/${tripId}/expenses/${id}`, { method: 'DELETE' }),

  tripActivity: (tripId: string) => request<TripActivity>(`/trips/${tripId}/activity`),
  createTrack: (tripId: string, input: CreateTrackInput) =>
    request<TripMutationResult>(`/trips/${tripId}/tracks`, { method: 'POST', body: input }),
  deleteTrack: (tripId: string, id: string) => request<TripMutationResult>(`/trips/${tripId}/tracks/${id}`, { method: 'DELETE' }),
  setLegLines: (tripId: string, input: LegLinesInput) =>
    request<TripMutationResult>(`/trips/${tripId}/leg-lines`, { method: 'PUT', body: input }),
  /** With a leg's ends, the lines stopping near them come first. */
  transitLines: (from: LatLng, to: LatLng) =>
    request<TransitLine[]>(`/transit/lines?fromLat=${from.lat}&fromLng=${from.lng}&toLat=${to.lat}&toLng=${to.lng}`),
  transitOptions: (from: LatLng, to: LatLng) =>
    request<TransitPlan[]>(`/transit/options?fromLat=${from.lat}&fromLng=${from.lng}&toLat=${to.lat}&toLng=${to.lng}`),
  setDayMetrics: (tripId: string, date: string, input: DayMetricsInput) =>
    request<TripMutationResult>(`/trips/${tripId}/days/${date}/metrics`, { method: 'PUT', body: input }),
  importActivity: (tripId: string, payload: ImportPayload) =>
    request<TripMutationResult>(`/trips/${tripId}/imports`, { method: 'POST', body: payload }),
  clearImport: (tripId: string, source: ImportSource) =>
    request<TripMutationResult>(`/trips/${tripId}/imports/${source}`, { method: 'DELETE' }),

  uploadAttachment: (tripId: string, file: File, reservationId?: string) => {
    const form = new FormData();
    form.append('file', file);
    const suffix = reservationId ? `?${query({ reservationId })}` : '';
    return request<TripMutationResult>(`/trips/${tripId}/attachments${suffix}`, { method: 'POST', body: form });
  },
  deleteAttachment: (tripId: string, id: string) =>
    request<TripMutationResult>(`/trips/${tripId}/attachments/${id}`, { method: 'DELETE' }),

  setCover: (tripId: string, input: SetCoverInput) =>
    request<TripMutationResult>(`/trips/${tripId}/cover`, { method: 'PUT', body: input }),
  uploadCover: (tripId: string, image: Blob, filename: string) => {
    const form = new FormData();
    form.append('file', image, filename);
    return request<TripMutationResult>(`/trips/${tripId}/cover/upload`, { method: 'POST', body: form });
  },
  setCoverPosition: (tripId: string, position: number) =>
    request<TripMutationResult>(`/trips/${tripId}/cover`, { method: 'PATCH', body: { position } }),
  resetCover: (tripId: string) => request<TripMutationResult>(`/trips/${tripId}/cover`, { method: 'DELETE' }),

  savedPlaces: () => request<SavedPlace[]>('/saved-places'),
  savePlace: (input: CreateSavedPlaceInput) => request<SavedPlace>('/saved-places', { method: 'POST', body: input }),
  updateSavedPlace: (id: string, notes: string) =>
    request<SavedPlace>(`/saved-places/${id}`, { method: 'PATCH', body: { notes } }),
  deleteSavedPlace: (id: string) => request<void>(`/saved-places/${id}`, { method: 'DELETE' }),

  createShareLink: (tripId: string, notes: boolean) =>
    request<ShareLinkResult>(`/trips/${tripId}/share`, { method: 'POST', body: { notes } }),
  deleteShareLink: (tripId: string) => request<TripMutationResult>(`/trips/${tripId}/share`, { method: 'DELETE' }),
  publicTrip: (token: string) => request<PublicTrip>(`/public/${encodeURIComponent(token)}`),
  publicPlaceDetails: (token: string, placeId: string) =>
    request<PlaceDetails>(`/public/${encodeURIComponent(token)}/places/${encodeURIComponent(placeId)}`),

  photoAlbums: () => request<PhotoAlbum[]>('/photos/albums'),
  albumPhotos: (albumId: string) => request<PhotoAsset[]>(`/photos/albums/${albumId}`),
  savePhotos: (tripId: string, input: SavePhotosInput) =>
    request<TripMutationResult>(`/trips/${tripId}/photos`, { method: 'PUT', body: input }),
  hidePhotos: (tripId: string, input: HidePhotosInput) =>
    request<TripMutationResult>(`/trips/${tripId}/photos`, { method: 'PATCH', body: input }),
  deletePhoto: (tripId: string, photoId: string) =>
    request<TripMutationResult>(`/trips/${tripId}/photos/${photoId}`, { method: 'DELETE' }),
};
