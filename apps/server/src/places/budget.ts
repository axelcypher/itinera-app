import type { FastifyBaseLogger } from 'fastify';
import type { AutocompleteSuggestion, LatLng, PlaceDetails, TravelMode } from '@itinera/shared';
import type { Db } from '../db/database';
import {
  ProviderError,
  type AutocompleteRequest,
  type DetailLevel,
  type PlacesProvider,
  type RouteResult,
  type TextSearchRequest,
} from './provider';

/**
 * Which allowance a call counts against. Place lookups (details, search, photos) are the ones Google
 * bills from the first thousand a month on; autocomplete and routes have far larger free allowances
 * and their own daily ceiling, so a long day of routing cannot use up the photos.
 */
export type GoogleBucket = 'places' | 'photos' | 'autocomplete' | 'routes';

export interface GoogleLimits {
  /** Place lookups per UTC day; 0 = no Google place lookups at all. */
  placesPerDay: number;
  /** Place lookups per UTC month. */
  placesPerMonth: number;
  autocompletePerDay: number;
  autocompletePerMonth: number;
  routesPerDay: number;
  routesPerMonth: number;
}

export const LIMIT_MESSAGE = 'Tageslimit für Google-Abrufe erreicht, morgen geht es weiter';
export const MONTHLY_LIMIT_MESSAGE = 'Monatslimit für Google-Abrufe erreicht, im nächsten Monat geht es weiter';

/** Thrown past a limit; the routes answer it with 429 instead of "Google unavailable". */
export class GoogleLimitError extends ProviderError {
  constructor(message: string, bucket: GoogleBucket) {
    super(message, 429, `${bucket} limit reached`);
  }
}

/**
 * Counts every billed Google request in the database and refuses them past the configured limits:
 * a hard cap on what Itinera can spend, whatever a view, a bug or an agent asks for.
 */
export class GoogleUsage {
  constructor(
    private readonly db: Db,
    private readonly limits: GoogleLimits,
    private readonly log: FastifyBaseLogger,
  ) {}

  private read(key: string): number {
    const row = this.db.prepare('SELECT data_json FROM api_cache WHERE cache_key = ?').get(key) as
      { data_json: string } | undefined;
    return row ? Number(JSON.parse(row.data_json)) || 0 : 0;
  }

  private add(key: string, value: number): void {
    this.db
      .prepare(
        `INSERT INTO api_cache (cache_key, data_json, fetched_at) VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET data_json = excluded.data_json, fetched_at = excluded.fetched_at`,
      )
      .run(key, JSON.stringify(value), new Date().toISOString());
  }

  /** Today's and this month's counts of a bucket. */
  used(bucket: GoogleBucket, now = new Date()): { day: number; month: number } {
    const { dayKey, monthKey } = keys(bucket, now);
    return { day: this.read(dayKey), month: this.read(monthKey) };
  }

  /** Counts one request, or throws when it would go past a limit (then nothing is counted). */
  spend(bucket: GoogleBucket, what: string, now = new Date()): void {
    const { dayKey, monthKey } = keys(bucket, now);
    const perDay =
      bucket === 'places' || bucket === 'photos'
        ? this.limits.placesPerDay
        : bucket === 'autocomplete'
          ? this.limits.autocompletePerDay
          : this.limits.routesPerDay;
    const perMonth =
      bucket === 'places' || bucket === 'photos'
        ? this.limits.placesPerMonth
        : bucket === 'autocomplete'
          ? this.limits.autocompletePerMonth
          : this.limits.routesPerMonth;
    const allowed = this.db.transaction(() => {
      const day = this.read(dayKey);
      const month = this.read(monthKey);
      if (day >= perDay || month >= perMonth) return { ok: false as const, day, month };
      this.add(dayKey, day + 1);
      this.add(monthKey, month + 1);
      return { ok: true as const, day: day + 1, month: month + 1 };
    })();
    if (!allowed.ok) {
      this.log.warn({ google: what, bucket, day: allowed.day, month: allowed.month }, 'google api limit reached');
      throw new GoogleLimitError(allowed.month >= perMonth ? MONTHLY_LIMIT_MESSAGE : LIMIT_MESSAGE, bucket);
    }
    // One line per billed request, so the spend can be read from the logs.
    this.log.info({ google: what, bucket, day: allowed.day, month: allowed.month }, 'google api call');
  }
}

function keys(bucket: GoogleBucket, now: Date) {
  const day = now.toISOString().slice(0, 10);
  return { dayKey: `usage:day:${day}:${bucket}`, monthKey: `usage:month:${day.slice(0, 7)}:${bucket}` };
}

/** The Google provider behind the usage limits. */
export class LimitedPlacesProvider implements PlacesProvider {
  constructor(
    private readonly inner: PlacesProvider,
    private readonly usage: GoogleUsage,
  ) {}

  get name() {
    return this.inner.name;
  }

  async autocomplete(request: AutocompleteRequest): Promise<AutocompleteSuggestion[]> {
    this.usage.spend('autocomplete', 'autocomplete');
    return this.inner.autocomplete(request);
  }

  async details(placeId: string, sessionToken?: string, level: DetailLevel = 'full'): Promise<PlaceDetails | null> {
    this.usage.spend('places', `details:${level}`);
    return this.inner.details(placeId, sessionToken, level);
  }

  async textSearch(request: TextSearchRequest): Promise<PlaceDetails[]> {
    this.usage.spend('places', 'textSearch');
    return this.inner.textSearch(request);
  }

  async photoUrl(photoName: string, maxWidth: number): Promise<string | null> {
    this.usage.spend('photos', 'photo');
    return this.inner.photoUrl(photoName, maxWidth);
  }

  async route(origin: LatLng, destination: LatLng, mode: TravelMode): Promise<RouteResult | null> {
    this.usage.spend('routes', `route:${mode}`);
    return this.inner.route(origin, destination, mode);
  }
}
