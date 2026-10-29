import type { FastifyInstance } from 'fastify';
import { createSavedPlaceSchema, updateSavedPlaceSchema, type SavedPlace } from '@itinera/shared';
import { GOOGLE_RATE_LIMIT, idParam, requireUser, type AppContext } from '../context';
import { notFound, parse } from '../http/errors';

/** The Merkliste: places to visit one day, kept per user and apart from any trip. */
export async function savedPlacesRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/saved-places', async (request): Promise<SavedPlace[]> => {
    return ctx.saved.list(requireUser(request).id);
  });

  // Saving a place that is already on the list answers 200 with the stored entry (and its notes).
  app.post('/api/saved-places', GOOGLE_RATE_LIMIT, async (request, reply): Promise<SavedPlace> => {
    const user = requireUser(request);
    const input = parse(createSavedPlaceSchema, request.body);
    // Already saved, or no room: answered without a Google lookup.
    const existing = ctx.saved.checkRoom(user.id, input.placeId);
    if (existing) return existing;
    // The snapshot field set, like a place added to a trip; answered from the cache where possible.
    const place = await ctx.places.requireSnapshot(input.placeId, input.sessionToken);
    const { saved, created } = ctx.saved.save(user.id, { ...place, placeId: place.placeId ?? input.placeId }, input.notes ?? '');
    reply.status(created ? 201 : 200);
    return saved;
  });

  app.patch('/api/saved-places/:savedId', async (request): Promise<SavedPlace> => {
    const user = requireUser(request);
    const { notes } = parse(updateSavedPlaceSchema, request.body);
    const saved = ctx.saved.updateNotes(user.id, idParam(request, 'savedId'), notes);
    if (!saved) throw notFound('Ort');
    return saved;
  });

  app.delete('/api/saved-places/:savedId', async (request, reply) => {
    const user = requireUser(request);
    if (!ctx.saved.delete(user.id, idParam(request, 'savedId'))) throw notFound('Ort');
    return reply.status(204).send();
  });
}
