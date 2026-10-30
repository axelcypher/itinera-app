import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { coverPositionInputSchema, setCoverSchema, type PlacePhoto, type TripCover, type TripDetail } from '@itinera/shared';
import { GOOGLE_RATE_LIMIT, idParam, requireTrip, requireUser, tripResult, type AppContext } from '../context';
import { badRequest, HttpError, notFound, parse } from '../http/errors';
import { TripCovers, type StoredCover } from '../trips/covers';
import { libraryCall, mayUsePhotos } from './photos';

/** Changing the cover is a deliberate act; an Immich pick also lists the album once. */
const COVER_RATE_LIMIT = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };

const coverQuerySchema = z.object({ v: z.string().max(64).optional() });

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * The image type by the file's signature (what the browser says about a file proves nothing): JPEG,
 * PNG or WebP, the types every browser shows; null for anything else.
 */
export function imageType(head: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.length >= 8 && head.subarray(0, 8).equals(PNG)) return 'image/png';
  if (head.length >= 12 && head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/**
 * Google photo names the trip may use as its cover: the current cover, the stored photos of its places
 * and destination, and the photos of their cached details (what the planner's cards show). Anything
 * else would be a name this server never handed out for the trip.
 */
function isTripPhoto(ctx: AppContext, trip: TripDetail, photoName: string): boolean {
  if (trip.cover?.kind === 'google' && trip.cover.photoName === photoName) return true;
  const placeId = photoName.split('/')[1]!;
  const places = trip.sections.flatMap((s) => s.items.flatMap((i) => (i.place ? [i.place] : [])));
  const placeIds = new Set([trip.destination.placeId, ...places.map((p) => p.placeId)]);
  if (!placeIds.has(placeId)) return false;
  return places.some((p) => p.photoName === photoName) || ctx.places.cachedPhotoNames(placeId).includes(photoName);
}

/**
 * The authors of a Google photo, to be named next to the cover: from the cached details, the current
 * cover, or one (rate-limited) lookup of the place. Empty when Google cannot tell: then no credit is shown.
 */
async function photoCredit(ctx: AppContext, trip: TripDetail, photoName: string): Promise<PlacePhoto['attributions']> {
  const placeId = photoName.split('/')[1]!;
  const cached = ctx.places.cachedPhoto(placeId, photoName);
  if (cached) return cached.attributions;
  if (trip.cover?.kind === 'google' && trip.cover.photoName === photoName && trip.cover.credit.length > 0) {
    return trip.cover.credit;
  }
  try {
    const place = await ctx.places.details(placeId, undefined, 'snapshot');
    return place?.photos.find((p) => p.name === photoName)?.attributions ?? [];
  } catch {
    return [];
  }
}

/**
 * Sends an uploaded or Immich cover. Its address carries the picture's version: a `v` that is not the
 * current one is a page from before a change and gets a 404, so no browser keeps the new picture under
 * the old address; without `v` nothing may be cached for long.
 */
export async function sendCover(
  ctx: AppContext,
  request: FastifyRequest,
  reply: FastifyReply,
  {
    cover,
    stored,
    library,
    cacheControl,
  }: {
    /** As the viewer sees it (an Immich cover is left out of a public link without the library). */
    cover: TripCover | null;
    stored: StoredCover;
    /** Immich covers only while the trip's owner may use the photo library. */
    library: boolean;
    /** For a versioned address. */
    cacheControl: string;
  },
) {
  const { v } = parse(coverQuerySchema, request.query);
  const ref = stored.ref;
  if (!cover || cover.kind === 'google' || !ref || (v !== undefined && v !== cover.version)) throw notFound('Titelbild');
  void reply.header('Cache-Control', v === undefined ? 'private, no-cache' : cacheControl);
  if (cover.kind === 'upload') {
    return reply.header('Content-Type', stored.type ?? 'application/octet-stream').send(ctx.uploads.open(ref));
  }
  if (!library || !ctx.photos) throw notFound('Titelbild');
  const photos = ctx.photos;
  const image = await libraryCall(request, 'cover', () => photos.thumbnail(ref, 'preview'));
  if (!image) throw notFound('Titelbild');
  return reply.type(image.contentType).send(image.data);
}

/**
 * The trip's cover: a Google photo it already has, a photo of its Immich album, or an own upload. Not
 * open to access tokens (TOKEN_ROUTES): an assistant plans the trip, it does not change its picture.
 */
export async function coverRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const covers = new TripCovers(ctx.db);

  /** Removes the file of an uploaded cover that was replaced (after the change was committed). */
  const answer = async (request: FastifyRequest, tripId: string, previous: string | null) => {
    if (previous) await ctx.uploads.removeQuietly(previous, request.log);
    return tripResult(ctx, tripId);
  };

  app.put('/api/trips/:tripId/cover', COVER_RATE_LIMIT, async (request) => {
    const trip = ctx.trips.getTripDetail(requireTrip(ctx, request).id);
    const input = parse(setCoverSchema, request.body);
    if (input.kind === 'google') {
      if (!isTripPhoto(ctx, trip, input.photoName)) throw badRequest('Dieses Foto gehört zu keinem Ort der Reise');
      const credit = await photoCredit(ctx, trip, input.photoName);
      const previous = covers.replace(trip.id, { kind: 'google', photoName: input.photoName, credit }, input.position);
      return answer(request, trip.id, previous);
    }
    if (!ctx.photos || !mayUsePhotos(ctx, requireUser(request))) {
      throw new HttpError(403, 'forbidden', 'Die Fotobibliothek ist für dieses Konto nicht freigegeben');
    }
    if (!trip.photoAlbumId) throw badRequest('Die Reise ist mit keinem Album verknüpft');
    const library = ctx.photos;
    const albumId = trip.photoAlbumId;
    const photos = await libraryCall(request, 'cover album', () => library.albumPhotos(albumId));
    // Only a photo of the trip's own album: the public link serves the cover to anyone who has it.
    if (!photos?.some((p) => p.id === input.assetId)) throw badRequest('Das Foto gehört nicht zum Album der Reise');
    const previous = covers.replace(trip.id, { kind: 'immich', assetId: input.assetId }, input.position);
    return answer(request, trip.id, previous);
  });

  app.post('/api/trips/:tripId/cover/upload', COVER_RATE_LIMIT, async (request) => {
    const trip = requireTrip(ctx, request);
    if (!request.isMultipart()) throw badRequest('Bild als multipart/form-data senden');
    const file = await request.file({ limits: { fileSize: ctx.config.maxUploadBytes, files: 1 } });
    if (!file) throw badRequest('Keine Datei erhalten');
    const stored = await ctx.uploads.save(file.file);
    let previous: string | null;
    try {
      if (file.file.truncated) {
        throw new HttpError(413, 'file_too_large', `Bild ist größer als ${Math.round(ctx.config.maxUploadBytes / 1048576)} MB`);
      }
      const type = imageType(await ctx.uploads.head(stored.key, 12));
      if (!type) throw new HttpError(415, 'unsupported_type', 'Nur JPEG-, PNG- oder WebP-Bilder');
      previous = covers.replace(trip.id, { kind: 'upload', storageKey: stored.key, type });
    } catch (error) {
      // Also when the trip was deleted while the file streamed in: do not leave the file behind.
      await ctx.uploads.removeQuietly(stored.key, request.log);
      throw error;
    }
    // From here on the file is the cover: nothing may remove it any more.
    return answer(request, trip.id, previous);
  });

  app.patch('/api/trips/:tripId/cover', async (request) => {
    const trip = requireTrip(ctx, request);
    const { position } = parse(coverPositionInputSchema, request.body);
    if (!trip.cover) throw notFound('Titelbild');
    covers.setPosition(trip.id, position);
    return tripResult(ctx, trip.id);
  });

  app.delete('/api/trips/:tripId/cover', GOOGLE_RATE_LIMIT, async (request) => {
    const trip = requireTrip(ctx, request);
    return answer(request, trip.id, await covers.resetToDestination(trip.id, ctx.places));
  });

  app.get('/api/trips/:tripId/cover', async (request, reply) => {
    const user = requireUser(request);
    const stored = covers.find(idParam(request, 'tripId'), user.id);
    if (!stored) throw new HttpError(404, 'not_found', 'Reise nicht gefunden');
    return sendCover(ctx, request, reply, {
      cover: stored.cover,
      stored,
      library: mayUsePhotos(ctx, user),
      cacheControl: 'private, max-age=604800, immutable',
    });
  });
}
