import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError, type ZodType } from 'zod';
import type { ApiErrorBody } from '@itinera/shared';
import { StoreError, type StoreErrorKind } from '../trips/errors';

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = 'Eintrag') => new HttpError(404, 'not_found', `${what} nicht gefunden`);
export const badRequest = (message: string, details?: unknown) => new HttpError(400, 'bad_request', message, details);

export function parse<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(result.error);
  return result.data;
}

function validationError(error: ZodError): HttpError {
  const issues = error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));
  const first = issues[0];
  return new HttpError(400, 'validation', first ? `${first.path || 'Eingabe'}: ${first.message}` : 'Ungültige Eingabe', issues);
}

const STORE_STATUS: Record<StoreErrorKind, [number, string]> = {
  not_found: [404, 'not_found'],
  invalid: [400, 'bad_request'],
  conflict: [409, 'conflict'],
};

/** better-sqlite3 reports constraint violations with these codes. */
const sqliteCode = (error: unknown) =>
  error instanceof Error && 'code' in error ? (error as { code: unknown }).code : undefined;
export const isUniqueViolation = (error: unknown) => sqliteCode(error) === 'SQLITE_CONSTRAINT_UNIQUE';

/** The status and JSON error body the API answers an error with. */
export function errorResponse(
  error: FastifyError | HttpError | Error,
  request: FastifyRequest,
): { status: number; body: ApiErrorBody } {
  let body: ApiErrorBody;
  let status: number;
  if (error instanceof HttpError) {
    status = error.statusCode;
    body = { error: error.code, message: error.message, details: error.details };
  } else if (error instanceof StoreError) {
    const [code, name] = STORE_STATUS[error.kind];
    status = code;
    body = { error: name, message: error.message };
  } else if (sqliteCode(error) === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
    // The parent (trip, section, reservation) was deleted while this request waited for Google.
    // Logged, so a real bug (a wrong parent id) does not hide behind the 404.
    request.log.warn({ err: error, route: request.routeOptions.url }, 'foreign key violation answered as 404');
    status = 404;
    body = { error: 'not_found', message: 'Der Eintrag existiert nicht mehr' };
  } else if (error instanceof ZodError) {
    const http = validationError(error);
    status = http.statusCode;
    body = { error: http.code, message: http.message, details: http.details };
  } else if ('statusCode' in error && typeof error.statusCode === 'number' && error.statusCode < 500) {
    // Fastify's own client errors: malformed JSON, body too large, rate limit, ...
    status = error.statusCode;
    body = { error: error.code ?? 'bad_request', message: error.message };
  } else {
    request.log.error({ err: error }, 'unhandled error');
    status = 500;
    body = { error: 'internal', message: 'Interner Fehler' };
  }
  return { status, body };
}

/** Answers any error as the API's JSON error body; scopes with their own handler fall back to it. */
export function sendError(error: FastifyError | HttpError | Error, request: FastifyRequest, reply: FastifyReply): void {
  const { status, body } = errorResponse(error, request);
  void reply.status(status).send(body);
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler(sendError);
}
