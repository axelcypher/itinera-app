import type { FastifyInstance, FastifyReply } from 'fastify';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { requireUser, type AppContext } from '../context';
import { createMcpServer } from '../mcp/server';

/** Model Context Protocol endpoint for AI assistants; the request guard admits Bearer tokens only. */
export const MCP_PATH = '/mcp';

/**
 * A tool call is one request here plus the API calls it makes (each limited as usual); this bounds
 * the free-text place search, which goes to Google without a REST route of its own.
 */
const MCP_RATE_LIMIT = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };

const jsonRpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

export async function mcpRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // Stateless: a fresh server and transport per request, so nothing is kept between calls (and any
  // instance can answer). JSON answers instead of an SSE stream, as no tool reports progress.
  app.post(MCP_PATH, MCP_RATE_LIMIT, async (request, reply) => {
    requireUser(request);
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
  app.get(MCP_PATH, notAllowed);
  app.delete(MCP_PATH, notAllowed);
}
