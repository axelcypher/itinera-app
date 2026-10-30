import type { FastifyBaseLogger } from 'fastify';
import {
  FLIGHT_ESTIMATE_METERS,
  haversineMeters,
  type AutocompleteSuggestion,
  type LatLng,
  type PlaceDetails,
  type PlacePhoto,
  type PlaceSnapshot,
  type TravelMode,
} from '@itinera/shared';
import type { Db } from '../db/database';
import { HttpError } from '../http/errors';
import { estimateRoute } from './estimate';
import { ProviderError, type AutocompleteRequest, type DetailLevel, type PlacesProvider, type RouteResult } from './provider';

const DAY_MS = 86_400_000;
const DETAILS_TTL_MS = 7 * DAY_MS;
const SEARCH_TTL_MS = 7 * DAY_MS;
const ROUTE_TTL_MS = 30 * DAY_MS;
/** Legs Google could not route are retried after a day, not on every view. */
const NO_ROUTE_TTL_MS = DAY_MS;
/**
 * Transit is always asked for the next 10:00, so "no connection" hardly changes from one day to the
 * next (Google has no transit data for whole regions): asked again after a week.
 */
const TRANSIT_NO_ROUTE_TTL_MS = 7 * DAY_MS;
/**
 * Beyond this straight-line distance a transit leg is a flight (Frankfurt → Doha) or an overnight
 * train: no car route stands in for it, which would cost a Routes call and show a days-long drive as
 * if it were the real thing; its estimate assumes a flight. Long Shinkansen legs (Tokyo → Hakata,
 * about 880 km) stay below it.
 */
const MAX_FALLBACK_METERS = FLIGHT_ESTIMATE_METERS;
const PHOTO_TTL_MS = 60 * 60 * 1000;
const PHOTO_CACHE_LIMIT = 2000;
const PHOTO_NAME = /^places\/([A-Za-z0-9_-]+)\/photos\/[A-Za-z0-9_-]+$/;

export interface RoutedLeg extends RouteResult {
  estimated: boolean;
  /** The mode whose route stands in for the requested one, null when the leg is the requested mode's. */
  fallbackMode: TravelMode | null;
}

type CachedRoute = RouteResult | { none: true };

export function toSnapshot(place: PlaceDetails): PlaceSnapshot {
  return {
    placeId: place.placeId,
    name: place.name,
    address: place.address,
    lat: place.lat,
    lng: place.lng,
    rating: place.rating,
    ratingCount: place.ratingCount,
    photoName: place.photoName,
    category: place.category,
    googleMapsUri: place.googleMapsUri,
  };
}

/** Google lookups with a persistent cache in front, so repeated views of a trip cost nothing. */
export class PlacesService {
  private readonly photoCache = new Map<string, { url: string; expires: number }>();
  /** Running place refreshes, so parallel requests for one stale photo (several sizes) cost one lookup. */
  private readonly refreshing = new Map<string, Promise<PlaceDetails | null>>();

  constructor(
    private readonly db: Db,
    private readonly provider: PlacesProvider,
    private readonly language: string,
    private readonly log: FastifyBaseLogger,
  ) {}

  get providerName() {
    return this.provider.name;
  }

  private cacheGet<T>(key: string, ttlMs: number): T | undefined {
    const row = this.db.prepare('SELECT data_json, fetched_at FROM api_cache WHERE cache_key = ?').get(key) as
      { data_json: string; fetched_at: string } | undefined;
    if (!row || Date.now() - Date.parse(row.fetched_at) > ttlMs) return undefined;
    return JSON.parse(row.data_json) as T;
  }

  private cacheSet(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO api_cache (cache_key, data_json, fetched_at) VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET data_json = excluded.data_json, fetched_at = excluded.fetched_at`,
      )
      .run(key, JSON.stringify(value), new Date().toISOString());
  }

  pruneCache(maxAgeMs = ROUTE_TTL_MS): number {
    const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
    return this.db.prepare('DELETE FROM api_cache WHERE fetched_at < ?').run(cutoff).changes;
  }

  private async call<T>(what: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof ProviderError) {
        this.log.warn({ upstreamStatus: error.upstreamStatus, upstream: error.upstreamDetail, what }, 'places provider failed');
        const status = this.provider.name === 'disabled' ? 503 : 502;
        throw new HttpError(status, 'places_unavailable', error.message);
      }
      throw error;
    }
  }

  autocomplete(req: AutocompleteRequest): Promise<AutocompleteSuggestion[]> {
    return this.call('autocomplete', () => this.provider.autocomplete(req));
  }

  private detailsKey = (level: DetailLevel, placeId: string) => `details:${level}:${this.language}:${placeId}`;

  /** Full details answer snapshot requests too, so an expanded card never costs a second lookup. */
  async details(placeId: string, sessionToken?: string, level: DetailLevel = 'full'): Promise<PlaceDetails | null> {
    const cached =
      this.cacheGet<PlaceDetails>(this.detailsKey('full', placeId), DETAILS_TTL_MS) ??
      (level === 'snapshot' ? this.cacheGet<PlaceDetails>(this.detailsKey('snapshot', placeId), DETAILS_TTL_MS) : undefined);
    if (cached) return cached;
    const place = await this.call('details', () => this.provider.details(placeId, sessionToken, level));
    if (place) this.cacheSet(this.detailsKey(level, placeId), place);
    return place;
  }

  async requireDetails(placeId: string, sessionToken?: string, level: DetailLevel = 'full'): Promise<PlaceDetails> {
    const place = await this.details(placeId, sessionToken, level);
    if (!place) throw new HttpError(404, 'place_not_found', 'Ort bei Google nicht gefunden');
    return place;
  }

  /** What an item, destination or reservation stores: the cheap field set. */
  async requireSnapshot(placeId: string, sessionToken?: string): Promise<PlaceSnapshot> {
    return toSnapshot(await this.requireDetails(placeId, sessionToken, 'snapshot'));
  }

  async textSearch(query: string, bias?: LatLng): Promise<PlaceDetails[]> {
    const biasKey = bias ? `${bias.lat.toFixed(2)},${bias.lng.toFixed(2)}` : 'none';
    const key = `search:${this.language}:${biasKey}:${query.toLocaleLowerCase('de')}`;
    const cached = this.cacheGet<PlaceDetails[]>(key, SEARCH_TTL_MS);
    if (cached) return cached;
    const places = await this.call('textSearch', () => this.provider.textSearch({ query, bias }));
    this.cacheSet(key, places);
    return places;
  }

  /**
   * Resolves a photo to a short-lived URL. Stored photo names expire at Google; when one no longer
   * resolves, the place's current first photo is used (from the details cache if that already has a
   * newer one, otherwise from one fresh lookup). The new name is then remembered as an alias and
   * written into stored places and trip covers, so an expired name costs one lookup, not one per view.
   */
  async photoUrl(photoName: string, maxWidth: number): Promise<string | null> {
    const key = `${photoName}@${maxWidth}`;
    const hit = this.photoCache.get(key);
    if (hit && hit.expires > Date.now()) return hit.url;

    // A place that has no photo any more is remembered for a day instead of being looked up per view.
    if (this.cacheGet<true>(`photo-missing:${photoName}`, DAY_MS)) return null;
    const alias = this.cacheGet<string>(`photo-alias:${photoName}`, DETAILS_TTL_MS);
    const name = alias ?? photoName;
    let url = await this.call('photo', () => this.provider.photoUrl(name, maxWidth));
    const placeId = PHOTO_NAME.exec(name)?.[1];
    // An alias proves the name was ours once (its rows have been renamed since). The table scan of
    // isKnownPhoto runs only for photos that did not resolve.
    if (!url && placeId && this.provider.name === 'google' && (alias !== undefined || this.isKnownPhoto(photoName))) {
      const cached =
        this.cacheGet<PlaceDetails>(this.detailsKey('full', placeId), DETAILS_TTL_MS) ??
        this.cacheGet<PlaceDetails>(this.detailsKey('snapshot', placeId), DETAILS_TTL_MS);
      let fresh = cached?.photoName && cached.photoName !== name ? cached : await this.refreshPlace(placeId);
      if (fresh?.photoName && fresh.photoName !== name) {
        url = await this.call('photo', () => this.provider.photoUrl(fresh!.photoName!, maxWidth));
        if (!url && fresh === cached) {
          // The cached details' photo has expired as well: only a fresh lookup can help.
          fresh = await this.refreshPlace(placeId);
          if (fresh?.photoName && fresh.photoName !== name) {
            url = await this.call('photo', () => this.provider.photoUrl(fresh!.photoName!, maxWidth));
          }
        }
        if (url && fresh?.photoName) {
          // Rows may hold the requested name or an alias that has expired in turn.
          const credit = fresh.photos?.find((p) => p.name === fresh!.photoName)?.attributions ?? [];
          this.renamePhoto(photoName, fresh.photoName, credit);
          if (name !== photoName) this.renamePhoto(name, fresh.photoName, credit);
        }
      }
    }
    // Remembered for a day either way: a place without photos, or a name the server never handed
    // out, must not cost a media call (and a table scan) on every view.
    if (!url && this.provider.name === 'google') this.cacheSet(`photo-missing:${photoName}`, true);
    if (!url) return null;
    if (this.photoCache.size >= PHOTO_CACHE_LIMIT) {
      // Maps iterate in insertion order: drop the oldest entry.
      const oldest = this.photoCache.keys().next().value;
      if (oldest !== undefined) this.photoCache.delete(oldest);
    }
    this.photoCache.set(key, { url, expires: Date.now() + PHOTO_TTL_MS });
    return url;
  }

  /**
   * Only names this server has handed out (stored places, covers, cached details or searches) are
   * worth a billed refresh; made-up names just get no photo.
   */
  /** The photo names this server has handed out for a place (from its cached details); no lookup. */
  cachedPhotoNames(placeId: string): string[] {
    return this.cachedDetails(placeId).flatMap((d) => [...(d.photoName ? [d.photoName] : []), ...d.photos.map((p) => p.name)]);
  }

  /** A photo of the place's cached details, with its authors; no lookup. */
  cachedPhoto(placeId: string, photoName: string): PlacePhoto | undefined {
    for (const details of this.cachedDetails(placeId)) {
      const photo = details.photos.find((p) => p.name === photoName);
      if (photo) return photo;
    }
    return undefined;
  }

  private cachedDetails(placeId: string): PlaceDetails[] {
    return [
      this.cacheGet<PlaceDetails>(this.detailsKey('full', placeId), DETAILS_TTL_MS),
      this.cacheGet<PlaceDetails>(this.detailsKey('snapshot', placeId), DETAILS_TTL_MS),
    ].filter((d): d is PlaceDetails => d !== undefined);
  }

  private isKnownPhoto(photoName: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 FROM trips WHERE cover_photo_name = ?
         UNION ALL SELECT 1 FROM items WHERE json_extract(place_json, '$.photoName') = ?
         UNION ALL SELECT 1 FROM reservations WHERE json_extract(place_json, '$.photoName') = ?
         UNION ALL SELECT 1 FROM saved_places WHERE json_extract(place_json, '$.photoName') = ?
         UNION ALL SELECT 1 FROM api_cache WHERE instr(data_json, ?) > 0
         LIMIT 1`,
      )
      .get(photoName, photoName, photoName, photoName, JSON.stringify(photoName));
    return row !== undefined;
  }

  private refreshPlace(placeId: string): Promise<PlaceDetails | null> {
    const running = this.refreshing.get(placeId);
    if (running) return running;
    const lookup = this.call('details', () => this.provider.details(placeId, undefined, 'snapshot'))
      .then((fresh) => {
        if (fresh) this.cacheSet(this.detailsKey('snapshot', placeId), fresh);
        return fresh;
      })
      .finally(() => this.refreshing.delete(placeId));
    this.refreshing.set(placeId, lookup);
    return lookup;
  }

  /** `credit`: the new photo's authors, for a trip cover. */
  private renamePhoto(oldName: string, newName: string, credit: PlacePhoto['attributions']): void {
    this.cacheSet(`photo-alias:${oldName}`, newName);
    this.db.transaction(() => {
      for (const table of ['items', 'reservations', 'saved_places'] as const) {
        this.db
          .prepare(
            `UPDATE ${table} SET place_json = json_set(place_json, '$.photoName', ?) WHERE json_extract(place_json, '$.photoName') = ?`,
          )
          .run(newName, oldName);
      }
      // Another picture now, possibly another crop: a chosen cover starts in the middle again.
      this.db
        .prepare(
          `UPDATE trips SET cover_photo_name = ?, cover_credit = ?,
             cover_position = CASE cover_kind WHEN 'google' THEN 50 ELSE cover_position END
           WHERE cover_photo_name = ?`,
        )
        .run(newName, JSON.stringify(credit), oldName);
    })();
  }

  /**
   * Always answers: a failed or unsupported Routes call degrades to a marked estimate rather than
   * breaking the day. Google has no transit data for many regions (Japan among them), so a transit
   * leg it cannot route takes the car route instead of a straight line, marked as such (up to
   * flight distances, which keep the estimate).
   */
  async route(origin: LatLng, destination: LatLng, mode: TravelMode): Promise<RoutedLeg> {
    const result = await this.lookupRoute(origin, destination, mode);
    if (result) return { ...result, estimated: false, fallbackMode: null };
    if (result === null && mode === 'TRANSIT' && haversineMeters(origin, destination) <= MAX_FALLBACK_METERS) {
      const drive = await this.lookupRoute(origin, destination, 'DRIVE');
      if (drive) return { ...drive, estimated: false, fallbackMode: 'DRIVE' };
    }
    return { ...estimateRoute(origin, destination, mode), estimated: true, fallbackMode: null };
  }

  /** A leg from the cache or Google: null when Google has no route for it, undefined when the lookup failed. */
  private async lookupRoute(origin: LatLng, destination: LatLng, mode: TravelMode): Promise<RouteResult | null | undefined> {
    const coord = (p: LatLng) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
    const key = `route:${mode}:${coord(origin)}:${coord(destination)}`;
    const cached = this.cacheGet<CachedRoute>(key, ROUTE_TTL_MS);
    if (cached && !('none' in cached)) return cached;
    if (cached && this.cacheGet<CachedRoute>(key, mode === 'TRANSIT' ? TRANSIT_NO_ROUTE_TTL_MS : NO_ROUTE_TTL_MS)) return null;
    try {
      const result = await this.provider.route(origin, destination, mode);
      this.cacheSet(key, result ?? { none: true });
      return result;
    } catch (error) {
      // Not cached: an outage should be retried on the next view.
      this.log.warn({ err: error, mode }, 'route lookup failed, using estimate');
      return undefined;
    }
  }
}
