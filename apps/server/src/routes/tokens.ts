import type { FastifyInstance } from 'fastify';
import { createApiTokenSchema, type ApiToken, type CreatedApiToken } from '@itinera/shared';
import { idParam, requireUser, type AppContext } from '../context';
import { notFound, parse } from '../http/errors';

/**
 * Personal access tokens for AI assistants (MCP). Managed with the browser session only: these routes
 * are not in TOKEN_ROUTES, so a leaked token cannot mint more tokens or outlive its revocation.
 */
export async function tokenRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/tokens', async (request): Promise<ApiToken[]> => ctx.tokens.list(requireUser(request).id));

  app.post('/api/tokens', async (request, reply): Promise<CreatedApiToken> => {
    const user = requireUser(request);
    const { name, readOnly } = parse(createApiTokenSchema, request.body);
    reply.status(201);
    return ctx.tokens.create(user.id, name, readOnly);
  });

  app.delete('/api/tokens/:tokenId', async (request, reply) => {
    const user = requireUser(request);
    if (!ctx.tokens.delete(user.id, idParam(request, 'tokenId'))) throw notFound('Zugriffstoken');
    return reply.status(204).send();
  });
}
