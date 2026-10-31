import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { autocompleteQuerySchema, photoNameSchema, placeIdSchema, sessionTokenSchema, type AppConfig } from '@itinera/shared';
import { GOOGLE_RATE_LIMIT, PHOTO_RATE_LIMIT, requireUser, type AppContext } from '../context';
import { notFound, parse } from '../http/errors';
import { registrationOpen } from './auth';
import { mayUsePhotos } from './photos';

const photoQuerySchema = z.object({
  // Checked so only Google photo resources are ever requested upstream.
  name: photoNameSchema,
  w: z.coerce.number().int().min(32).max(1600).default(400),
});

const detailsQuerySchema = z.object({ session: sessionTokenSchema });

export async function placesRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/config', async (request): Promise<AppConfig> => {
    return {
      placesProvider: ctx.places.providerName,
      // The browser key is public by nature (referrer-restricted at Google), but there is no reason to hand it to strangers.
      mapsApiKey: request.user ? ctx.config.googleBrowserKey : null,
      mapId: ctx.config.googleMapId,
      registrationOpen: registrationOpen(ctx),
      setupTokenRequired: ctx.config.setupToken !== null,
      photos: request.user && ctx.config.photos && mayUsePhotos(ctx, request.user) ? { webUrl: ctx.config.photos.webUrl } : null,
      oidc: ctx.config.oidc
        ? {
            name: ctx.config.oidc.name,
            linked: !!request.user && ctx.auth.hasIdentity(request.user.id, ctx.config.oidc.issuer),
          }
        : null,
      passwordLogin: ctx.config.passwordLogin,
    };
  });

  // All lookups need a session: they spend the Google quota of whoever runs the server.
  const placesLimit = GOOGLE_RATE_LIMIT;

  app.get('/api/places/autocomplete', placesLimit, async (request) => {
    requireUser(request);
    const query = parse(autocompleteQuerySchema, request.query);
    const bias = query.lat !== undefined && query.lng !== undefined ? { lat: query.lat, lng: query.lng } : undefined;
    return ctx.places.autocomplete({ input: query.q, sessionToken: query.session, bias, scope: query.scope });
  });

  app.get('/api/places/photo', PHOTO_RATE_LIMIT, async (request, reply) => {
    requireUser(request);
    const { name, w } = parse(photoQuerySchema, request.query);
    const url = await ctx.places.photoUrl(name, w);
    if (!url) throw notFound('Foto');
    return reply.header('Cache-Control', 'private, max-age=3600').redirect(url, 302);
  });

  app.get('/api/places/:placeId', placesLimit, async (request) => {
    requireUser(request);
    const placeId = parse(placeIdSchema, (request.params as { placeId: string }).placeId);
    const { session } = parse(detailsQuerySchema, request.query);
    return ctx.places.requireDetails(placeId, session);
  });
}
