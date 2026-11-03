import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createExpenseSchema,
  createReservationSchema,
  endsBeforeStart,
  idSchema,
  reservationZones,
  splitProblem,
  updateExpenseSchema,
  updateReservationSchema,
  type CostSplit,
  type PlaceSnapshot,
  type Trip,
} from '@itinera/shared';
import { GOOGLE_RATE_LIMIT, idParam, requireTrip, tripResult, type AppContext } from '../context';
import { badRequest, HttpError, notFound, parse } from '../http/errors';
import { planZoneAt } from '../trips/timezone';

// Types a browser may show inline; everything else is forced to download so an uploaded
// HTML or SVG file can never run script in the app's origin.
const INLINE_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, '').trim();
  return (cleaned || 'datei').slice(0, 200);
}

const contentDisposition = (type: 'inline' | 'attachment', filename: string) => {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
};

const uploadQuerySchema = z.object({ reservationId: idSchema.optional() });

export async function extrasRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const result = (tripId: string, id?: string) => tripResult(ctx, tripId, id);

  /** undefined keeps the stored place, null clears it, an id is looked up at Google. */
  const resolvePlace = async (placeId: string | null | undefined, sessionToken?: string) => {
    if (placeId === undefined) return undefined;
    if (placeId === null) return null;
    return ctx.places.requireSnapshot(placeId, sessionToken);
  };

  // --------------------------------------------------------- reservations

  /** An end before the start is refused, compared as real instants when the times are in different zones. */
  const checkOrder = (
    trip: Trip,
    startAt: string | null,
    endAt: string | null,
    details: Record<string, string>,
    place: PlaceSnapshot | null,
  ) => {
    if (endsBeforeStart(startAt, endAt, reservationZones(details, planZoneAt(trip, place)))) {
      throw badRequest('Ende liegt vor dem Beginn');
    }
  };

  /** A split must fit its amount; checked before anything is looked up or stored. */
  const checkSplit = (amount: number | null, split: CostSplit | null) => {
    const problem = splitProblem(amount, split);
    if (problem) throw badRequest(problem);
  };

  app.post('/api/trips/:tripId/reservations', GOOGLE_RATE_LIMIT, async (request, reply) => {
    const trip = requireTrip(ctx, request);
    const { placeId, sessionToken, ...input } = parse(createReservationSchema, request.body);
    checkSplit(input.cost ?? null, input.costSplit ?? null);
    const place = await resolvePlace(placeId, sessionToken);
    checkOrder(trip, input.startAt ?? null, input.endAt ?? null, input.details ?? {}, place ?? null);
    const reservation = ctx.extras.createReservation(trip.id, { ...input, place });
    return reply.status(201).send(result(trip.id, reservation.id));
  });

  app.patch('/api/trips/:tripId/reservations/:reservationId', GOOGLE_RATE_LIMIT, async (request) => {
    const trip = requireTrip(ctx, request);
    const existing = ctx.extras.findReservation(trip.id, idParam(request, 'reservationId'));
    if (!existing) throw notFound('Reservierung');
    const { placeId, sessionToken, ...input } = parse(updateReservationSchema, request.body);
    const cost = input.cost === undefined ? existing.cost : input.cost;
    // Clearing the cost drops the split with it (the store does), unless one is given explicitly.
    const split = input.costSplit !== undefined ? input.costSplit : cost === null ? null : existing.costSplit;
    checkSplit(cost, split);
    const place = await resolvePlace(placeId, sessionToken);
    checkOrder(
      trip,
      input.startAt === undefined ? existing.startAt : input.startAt,
      input.endAt === undefined ? existing.endAt : input.endAt,
      input.details ?? existing.details,
      place === undefined ? existing.place : place,
    );
    ctx.extras.updateReservation(trip.id, existing.id, { ...input, place });
    return result(trip.id);
  });

  app.delete('/api/trips/:tripId/reservations/:reservationId', async (request) => {
    const trip = requireTrip(ctx, request);
    const existing = ctx.extras.findReservation(trip.id, idParam(request, 'reservationId'));
    if (!existing) throw notFound('Reservierung');
    ctx.extras.deleteReservation(existing.id);
    ctx.activity.deleteLegTracksAt(trip.id, existing.id);
    return result(trip.id);
  });

  // ------------------------------------------------------------- expenses

  const checkItem = (tripId: string, itemId: string | null | undefined) => {
    if (itemId && !ctx.trips.findItem(tripId, itemId)) throw badRequest('Verknüpfter Eintrag gehört nicht zu dieser Reise');
  };

  app.post('/api/trips/:tripId/expenses', async (request, reply) => {
    const trip = requireTrip(ctx, request);
    const input = parse(createExpenseSchema, request.body);
    checkSplit(input.amount, input.split ?? null);
    checkItem(trip.id, input.itemId);
    const expense = ctx.extras.createExpense(trip.id, input);
    return reply.status(201).send(result(trip.id, expense.id));
  });

  app.patch('/api/trips/:tripId/expenses/:expenseId', async (request) => {
    const trip = requireTrip(ctx, request);
    const existing = ctx.extras.findExpense(trip.id, idParam(request, 'expenseId'));
    if (!existing) throw notFound('Ausgabe');
    const input = parse(updateExpenseSchema, request.body);
    checkSplit(input.amount ?? existing.amount, input.split === undefined ? existing.split : input.split);
    // An unchanged link is fine even when the place was deleted meanwhile (it can still be restored).
    if (input.itemId !== existing.itemId) checkItem(trip.id, input.itemId);
    ctx.extras.updateExpense(trip.id, existing.id, input);
    return result(trip.id);
  });

  app.delete('/api/trips/:tripId/expenses/:expenseId', async (request) => {
    const trip = requireTrip(ctx, request);
    const existing = ctx.extras.findExpense(trip.id, idParam(request, 'expenseId'));
    if (!existing) throw notFound('Ausgabe');
    ctx.extras.deleteExpense(existing.id);
    return result(trip.id);
  });

  // ---------------------------------------------------------- attachments

  app.post('/api/trips/:tripId/attachments', async (request, reply) => {
    const trip = requireTrip(ctx, request);
    const { reservationId } = parse(uploadQuerySchema, request.query);
    if (reservationId && !ctx.extras.findReservation(trip.id, reservationId)) throw notFound('Reservierung');
    if (!request.isMultipart()) throw badRequest('Datei als multipart/form-data senden');
    const file = await request.file({ limits: { fileSize: ctx.config.maxUploadBytes, files: 1 } });
    if (!file) throw badRequest('Keine Datei erhalten');
    const stored = await ctx.uploads.save(file.file);
    if (file.file.truncated) {
      await ctx.uploads.removeQuietly(stored.key, request.log);
      throw new HttpError(413, 'file_too_large', `Datei ist größer als ${Math.round(ctx.config.maxUploadBytes / 1048576)} MB`);
    }
    try {
      const attachment = ctx.extras.createAttachment(trip.id, {
        reservationId: reservationId ?? null,
        filename: sanitizeFilename(file.filename),
        mimeType: file.mimetype.slice(0, 100) || 'application/octet-stream',
        size: stored.size,
        storageKey: stored.key,
      });
      return reply.status(201).send(result(trip.id, attachment.id));
    } catch (error) {
      // E.g. the trip was deleted while the file streamed in: do not leave the file behind.
      await ctx.uploads.removeQuietly(stored.key, request.log);
      throw error;
    }
  });

  app.get('/api/trips/:tripId/attachments/:attachmentId', async (request, reply) => {
    const trip = requireTrip(ctx, request);
    const attachment = ctx.extras.findAttachment(trip.id, idParam(request, 'attachmentId'));
    if (!attachment) throw notFound('Anhang');
    const inline = INLINE_TYPES.has(attachment.mimeType);
    return reply
      .header('Content-Type', inline ? attachment.mimeType : 'application/octet-stream')
      .header('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', attachment.filename))
      .header('Content-Length', attachment.size)
      .header('Cache-Control', 'private, max-age=0, must-revalidate')
      .send(ctx.uploads.open(attachment.storageKey));
  });

  app.delete('/api/trips/:tripId/attachments/:attachmentId', async (request) => {
    const trip = requireTrip(ctx, request);
    const attachment = ctx.extras.findAttachment(trip.id, idParam(request, 'attachmentId'));
    if (!attachment) throw notFound('Anhang');
    ctx.extras.deleteAttachment(attachment.id);
    await ctx.uploads.removeQuietly(attachment.storageKey, request.log);
    return result(trip.id);
  });
}
