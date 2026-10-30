import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hidePhotosSchema, savePhotosSchema, type PhotoAlbum, type PhotoAsset, type User } from '@itinera/shared';
import { idParam, requireTrip, requireUser, tripResult, type AppContext } from '../context';
import { badRequest, HttpError, notFound, parse } from '../http/errors';
import { PhotoLibraryError, type PhotoLibrary } from '../photos/immich';
import { TripCovers } from '../trips/covers';

/** Browsing an album loads one thumbnail per photo; scrolling through a big one quickly needs a few hundred. */
const THUMBNAIL_RATE_LIMIT = { config: { rateLimit: { max: 3000, timeWindow: '1 minute' } } };
export const LIBRARY_RATE_LIMIT = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };

const thumbnailQuerySchema = z.object({ size: z.enum(['thumbnail', 'preview']).default('thumbnail') });

/** The library belongs to whoever runs the server: the accounts in IMMICH_USERS, by default the first one. */
export function mayUsePhotos(ctx: AppContext, user: User): boolean {
  const photos = ctx.config.photos;
  if (!photos || !ctx.photos) return false;
  return photos.users ? photos.users.includes(user.email.toLowerCase()) : ctx.auth.firstUserId() === user.id;
}

/** A call to the library; Immich's own error text can name hosts and users, so it is only logged. */
export async function libraryCall<T>(request: FastifyRequest, what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!(error instanceof PhotoLibraryError)) throw error;
    request.log.warn({ upstreamStatus: error.upstreamStatus, upstream: error.upstreamDetail, what }, 'photo library failed');
    throw new HttpError(502, 'photos_unavailable', error.message);
  }
}

export async function photoRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const requireLibrary = (request: FastifyRequest): PhotoLibrary => {
    const user = requireUser(request);
    if (!ctx.photos) throw new HttpError(503, 'photos_unavailable', 'Keine Fotobibliothek (Immich) eingerichtet');
    if (!mayUsePhotos(ctx, user))
      throw new HttpError(403, 'forbidden', 'Die Fotobibliothek ist für dieses Konto nicht freigegeben');
    return ctx.photos;
  };

  const covers = new TripCovers(ctx.db);

  /** An Immich cover must come from the trip's album: one no longer in it goes back to the destination's photo. */
  const dropAlbumCover = async (request: FastifyRequest, tripId: string, album: Set<string>) => {
    const stored = covers.find(tripId);
    if (stored?.kind !== 'immich' || !stored.ref || album.has(stored.ref)) return;
    const previous = await covers.resetToDestination(tripId, ctx.places, stored.ref);
    if (previous) await ctx.uploads.removeQuietly(previous, request.log);
  };

  const albumPhotos = async (request: FastifyRequest, library: PhotoLibrary, albumId: string): Promise<PhotoAsset[]> => {
    const photos = await libraryCall(request, 'album', () => library.albumPhotos(albumId));
    if (!photos) throw notFound('Album');
    return photos;
  };

  app.get('/api/photos/albums', LIBRARY_RATE_LIMIT, async (request): Promise<PhotoAlbum[]> => {
    const library = requireLibrary(request);
    const albums = await libraryCall(request, 'albums', () => library.albums());
    // Newest trips first; albums without photos last.
    return albums.sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? '') || a.name.localeCompare(b.name, 'de'));
  });

  app.get('/api/photos/albums/:albumId', LIBRARY_RATE_LIMIT, async (request): Promise<PhotoAsset[]> => {
    const library = requireLibrary(request);
    return albumPhotos(request, library, idParam(request, 'albumId'));
  });

  app.get('/api/photos/assets/:assetId/thumbnail', THUMBNAIL_RATE_LIMIT, async (request, reply) => {
    const library = requireLibrary(request);
    const assetId = idParam(request, 'assetId');
    const { size } = parse(thumbnailQuerySchema, request.query);
    const image = await libraryCall(request, 'thumbnail', () => library.thumbnail(assetId, size));
    if (!image) throw notFound('Foto');
    // A rendition of a photo never changes; private, because it is the user's own picture.
    return reply.header('Cache-Control', 'private, max-age=604800, immutable').type(image.contentType).send(image.data);
  });

  // Replaces the trip's assignments. Only photos of the album are accepted, with the time Immich has for them;
  // a photo keeps its hidden flag unless the assignment gives one.
  app.put('/api/trips/:tripId/photos', LIBRARY_RATE_LIMIT, async (request) => {
    const trip = requireTrip(ctx, request);
    const input = parse(savePhotosSchema, request.body);
    if (input.albumId === null) {
      // Unlinking works without the library, e.g. after Immich was switched off.
      ctx.trips.replacePhotos(trip.id, null, []);
      await dropAlbumCover(request, trip.id, new Set());
      return tripResult(ctx, trip.id);
    }
    const library = requireLibrary(request);
    const photos = new Map((await albumPhotos(request, library, input.albumId)).map((p) => [p.id, p]));
    const missing = input.assignments.find((a) => !photos.has(a.assetId));
    if (missing) throw badRequest('Ein Foto gehört nicht (mehr) zu diesem Album – bitte neu laden');
    ctx.trips.replacePhotos(
      trip.id,
      input.albumId,
      input.assignments.map((a) => ({ ...a, takenAt: photos.get(a.assetId)!.takenAt })),
    );
    await dropAlbumCover(request, trip.id, new Set(photos.keys()));
    return tripResult(ctx, trip.id);
  });

  // Hiding is the owner's choice for the presentation and the link; like removing, it needs no library.
  app.patch('/api/trips/:tripId/photos', async (request) => {
    const trip = requireTrip(ctx, request);
    const { photoIds, hidden } = parse(hidePhotosSchema, request.body);
    ctx.trips.setPhotosHidden(trip.id, photoIds, hidden);
    return tripResult(ctx, trip.id);
  });

  app.delete('/api/trips/:tripId/photos/:photoId', async (request) => {
    const trip = requireTrip(ctx, request);
    if (!ctx.trips.removePhoto(trip.id, idParam(request, 'photoId'))) throw notFound('Foto');
    return tripResult(ctx, trip.id);
  });
}
