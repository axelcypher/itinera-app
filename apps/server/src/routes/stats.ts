import type { FastifyInstance } from 'fastify';
import { photoCounts, photoHeat, placeHeat, type HeatCell, type TripStats } from '@itinera/shared';
import { requireTrip, requireUser, type AppContext } from '../context';
import { PhotoLibraryError } from '../photos/immich';
import { LIBRARY_RATE_LIMIT, mayUsePhotos } from './photos';

/** Reading a big album takes Immich a few seconds; what it holds rarely changes while the map is open. */
const ALBUM_CACHE_MS = 10 * 60 * 1000;
const ALBUM_CACHE_SIZE = 20;

interface AlbumStats {
  heat: HeatCell[];
  photos: NonNullable<TripStats['photos']>;
}

interface CachedAlbum {
  at: number;
  /** Shared by requests that arrive while Immich is still answering. */
  stats: Promise<AlbumStats | null>;
}

export async function statsRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // Only the aggregates are kept (a few hundred cells instead of thousands of photos), per server process.
  const albums = new Map<string, CachedAlbum>();

  const albumStats = (albumId: string): Promise<AlbumStats | null> => {
    const cached = albums.get(albumId);
    if (cached && Date.now() - cached.at < ALBUM_CACHE_MS) return cached.stats;
    albums.delete(albumId);
    const stats = ctx
      .photos!.albumPhotos(albumId)
      .then((photos) => (photos ? { heat: photoHeat(photos), photos: photoCounts(photos) } : null));
    albums.set(albumId, { at: Date.now(), stats });
    // A failure is not remembered: the next look at the map asks Immich again.
    stats.catch(() => {
      if (albums.get(albumId)?.stats === stats) albums.delete(albumId);
    });
    // The oldest entry goes first (a Map keeps insertion order).
    if (albums.size > ALBUM_CACHE_SIZE) albums.delete(albums.keys().next().value!);
    return stats;
  };

  // The heatmap and the numbers of the map's statistics. Photos come from the album where the trip has one
  // and its owner may use the library; otherwise (or without located photos) the plan's places make the heat.
  app.get('/api/trips/:tripId/stats', LIBRARY_RATE_LIMIT, async (request): Promise<TripStats> => {
    const trip = ctx.trips.getTripDetail(requireTrip(ctx, request).id);
    let album: AlbumStats | null = null;
    let photosError: string | null = null;
    if (trip.photoAlbumId && ctx.photos && mayUsePhotos(ctx, requireUser(request))) {
      try {
        album = await albumStats(trip.photoAlbumId);
        if (!album) photosError = 'Das verknüpfte Album gibt es in Immich nicht mehr';
      } catch (error) {
        if (!(error instanceof PhotoLibraryError)) throw error;
        // The statistics still work from the plan; Immich's own text can name hosts, so it is only logged.
        request.log.warn({ upstreamStatus: error.upstreamStatus, upstream: error.upstreamDetail }, 'photo library failed');
        photosError = error.message;
      }
    }
    const fromPhotos = album !== null && album.heat.length > 0;
    return {
      heatSource: fromPhotos ? 'photos' : 'places',
      heat: fromPhotos ? album!.heat : placeHeat(trip.sections),
      photos: album?.photos ?? null,
      photosError,
    };
  });
}
