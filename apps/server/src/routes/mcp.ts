import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { requireUser, type AppContext } from '../context';
import { sendError } from '../http/errors';
import { createMcpServer } from '../mcp/server';

/** Model Context Protocol endpoint for AI assistants; the request guard admits Bearer tokens only. */
export const MCP_PATH = '/mcp';

/**
 * A tool call is one request here plus the API calls it makes (each limited as usual); this bounds
 * the free-text place search, which goes to Google without a REST route of its own.
 */
export const MCP_RATE_LIMIT = { max: 120, timeWindow: '1 minute' };

const jsonRpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });
const parseError = () => jsonRpcError(-32700, 'Parse error');

export async function mcpRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  await app.register(async (mcp) => {
    // A client speaking JSON-RPC expects JSON-RPC answers to what goes wrong before the transport
    // (broken JSON, an oversized body, the rate limit); the guard's 401 and the rest keep the API's body.
    mcp.setErrorHandler((error: FastifyError, request, reply) => {
      if (error.code === 'FST_ERR_CTP_INVALID_JSON_BODY') return reply.status(400).send(parseError());
      if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return reply.status(413).send(jsonRpcError(-32600, 'Request too large'));
      if (error.statusCode === 429) return reply.status(429).send(jsonRpcError(-32000, error.message || 'Too many requests'));
      sendError(error, request, reply);
    });

    // Stateless: a fresh server and transport per request, so nothing is kept between calls (and any
    // instance can answer). JSON answers instead of an SSE stream, as no tool reports progress.
    mcp.post(MCP_PATH, { config: { rateLimit: MCP_RATE_LIMIT } }, async (request, reply) => {
      requireUser(request);
      // An empty body would make the transport read the request stream again, which Fastify already consumed.
      if (request.body === undefined) return reply.status(400).send(parseError());
      const server = createMcpServer(app, ctx, request);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      reply.hijack();
      reply.raw.on('close', () => {
        void transport.close();
        void server.close();
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(request.raw, reply.raw, request.body);
      } catch (error) {
        request.log.error({ err: error }, 'mcp request failed');
        if (!reply.raw.headersSent) {
          reply.raw
            .writeHead(500, { 'content-type': 'application/json' })
            .end(JSON.stringify(jsonRpcError(-32603, 'Interner Fehler')));
        }
      }
    });

    // No server-initiated streams and no sessions to end in stateless mode.
    const notAllowed = async (_request: unknown, reply: FastifyReply) =>
      reply.status(405).header('Allow', 'POST').send(jsonRpcError(-32000, 'Method not allowed'));
    mcp.route({ method: ['GET', 'PUT', 'PATCH', 'DELETE'], url: MCP_PATH, handler: notAllowed });
  });
}
