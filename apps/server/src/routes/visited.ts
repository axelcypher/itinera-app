import type { FastifyError, FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isIsoDate, type ApiErrorBody, type VisitedPlaces } from '@itinera/shared';
import { requireUser, type AppContext } from '../context';
import { errorResponse, HttpError } from '../http/errors';
import { visitedPlaces } from '../trips/visited';

/** The error body the contract asks for: the API's own, with its text under `detail` as well. */
type VisitedPlacesError = ApiErrorBody & { detail: string };

const querySchema = z.object({
  since: z.string().refine(isIsoDate),
  until: z.string().refine(isIsoDate),
});

/**
 * The places the owner was at, for the profile map of their website (axelcypher/website#15), which
 * calls it with an access token (a read-only one will do). Its errors carry the text under `detail`
 * as well, as that contract has it, next to the API's usual `message`.
 */
export async function visitedPlacesRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  await app.register(async (scope) => {
    // Also answers the request guard's 401 and 403 for this route.
    scope.setErrorHandler((error: FastifyError, request, reply) => {
      const { status, body } = errorResponse(error, request);
      void reply.status(status).send({ ...body, detail: body.message } satisfies VisitedPlacesError);
    });

    scope.get('/api/visited-places', async (request): Promise<VisitedPlaces> => {
      const user = requireUser(request);
      // Not `parse`: the contract names one code for every bad date, not the API's `validation`.
      const query = querySchema.safeParse(request.query);
      if (!query.success || query.data.since > query.data.until) {
        throw new HttpError(400, 'invalid_date', 'since und until als JJJJ-MM-TT angeben, since nicht nach until');
      }
      const { since, until } = query.data;
      return { since, until, places: visitedPlaces(ctx.db, user.id, since, until) };
    });
  });
}
