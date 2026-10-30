import type { FastifyInstance } from 'fastify';
import { photoStats, type PhotoStats, type TripStats } from '@itinera/shared';
import { requireTrip, requireUser, type AppContext } from '../context';
import { PhotoLibraryError } from '../photos/immich';
import { LIBRARY_RATE_LIMIT, mayUsePhotos } from './photos';

/** Reading a big album takes Immich a few seconds; what it holds rarely changes while the map is open. */
export const ALBUM_CACHE_MS = 10 * 60 * 1000;
export const ALBUM_CACHE_SIZE = 20;

interface CachedAlbum {
  at: number;
  /** Shared by requests that arrive while Immich is still answering. */
  stats: Promise<PhotoStats | null>;
}

export async function statsRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // Only the aggregates are kept (a few hundred cells instead of thousands of photos), per server process.
  const albums = new Map<string, CachedAlbum>();

  const albumStats = (albumId: string): Promise<PhotoStats | null> => {
    const cached = albums.get(albumId);
    if (cached && Date.now() - cached.at < ALBUM_CACHE_MS) return cached.stats;
    albums.delete(albumId);
    const stats = ctx.photos!.albumPhotos(albumId).then((photos) => (photos ? photoStats(photos) : null));
    albums.set(albumId, { at: Date.now(), stats });
    // A failure is not remembered: the next look at the map asks Immich again.
    stats.catch(() => {
      if (albums.get(albumId)?.stats === stats) albums.delete(albumId);
    });
    // The oldest entry goes first (a Map keeps insertion order).
    if (albums.size > ALBUM_CACHE_SIZE) albums.delete(albums.keys().next().value!);
    return stats;
  };

  // The photo side of the map's statistics: heat and numbers of the trip's album, where it has one and its
  // owner may use the library. Everything else (and the heat without photos) the client has in the trip.
  app.get('/api/trips/:tripId/stats', LIBRARY_RATE_LIMIT, async (request): Promise<TripStats> => {
    const trip = ctx.trips.getTripDetail(requireTrip(ctx, request).id);
    if (!trip.photoAlbumId || !ctx.photos || !mayUsePhotos(ctx, requireUser(request))) {
      return { photos: null, photosError: null };
    }
    try {
      const photos = await albumStats(trip.photoAlbumId);
      return { photos, photosError: photos ? null : 'Das verknüpfte Album gibt es in Immich nicht mehr' };
    } catch (error) {
      if (!(error instanceof PhotoLibraryError)) throw error;
      // The map still has the plan; Immich's own text can name hosts, so it is only logged.
      request.log.warn({ upstreamStatus: error.upstreamStatus, upstream: error.upstreamDetail }, 'photo library failed');
      return { photos: null, photosError: error.message };
    }
  });
}
