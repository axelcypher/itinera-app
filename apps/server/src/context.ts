import type { FastifyRequest } from 'fastify';
import type { Trip, TripMutationResult, User } from '@itinera/shared';
import type { OidcClient } from './auth/oidc';
import type { AuthStore } from './auth/store';
import type { ApiTokenStore } from './auth/tokens';
import type { Config } from './config';
import type { Db } from './db/database';
import { HttpError } from './http/errors';
import type { PhotoLibrary } from './photos/immich';
import type { PlacesService } from './places/service';
import type { SavedPlacesStore } from './saved/store';
import type { TripActivityStore } from './trips/activity-store';
import type { TripExtrasStore } from './trips/extras-store';
import type { TripStore } from './trips/store';
import type { UploadStorage } from './uploads/storage';
import type { WeatherService } from './weather/service';

export interface AppContext {
  config: Config;
  db: Db;
  auth: AuthStore;
  tokens: ApiTokenStore;
  trips: TripStore;
  extras: TripExtrasStore;
  activity: TripActivityStore;
  places: PlacesService;
  saved: SavedPlacesStore;
  /** Null when no photo library is set up. */
  photos: PhotoLibrary | null;
  uploads: UploadStorage;
  /** Null when no OpenID Connect provider is set up. */
  oidc: OidcClient | null;
  weather: WeatherService;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
    /** The request came with a read-only access token: it may only read. */
    readOnlyToken: boolean;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireUser(request: FastifyRequest): User {
  if (!request.user) throw new HttpError(401, 'unauthenticated', 'Bitte anmelden');
  return request.user;
}

/** Path ids that are not UUIDs cannot exist; answering 404 keeps malformed ids away from the database. */
export function idParam(request: FastifyRequest, name: string): string {
  const value = (request.params as Record<string, string | undefined>)[name];
  if (!value || !UUID.test(value)) throw new HttpError(404, 'not_found', 'Nicht gefunden');
  return value.toLowerCase();
}

/** The trip from the :tripId path parameter, owned by the signed-in user. */
export function requireTrip(ctx: AppContext, request: FastifyRequest): Trip {
  const user = requireUser(request);
  const trip = ctx.trips.findTrip(user.id, idParam(request, 'tripId'));
  if (!trip) throw new HttpError(404, 'not_found', 'Reise nicht gefunden');
  return trip;
}

/** Every change inside a trip answers with the whole updated trip (and the id of a created record). */
export function tripResult(ctx: AppContext, tripId: string, id?: string): TripMutationResult {
  ctx.trips.touch(tripId);
  return { trip: ctx.trips.getTripDetail(tripId), ...(id ? { id } : {}) };
}

/** For routes that spend Google quota: a runaway client should not run up the bill. */
export const GOOGLE_RATE_LIMIT = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };
/**
 * Opening a trip asks for every planned day's legs at once (up to 90 days), mostly answered from the
 * server's route cache. Uncached legs are what costs money; those are bounded by the 100-place cap per
 * request and cached for 30 days afterwards.
 */
export const ROUTE_RATE_LIMIT = { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } };
/** Every image on a page is one request; a big trip on a cold cache easily needs more than 120. */
export const PHOTO_RATE_LIMIT = { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } };
