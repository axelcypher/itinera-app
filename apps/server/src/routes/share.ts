import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  createShareSchema,
  isStation,
  NO_FOOD_RATING,
  NO_LODGING_LEG_CHOICE,
  photoNameSchema,
  placeIdSchema,
  shownPhotos,
  type PublicTrip,
  type ShareLinkResult,
  type TripCover,
  type TripDetail,
  type TripMutationResult,
} from '@itinera/shared';
import { GOOGLE_RATE_LIMIT, idParam, PHOTO_RATE_LIMIT, requireTrip, type AppContext } from '../context';
import { HttpError, notFound, parse } from '../http/errors';
import { PhotoLibraryError } from '../photos/immich';
import { TripCovers } from '../trips/covers';
import { sendCover } from './cover';
import { mayUsePhotos } from './photos';
import { sendPlacePhoto } from '../places/service';

const SHARE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** Loading the plan or the presentation and stepping through it; a viewer never needs more. */
const PUBLIC_RATE_LIMIT = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };
const PUBLIC_THUMBNAIL_LIMIT = { config: { rateLimit: { max: 1200, timeWindow: '1 minute' } } };

const publicThumbnailSchema = z.object({ size: z.enum(['thumbnail', 'preview']).default('preview') });
// Only the sizes the plan and the presentation ask for: every other width would be another billed
// Google photo. 400 is the plan's thumbnails (the presentation shows a place's photo at 1600).
const publicPlacePhotoSchema = z.object({
  name: photoNameSchema,
  w: z.coerce.number().pipe(z.union([z.literal(400), z.literal(800), z.literal(1200), z.literal(1600)])),
});

/**
 * The trip as the public link shows it, in the plan and the presentation alike: the days' places,
 * and places from lists only where they have photos (lists are ideas, often private ones). No notes
 * or to-dos, bookings (nor the stops at a lodging, which would tell where it is), costs, files, trip
 * notes, own ratings or recorded ways and numbers; the places' notes only when the link was made
 * with them; the photos only while the owner may use the photo library, never the hidden ones, and
 * without their Immich ids (the link addresses them by their own id). An Immich cover follows the
 * photos (without its id, and not when it is a hidden one); an uploaded one is always shown.
 */
export function toPublicTrip(trip: TripDetail, { notes, photos }: { notes: boolean; photos: boolean }): PublicTrip {
  // A list place whose photos are all hidden is left out like one without photos.
  const shown = photos ? shownPhotos(trip.photos) : [];
  const withPhotos = new Set(shown.map((p) => p.itemId));
  const sections = trip.sections
    .filter((section) => section.type !== 'checklist')
    .map((section) => {
      const items = section.items
        .filter((item) => isStation(item) && (section.type === 'day' || withPhotos.has(item.id)))
        .map((item) => ({ ...item, text: '', notes: notes ? item.notes : '', rating: null, foodRating: NO_FOOD_RATING }));
      // An emptied list stays, as its order decides the colours of the remaining lists, but without
      // its name: "Geschenkideen für Anna" is nothing the link shows.
      const blank = section.type === 'list' && items.length === 0;
      // The lodging legs' choices name bookings, which the link leaves out.
      const legs = { startLeg: NO_LODGING_LEG_CHOICE, endLeg: NO_LODGING_LEG_CHOICE };
      return { ...section, items, ...legs, ...(blank && { title: '', subtitle: '' }) };
    });
  const places = new Set(sections.flatMap((s) => s.items.map((i) => i.id)));
  let cover: TripCover | null = trip.cover;
  if (cover?.kind === 'immich') {
    // A photo hidden from the link is hidden as the cover too.
    const assetId = cover.assetId;
    const hidden = trip.photos.some((p) => p.hidden && p.assetId === assetId);
    cover = photos && !hidden ? { ...cover, assetId: '' } : null;
  }
  return {
    title: trip.title,
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
    cover,
    sections,
    // Shown ones only, so their hidden flag says nothing.
    photos: shown.filter((p) => places.has(p.itemId)).map(({ hidden: _hidden, ...p }) => ({ ...p, assetId: '' })),
  };
}

/** Google place ids the public trip shows, which are the only ones its link may look up. */
function placeIdsOf(trip: PublicTrip): Set<string> {
  const ids = new Set<string>();
  if (trip.destination.placeId) ids.add(trip.destination.placeId);
  for (const section of trip.sections) for (const item of section.items) if (item.place?.placeId) ids.add(item.place.placeId);
  return ids;
}

export async function shareRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const covers = new TripCovers(ctx.db);

  // ------------------------------------------------------------ the owner's side

  // A new link replaces (and so revokes) the old one.
  app.post('/api/trips/:tripId/share', async (request, reply): Promise<ShareLinkResult> => {
    const { id } = requireTrip(ctx, request);
    const { notes } = parse(createShareSchema, request.body ?? {});
    const token = ctx.trips.createShareToken(id, notes);
    reply.status(201);
    return { trip: ctx.trips.getTripDetail(id), path: `/share/${token}` };
  });

  app.delete('/api/trips/:tripId/share', async (request): Promise<TripMutationResult> => {
    const { id } = requireTrip(ctx, request);
    ctx.trips.revokeShareToken(id);
    return { trip: ctx.trips.getTripDetail(id) };
  });

  // ------------------------------------------------------------ the public side

  /** The shared trip for a link; unknown, malformed and revoked links all look the same. */
  const shared = (request: FastifyRequest, reply: FastifyReply) => {
    // Personal data behind a secret URL: never stored by shared caches, never indexed.
    void reply.header('X-Robots-Tag', 'noindex, nofollow');
    const token = (request.params as { token: string }).token;
    const share = SHARE_TOKEN.test(token) ? ctx.trips.findShare(token) : undefined;
    if (!share) throw new HttpError(404, 'not_found', 'Diesen Link gibt es nicht (mehr)');
    const owner = ctx.auth.findUser(share.ownerId);
    const photos = !!owner && mayUsePhotos(ctx, owner);
    const detail = ctx.trips.getTripDetail(share.tripId);
    return { trip: toPublicTrip(detail, { notes: share.notes, photos }), detail, photos };
  };

  app.get('/api/public/:token', PUBLIC_RATE_LIMIT, async (request, reply): Promise<PublicTrip> => {
    const { trip } = shared(request, reply);
    void reply.header('Cache-Control', 'private, no-store');
    return trip;
  });

  app.get('/api/public/:token/places/:placeId', GOOGLE_RATE_LIMIT, async (request, reply) => {
    const { trip } = shared(request, reply);
    const placeId = parse(placeIdSchema, (request.params as { placeId: string }).placeId);
    if (!placeIdsOf(trip).has(placeId)) throw notFound('Ort');
    void reply.header('Cache-Control', 'private, max-age=3600');
    return ctx.places.requireDetails(placeId);
  });

  app.get('/api/public/:token/place-photo', PHOTO_RATE_LIMIT, async (request, reply) => {
    const { trip } = shared(request, reply);
    const { name, w } = parse(publicPlacePhotoSchema, request.query);
    // Photo names carry their place (places/<placeId>/photos/<photo>). Only names this server handed
    // out for the trip's places count: a made-up one must not cost a Google call.
    // The cover may show a place the link leaves out (from a list), so it counts on its own.
    const placeId = name.split('/')[1]!;
    const known =
      (trip.cover?.kind === 'google' && name === trip.cover.photoName) ||
      (placeIdsOf(trip).has(placeId) &&
        (trip.sections.some((s) => s.items.some((i) => i.place?.photoName === name)) ||
          ctx.places.cachedPhotoNames(placeId).includes(name)));
    if (!known) throw notFound('Foto');
    const photo = await ctx.places.photo(name, w);
    if (!photo) throw notFound('Foto');
    return sendPlacePhoto(reply, photo);
  });

  app.get('/api/public/:token/photos/:photoId', PUBLIC_THUMBNAIL_LIMIT, async (request, reply) => {
    const { trip, detail, photos } = shared(request, reply);
    const photoId = idParam(request, 'photoId');
    // Shown by the link, with the Immich id the public view leaves out.
    const photo = trip.photos.some((p) => p.id === photoId) ? detail.photos.find((p) => p.id === photoId) : undefined;
    if (!photos || !ctx.photos || !photo) throw notFound('Foto');
    const { size } = parse(publicThumbnailSchema, request.query);
    let image;
    try {
      image = await ctx.photos.thumbnail(photo.assetId, size);
    } catch (error) {
      if (!(error instanceof PhotoLibraryError)) throw error;
      request.log.warn({ upstreamStatus: error.upstreamStatus, upstream: error.upstreamDetail }, 'public photo failed');
      throw new HttpError(502, 'photos_unavailable', 'Das Foto ist gerade nicht verfügbar');
    }
    if (!image) throw notFound('Foto');
    // Not "immutable": after the link is revoked, a viewer's browser should not keep it for a week.
    return reply.header('Cache-Control', 'private, max-age=3600').type(image.contentType).send(image.data);
  });

  // Only the trip's own cover: its uploaded file, or the one Immich photo chosen for it.
  app.get('/api/public/:token/cover', PUBLIC_THUMBNAIL_LIMIT, async (request, reply) => {
    const { trip, detail, photos } = shared(request, reply);
    return sendCover(ctx, request, reply, {
      cover: trip.cover,
      stored: covers.find(detail.id)!,
      library: photos,
      // Not "immutable": after the link is revoked, a viewer's browser should not keep it for a week.
      cacheControl: 'private, max-age=3600',
    });
  });
}
